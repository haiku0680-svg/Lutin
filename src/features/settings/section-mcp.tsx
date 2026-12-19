import { KeyRound, Plug, Plus, RefreshCw, Trash2, Unplug } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/api/endpoints';
import { Scanner } from '@/features/lutin/scanner';
import { ClampedText } from '@/features/settings/clamped-text';
import { IntegrationDialog } from '@/features/settings/integration-dialog';
import { resourcePhase } from '@/features/settings/load-phase';
import { LoadStates } from '@/features/settings/load-states';
import { McpAddDialog } from '@/features/settings/mcp-add-dialog';
import { mcpAction, mcpFacts, readMcpServers, summarizeMcp, type McpAction, type McpRow } from '@/features/settings/mcp-status';
import { Notice, ProjectScope, SectionPage, SettingsGroup } from '@/features/settings/section-layout';
import { useCachedResource } from '@/features/settings/use-cached-resource';
import { useAppStore } from '@/state/app-store';
import { useServerEvent } from '@/state/event-bus';
import { Badge } from '@/ui/badge';
import { Button, IconButton } from '@/ui/button';
import { ConfirmDialog } from '@/ui/dialog';
import { EmptyState } from '@/ui/states';

// Un serveur qui se connecte ou décroche, une configuration ou une connexion modifiée : la liste est relue.
const MCP_EVENTS = ['mcp.status.changed', 'config.updated', 'integration.updated', 'credential.updated'] as const;

const ACTION_LABELS: Record<McpAction, string> = {
  connect: 'Connecter',
  disconnect: 'Déconnecter',
  authenticate: 'S’authentifier',
};

const ACTION_ICONS: Record<McpAction, typeof Plug> = {
  connect: Plug,
  disconnect: Unplug,
  authenticate: KeyRound,
};

interface McpItemProps {
  server: McpRow;
  /** Action en cours sur ce serveur : ses boutons attendent. */
  busy: McpAction | 'remove' | null;
  onAction: (server: McpRow, action: McpAction) => void;
  onRemove: (server: McpRow) => void;
}

function McpItem({ server, busy, onAction, onRemove }: McpItemProps) {
  const facts = mcpFacts(server.kind);
  const troubled = server.kind === 'failed' || server.kind === 'needs_auth';
  const action = mcpAction(server);
  const Icon = ACTION_ICONS[action];
  return (
    <li className="settings-item">
      <div className="settings-item-head">
        <code className="settings-item-name truncate" data-code="" title={server.name}>
          {server.name}
        </code>
        {server.title ? (
          <span className="settings-item-aside truncate" title={server.title}>
            {server.title}
          </span>
        ) : null}
        <Badge className="settings-item-badge" tone={facts.tone} dot>
          {facts.label}
        </Badge>
        <div className="settings-item-actions">
          <Button
            size="sm"
            variant={action === 'authenticate' ? 'primary' : 'secondary'}
            icon={<Icon />}
            busy={busy === action}
            disabled={busy !== null}
            aria-label={`${ACTION_LABELS[action]} ${server.name}`}
            onClick={() => onAction(server, action)}
          >
            {ACTION_LABELS[action]}
          </Button>
          <IconButton
            label={`Retirer ${server.name}`}
            size="sm"
            tone="danger"
            disabled={busy !== null}
            onClick={() => onRemove(server)}
          >
            <Trash2 />
          </IconButton>
        </div>
      </div>
      {troubled && server.error ? (
        // Le message du serveur dit pourquoi. Il peut être très long (une pile d'appels) : il se replie.
        <div className="settings-mcp-error" data-tone={facts.tone}>
          <ClampedText text={server.error} lines={4} />
        </div>
      ) : server.kind === 'connected' ? null : (
        // Sans message du serveur, on explique au moins l'état.
        <p className="settings-item-note">{facts.hint}</p>
      )}
    </li>
  );
}

/** Section « Serveurs MCP » : l'état de chaque serveur, tenu à jour en direct, et leur gestion. */
export function McpSection() {
  const directory = useAppStore((state) => state.directory);
  const reportError = useAppStore((state) => state.reportError);
  const toast = useAppStore((state) => state.toast);
  const servers = useCachedResource(`settings.mcp|${directory ?? ''}`, async () =>
    readMcpServers(await api.mcp.list(directory)),
  );
  useServerEvent(MCP_EVENTS, () => servers.reload());

  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<McpRow | null>(null);
  const [authenticating, setAuthenticating] = useState<McpRow | null>(null);
  // Une action à la fois par serveur ; plusieurs serveurs peuvent agir en même temps.
  const [busy, setBusy] = useState<Readonly<Record<string, McpAction | 'remove'>>>({});

  const rows = servers.data ?? [];
  const summary = summarizeMcp(rows);

  const track = (name: string, action: McpAction | 'remove', work: Promise<void>, failure: string): Promise<boolean> => {
    setBusy((previous) => ({ ...previous, [name]: action }));
    return work
      .then(() => true)
      .catch((error: unknown) => {
        reportError(failure, error);
        return false;
      })
      .finally(() => {
        setBusy(({ [name]: _done, ...rest }) => rest);
        // L'événement `mcp.status.changed` suit en principe ; relire tout de suite évite d'en dépendre.
        servers.reload();
      });
  };

  const act = (server: McpRow, action: McpAction): void => {
    if (action === 'authenticate') {
      setAuthenticating(server);
      return;
    }
    const work = action === 'connect' ? api.mcp.connect(directory, server.name) : api.mcp.disconnect(directory, server.name);
    const failure = action === 'connect' ? `Connexion de « ${server.name} » impossible` : `Déconnexion de « ${server.name} » impossible`;
    void track(server.name, action, work, failure);
  };

  const remove = (): void => {
    const server = removing;
    if (!server) return;
    void track(server.name, 'remove', api.mcp.remove(directory, server.name), `Impossible de retirer « ${server.name} »`).then(
      (ok) => {
        setRemoving(null);
        if (ok) toast('ok', `Serveur « ${server.name} » retiré`);
      },
    );
  };

  return (
    <SectionPage
      title="Serveurs MCP"
      lead="Les serveurs MCP donnent des outils supplémentaires à l’agent. Ajoutez-en, connectez-les ou déconnectez-les ici."
      scope={<ProjectScope />}
    >
      <SettingsGroup
        title="Serveurs"
        // La zone d'annonce existe dès le chargement, pour que seuls ses changements soient lus.
        meta={<span role="status">{servers.status === 'ready' && rows.length > 0 ? summary.sentence : ''}</span>}
        actions={
          <>
            {servers.refreshing ? <Scanner size="sm" /> : null}
            <IconButton label="Actualiser" size="sm" onClick={servers.reload}>
              <RefreshCw />
            </IconButton>
            <Button size="sm" variant="primary" icon={<Plus />} onClick={() => setAdding(true)}>
              Ajouter
            </Button>
          </>
        }
      >
        <LoadStates
          phase={resourcePhase(servers.status)}
          loadingLabel="Chargement des serveurs MCP…"
          errorTitle="Impossible de charger les serveurs MCP"
          errorMessage={servers.error}
          onRetry={servers.reload}
          isEmpty={rows.length === 0}
          empty={
            <EmptyState
              compact
              mood="sleeping"
              title="Aucun serveur MCP"
              description="Ajoutez-en un pour donner de nouveaux outils à l’agent."
              action={
                <Button size="sm" icon={<Plus />} onClick={() => setAdding(true)}>
                  Ajouter un serveur
                </Button>
              }
            />
          }
        >
          {() => (
            <ul className="settings-card settings-list">
              {rows.map((server) => (
                <McpItem
                  key={server.name}
                  server={server}
                  busy={busy[server.name] ?? null}
                  onAction={act}
                  onRemove={setRemoving}
                />
              ))}
            </ul>
          )}
        </LoadStates>
        <Notice>
          Ajouts, retraits, connexions et déconnexions valent jusqu’au prochain redémarrage d’OpenCode. Pour qu’un
          changement dure, reportez-le dans la section <code className="mono">mcp</code> de votre opencode.json.
        </Notice>
      </SettingsGroup>

      <McpAddDialog
        open={adding}
        directory={directory}
        existing={rows.map((row) => row.name)}
        onClose={() => setAdding(false)}
        onAdded={(name) => {
          setAdding(false);
          toast('ok', `Serveur « ${name} » ajouté`, 'Son état s’affiche dans la liste dès qu’il répond.');
          servers.reload();
        }}
      />

      <ConfirmDialog
        open={removing !== null}
        title={`Retirer « ${removing?.name ?? ''} » ?`}
        message="Le serveur est arrêté et ses outils disparaissent pour l’agent. S’il est déclaré dans votre configuration, il reviendra au prochain redémarrage d’OpenCode."
        confirmLabel="Retirer"
        danger
        busy={removing !== null && busy[removing.name] === 'remove'}
        onConfirm={remove}
        onCancel={() => setRemoving(null)}
      />

      <IntegrationDialog
        open={authenticating !== null}
        directory={directory}
        integrationID={authenticating?.integrationID ?? null}
        title={`Authentifier « ${authenticating?.name ?? ''} »`}
        onClose={() => setAuthenticating(null)}
        onConnected={() => {
          const server = authenticating;
          // L'identifiant est enregistré : on relance le serveur pour qu'il s'en serve.
          if (server) void track(server.name, 'connect', api.mcp.connect(directory, server.name), `Connexion de « ${server.name} » impossible`);
        }}
      />
    </SectionPage>
  );
}
