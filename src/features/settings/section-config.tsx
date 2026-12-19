import { ChevronDown, FileCog, RefreshCw, ShieldQuestion, TerminalSquare } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { api } from '@/api/endpoints';
import { Scanner } from '@/features/lutin/scanner';
import { CodeValue, FactList, type Fact } from '@/features/settings/fact-list';
import { combinePhases, resourcePhase } from '@/features/settings/load-phase';
import { LoadStates } from '@/features/settings/load-states';
import {
  effectFacts,
  effectiveValue,
  matchShell,
  permissionRules,
  readConfigSources,
  readDefaultAgent,
  readDefaultModel,
  readShell,
  shellChoices,
  type Effective,
} from '@/features/settings/opencode-config';
import { Notice, ProjectScope, SectionPage, SettingsGroup } from '@/features/settings/section-layout';
import { useCachedResource } from '@/features/settings/use-cached-resource';
import { plural } from '@/lib/format';
import { shortenPath } from '@/lib/path';
import { useAppStore } from '@/state/app-store';
import { useServerEvent } from '@/state/event-bus';
import { Badge } from '@/ui/badge';
import { Button, IconButton } from '@/ui/button';
import { Menu, type MenuEntry } from '@/ui/menu';
import { EmptyState } from '@/ui/states';

const CONFIG_EVENTS = ['config.updated'] as const;

/** Valeur lue dans la configuration, avec le fichier qui la fixe. */
function SourcedValue({ effective, fallback }: { effective: Effective<string> | null; fallback: string }) {
  if (!effective) return <span className="settings-item-note">{fallback}</span>;
  return (
    <>
      <code className="settings-fact-code selectable">{effective.value}</code>
      {effective.path ? (
        <span className="settings-item-path truncate" title={effective.path}>
          {shortenPath(effective.path, 60)}
        </span>
      ) : null}
    </>
  );
}

/** Section « Configuration OpenCode » : le shell, modifiable, et ce que la configuration fixe d'autre. */
export function ConfigSection() {
  const directory = useAppStore((state) => state.directory);
  const reportError = useAppStore((state) => state.reportError);
  const toast = useAppStore((state) => state.toast);
  const config = useCachedResource(`settings.config|${directory ?? ''}`, async (signal) =>
    readConfigSources(await api.config.get(directory, signal)),
  );
  const shells = useCachedResource('settings.shells', async () => shellChoices(await api.server.shells()));
  useServerEvent(CONFIG_EVENTS, () => config.reload());

  const menuAnchor = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const documents = useMemo(() => config.data?.documents ?? [], [config.data]);
  const directories = config.data?.directories ?? [];
  const shell = effectiveValue(documents, readShell);
  const choices = shells.data ?? [];
  const current = matchShell(choices, shell?.value ?? null);
  const rules = useMemo(() => permissionRules(documents), [documents]);
  const configPhase = resourcePhase(config.status);

  const chooseShell = (value: string | null): void => {
    setMenuOpen(false);
    if (value === (shell?.value ?? null)) return;
    setSaving(true);
    api.config
      .update({ shell: value })
      .then(() => toast('ok', value === null ? 'Shell automatique' : `Shell : ${value}`, 'Enregistré dans votre configuration globale.'))
      .catch((error: unknown) => reportError('Le shell n’a pas pu être enregistré', error))
      .finally(() => {
        setSaving(false);
        config.reload();
      });
  };

  const items: MenuEntry[] = [
    { id: 'auto', label: 'Automatique', hint: 'choix d’OpenCode', checked: shell === null, onSelect: () => chooseShell(null) },
    { type: 'separator', id: 'separator' },
    ...choices.map<MenuEntry>((choice) => ({
      id: `shell:${choice.path}`,
      label: choice.label,
      hint: shortenPath(choice.path, 36),
      checked: current?.path === choice.path,
      onSelect: () => chooseShell(choice.value),
    })),
  ];
  // Un shell configuré mais absent de la liste (mal orthographié, désinstallé) reste visible.
  const shellLabel = shell === null ? 'Automatique' : (current?.label ?? shell.value);

  const facts: Fact[] = [
    {
      id: 'model',
      term: 'Modèle par défaut',
      value: <SourcedValue effective={effectiveValue(documents, readDefaultModel)} fallback="Choisi par OpenCode" />,
    },
    {
      id: 'agent',
      term: 'Agent par défaut',
      value: <SourcedValue effective={effectiveValue(documents, readDefaultAgent)} fallback="Choisi par OpenCode" />,
    },
  ];

  return (
    <SectionPage
      title="Configuration OpenCode"
      lead="Les réglages d’OpenCode lus dans ses fichiers opencode.json. Le shell se choisit ici ; le reste se modifie dans ces fichiers."
      scope={<ProjectScope />}
    >
      <SettingsGroup
        title="Shell"
        hint="Le shell qu’utilisent l’agent et les terminaux. Le choix est enregistré dans votre configuration globale."
      >
        <LoadStates
          phase={combinePhases(configPhase, resourcePhase(shells.status))}
          loadingLabel="Chargement du shell…"
          errorTitle="Impossible de lire le shell"
          errorMessage={config.error ?? shells.error}
          onRetry={() => {
            config.reload();
            shells.reload();
          }}
          isEmpty={false}
          empty={null}
        >
          {() => (
            <div className="settings-card settings-shell">
              <TerminalSquare aria-hidden="true" className="settings-shell-icon" />
              <div className="settings-shell-text">
                <p className="settings-action-title">{shellLabel}</p>
                <p className="settings-action-detail truncate" title={current?.path}>
                  {shell === null
                    ? 'OpenCode choisit le shell de votre système.'
                    : current
                      ? current.path
                      : 'Ce shell ne figure pas parmi ceux qu’OpenCode a trouvés sur la machine.'}
                </p>
              </div>
              <Button
                ref={menuAnchor}
                size="sm"
                busy={saving}
                trailing={<ChevronDown aria-hidden="true" />}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((open) => !open)}
              >
                Changer
              </Button>
              <Menu
                open={menuOpen}
                onClose={() => setMenuOpen(false)}
                anchor={menuAnchor}
                items={items}
                label="Choisir le shell"
                placement="bottom-end"
              />
            </div>
          )}
        </LoadStates>
      </SettingsGroup>

      <SettingsGroup
        title="Valeurs par défaut"
        actions={
          <>
            {config.refreshing ? <Scanner size="sm" /> : null}
            <IconButton label="Actualiser" size="sm" onClick={config.reload}>
              <RefreshCw />
            </IconButton>
          </>
        }
      >
        <LoadStates
          phase={configPhase}
          loadingLabel="Chargement de la configuration…"
          errorTitle="Impossible de charger la configuration"
          errorMessage={config.error}
          onRetry={config.reload}
          isEmpty={false}
          empty={null}
        >
          {() => <FactList facts={facts} />}
        </LoadStates>
        <Notice>
          OpenCode 2.4.2 ne permet de modifier que le shell par son API. Le modèle, l’agent et les règles ci-dessous se
          changent dans le fichier indiqué.
        </Notice>
      </SettingsGroup>

      <SettingsGroup
        title="Règles d’autorisation"
        meta={configPhase === 'ready' && rules.length > 0 ? plural(rules.length, 'règle') : undefined}
        hint="Appliquées dans l’ordre : en cas de conflit, la dernière règle qui correspond l’emporte."
      >
        <LoadStates
          phase={configPhase}
          loadingLabel="Chargement des règles…"
          errorTitle="Impossible de charger les règles"
          errorMessage={config.error}
          onRetry={config.reload}
          isEmpty={rules.length === 0}
          empty={
            <EmptyState
              compact
              icon={<ShieldQuestion />}
              title="Aucune règle"
              description="La configuration ne fixe pas de règle : OpenCode applique ses réglages par défaut."
            />
          }
        >
          {() => (
            <div className="settings-card">
              <table className="settings-rules" aria-label="Règles d’autorisation de la configuration">
                <thead>
                  <tr>
                    <th scope="col" className="label">
                      Action
                    </th>
                    <th scope="col" className="label">
                      Motif
                    </th>
                    <th scope="col" className="label">
                      Effet
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map((rule, index) => {
                    const effect = effectFacts(rule.effect);
                    return (
                      <tr key={`${index}:${rule.action}:${rule.resource}`} title={rule.path ?? undefined}>
                        <td>
                          <code>{rule.action}</code>
                        </td>
                        <td>
                          <code className="selectable">{rule.resource}</code>
                        </td>
                        <td>
                          <Badge tone={effect.tone} dot>
                            {effect.label}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </LoadStates>
      </SettingsGroup>

      <SettingsGroup title="Sources" hint="Du moins prioritaire au plus prioritaire.">
        <LoadStates
          phase={configPhase}
          loadingLabel="Chargement des sources…"
          errorTitle="Impossible de charger les sources"
          errorMessage={config.error}
          onRetry={config.reload}
          isEmpty={documents.length === 0 && directories.length === 0}
          empty={
            <EmptyState
              compact
              icon={<FileCog />}
              title="Aucun fichier de configuration"
              description="OpenCode tourne avec ses réglages par défaut."
            />
          }
        >
          {() => (
            <FactList
              facts={[
                ...(documents.length > 0
                  ? [
                      {
                        id: 'documents',
                        term: 'Fichiers',
                        value: <CodeValue values={documents.map((document) => document.path ?? '(sans fichier)')} />,
                      },
                    ]
                  : []),
                ...(directories.length > 0
                  ? [{ id: 'directories', term: 'Dossiers', value: <CodeValue values={directories} /> }]
                  : []),
              ]}
            />
          )}
        </LoadStates>
      </SettingsGroup>
    </SectionPage>
  );
}
