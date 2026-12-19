import { KeyRound, Plus, RefreshCw, Unplug } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/api/endpoints';
import { Scanner } from '@/features/lutin/scanner';
import { IntegrationDialog } from '@/features/settings/integration-dialog';
import { connectedIntegrations, readIntegrations, type ConnectionRow, type IntegrationRow } from '@/features/settings/integrations';
import { resourcePhase } from '@/features/settings/load-phase';
import { LoadStates } from '@/features/settings/load-states';
import { SettingsGroup } from '@/features/settings/section-layout';
import { useCachedResource } from '@/features/settings/use-cached-resource';
import { plural } from '@/lib/format';
import { useAppStore } from '@/state/app-store';
import { useServerEvent } from '@/state/event-bus';
import { Badge } from '@/ui/badge';
import { Button, IconButton } from '@/ui/button';
import { ConfirmDialog } from '@/ui/dialog';
import { EmptyState } from '@/ui/states';

const CONNECTION_EVENTS = ['integration.updated', 'credential.updated', 'credential.switched', 'provider.updated'] as const;

interface Removal {
  integration: IntegrationRow;
  connection: ConnectionRow;
}

interface ProviderConnectionsProps {
  directory: string | null;
  /** Appelé après une connexion ou une déconnexion : les fournisseurs et leurs modèles ont changé. */
  onChanged: () => void;
}

/** Groupe « Comptes connectés » : les identifiants enregistrés, leur retrait, et la connexion d'un fournisseur. */
export function ProviderConnections({ directory, onChanged }: ProviderConnectionsProps) {
  const reportError = useAppStore((state) => state.reportError);
  const toast = useAppStore((state) => state.toast);
  const connected = useCachedResource(`settings.integrations|${directory ?? ''}`, async (signal) =>
    connectedIntegrations(readIntegrations(await api.integrations.list(directory, signal))),
  );
  useServerEvent(CONNECTION_EVENTS, () => connected.reload());

  const [connecting, setConnecting] = useState(false);
  const [connectingOpenRouter, setConnectingOpenRouter] = useState(false);
  const [removal, setRemoval] = useState<Removal | null>(null);
  const [removing, setRemoving] = useState(false);

  const rows = connected.data ?? [];
  const phase = resourcePhase(connected.status);

  const remove = (): void => {
    if (!removal) return;
    setRemoving(true);
    api.credentials
      .remove(removal.connection.id)
      .then(() => {
        toast('ok', `${removal.integration.name} déconnecté`, `Identifiant « ${removal.connection.label} » oublié.`);
        setRemoval(null);
        onChanged();
      })
      .catch((error: unknown) => reportError('Déconnexion impossible', error))
      .finally(() => {
        setRemoving(false);
        connected.reload();
      });
  };

  return (
    <SettingsGroup
      title="Comptes connectés"
      meta={phase === 'ready' && rows.length > 0 ? plural(rows.length, 'service') : undefined}
      hint="Les clés et connexions qu’OpenCode a enregistrées pour les fournisseurs."
      actions={
        <>
          {connected.refreshing ? <Scanner size="sm" /> : null}
          <IconButton label="Actualiser les comptes" size="sm" onClick={connected.reload}>
            <RefreshCw />
          </IconButton>
          <Button size="sm" icon={<KeyRound />} onClick={() => setConnectingOpenRouter(true)}>
            Connecter OpenRouter
          </Button>
          <Button size="sm" variant="primary" icon={<Plus />} onClick={() => setConnecting(true)}>
            Connecter un fournisseur
          </Button>
        </>
      }
    >
      <LoadStates
        phase={phase}
        loadingLabel="Chargement des comptes…"
        errorTitle="Impossible de charger les comptes"
        errorMessage={connected.error}
        onRetry={connected.reload}
        isEmpty={rows.length === 0}
        empty={
          <EmptyState
            compact
            icon={<KeyRound />}
            title="Aucun compte connecté"
            description="Connectez un fournisseur avec une clé d’API ou votre compte pour utiliser ses modèles."
          />
        }
      >
        {() => (
          <ul className="settings-card settings-list">
            {rows.map((integration) =>
              integration.connections.map((connection) => (
                <li key={`${integration.id}:${connection.kind}:${connection.id}`} className="settings-item">
                  <div className="settings-item-head">
                    <span className="settings-item-name truncate">{integration.name}</span>
                    <span className="settings-item-aside truncate">{connection.label}</span>
                    {connection.problem ? (
                      <Badge className="settings-item-badge" tone="warn" dot>
                        À reconnecter
                      </Badge>
                    ) : (
                      <Badge className="settings-item-badge" tone="ok" dot>
                        Connecté
                      </Badge>
                    )}
                    <div className="settings-item-actions">
                      {connection.kind === 'credential' ? (
                        <IconButton
                          label={`Déconnecter ${integration.name} (${connection.label})`}
                          size="sm"
                          tone="danger"
                          onClick={() => setRemoval({ integration, connection })}
                        >
                          <Unplug />
                        </IconButton>
                      ) : null}
                    </div>
                  </div>
                  {connection.problem ? <p className="settings-item-note">{connection.problem}</p> : null}
                  {connection.kind === 'env' ? (
                    <p className="settings-item-note">
                      Lu dans l’environnement d’OpenCode : retirez la variable pour déconnecter ce service.
                    </p>
                  ) : null}
                </li>
              )),
            )}
          </ul>
        )}
      </LoadStates>

      <IntegrationDialog
        open={connecting}
        directory={directory}
        title="Connecter un fournisseur"
        onClose={() => setConnecting(false)}
        onConnected={() => {
          connected.reload();
          onChanged();
        }}
      />

      <IntegrationDialog
        open={connectingOpenRouter}
        directory={directory}
        integrationID="openrouter"
        title="Connecter OpenRouter"
        onClose={() => setConnectingOpenRouter(false)}
        onConnected={() => {
          connected.reload();
          onChanged();
        }}
      />

      <ConfirmDialog
        open={removal !== null}
        title={`Déconnecter ${removal?.integration.name ?? ''} ?`}
        message={`OpenCode oublie l’identifiant « ${removal?.connection.label ?? ''} ». Pour utiliser de nouveau ce fournisseur, il faudra le reconnecter.`}
        confirmLabel="Déconnecter"
        danger
        busy={removing}
        onConfirm={remove}
        onCancel={() => setRemoval(null)}
      />
    </SettingsGroup>
  );
}
