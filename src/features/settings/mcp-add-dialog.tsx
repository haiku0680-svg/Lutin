import { Globe, TerminalSquare } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { api } from '@/api/endpoints';
import {
  buildMcpConfig,
  EMPTY_MCP_DRAFT,
  firstInvalidField,
  hasErrors,
  replacesExisting,
  validateMcpDraft,
  type McpDraft,
  type McpDraftField,
  type McpTransport,
} from '@/features/settings/mcp-form';
import { Notice } from '@/features/settings/section-layout';
import { SettingsField, TextArea } from '@/features/settings/settings-field';
import { useAppStore } from '@/state/app-store';
import { Button } from '@/ui/button';
import { Dialog } from '@/ui/dialog';
import { TextInput } from '@/ui/field';
import { Segmented, type SegmentOption } from '@/ui/tabs';

const TRANSPORTS: readonly SegmentOption<McpTransport>[] = [
  { value: 'local', label: 'Programme local', icon: <TerminalSquare aria-hidden="true" /> },
  { value: 'remote', label: 'Serveur distant', icon: <Globe aria-hidden="true" /> },
];

interface McpAddDialogProps {
  open: boolean;
  directory: string | null;
  /** Noms des serveurs déjà présents : en reprendre un remplace le serveur. */
  existing: readonly string[];
  onClose: () => void;
  /** Appelé une fois le serveur ajouté, avec son nom. */
  onAdded: (name: string) => void;
}

/** Dialogue « Ajouter un serveur MCP ». Monté à l'ouverture : chaque ouverture repart d'un brouillon vide. */
export function McpAddDialog({ open, ...props }: McpAddDialogProps) {
  return open ? <McpAddForm {...props} /> : null;
}

function McpAddForm({ directory, existing, onClose, onAdded }: Omit<McpAddDialogProps, 'open'>) {
  const baseID = useId();
  const formID = `${baseID}-form`;
  const [draft, setDraft] = useState<McpDraft>(EMPTY_MCP_DRAFT);
  // Les erreurs n'apparaissent qu'après une première tentative, puis suivent la frappe.
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  const errors = checked ? validateMcpDraft(draft) : {};
  const replaces = replacesExisting(draft, existing);
  const fieldID = (field: McpDraftField): string => `${baseID}-${field}`;
  const set = (field: McpDraftField) => (value: string) => setDraft((previous) => ({ ...previous, [field]: value }));

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (busy) return;
    const found = validateMcpDraft(draft);
    if (hasErrors(found)) {
      // Le message doit être affiché avant que le focus arrive sur le champ, pour être lu avec lui.
      flushSync(() => setChecked(true));
      const invalid = firstInvalidField(found);
      if (invalid) document.getElementById(fieldID(invalid))?.focus();
      return;
    }
    const name = draft.name.trim();
    setBusy(true);
    api.mcp
      .add(directory, name, buildMcpConfig(draft))
      .then(() => onAdded(name))
      .catch((error: unknown) => {
        useAppStore.getState().reportError(`Impossible d’ajouter le serveur « ${name} »`, error);
        setBusy(false);
      });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Ajouter un serveur MCP"
      description="Le serveur est connecté dès l’ajout. Il vaut jusqu’au prochain redémarrage d’OpenCode : pour le garder, déclarez-le aussi dans opencode.json."
      width={560}
      dismissable={!busy}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          <Button type="submit" form={formID} variant="primary" busy={busy}>
            {replaces ? 'Remplacer' : 'Ajouter'}
          </Button>
        </>
      }
    >
      <form id={formID} className="settings-form" noValidate onSubmit={submit}>
        <SettingsField
          id={fieldID('name')}
          label="Nom"
          help="Il préfixe les outils du serveur. Lettres, chiffres, points, tirets et soulignés."
          error={errors.name}
        >
          {(control) => (
            <TextInput
              id={control.id}
              className="settings-input-mono"
              value={draft.name}
              placeholder="fichiers"
              invalid={control.invalid}
              aria-describedby={control.describedBy}
              data-autofocus=""
              onChange={(event) => set('name')(event.target.value)}
            />
          )}
        </SettingsField>
        {replaces ? (
          <Notice tone="warn">Un serveur porte déjà ce nom : il sera arrêté et remplacé par celui-ci.</Notice>
        ) : null}

        <div className="settings-field">
          {/* Libellé visible seulement : le groupe de boutons porte déjà son nom accessible. */}
          <span className="settings-field-label" aria-hidden="true">
            Type
          </span>
          <Segmented
            options={TRANSPORTS}
            value={draft.transport}
            onChange={(transport) => setDraft((previous) => ({ ...previous, transport }))}
            label="Type de serveur"
          />
        </div>

        {draft.transport === 'local' ? (
          <>
            <SettingsField
              id={fieldID('command')}
              label="Programme"
              help="Le nom ou le chemin du programme, tel quel : npx, uvx, node, C:\Outils\serveur.exe…"
              error={errors.command}
            >
              {(control) => (
                <TextInput
                  id={control.id}
                  className="settings-input-mono"
                  value={draft.command}
                  placeholder="npx"
                  invalid={control.invalid}
                  aria-describedby={control.describedBy}
                  onChange={(event) => set('command')(event.target.value)}
                />
              )}
            </SettingsField>
            <SettingsField
              id={fieldID('args')}
              label="Arguments"
              optional
              help="Un argument par ligne, sans guillemets."
              error={errors.args}
            >
              {(control) => (
                <TextArea
                  id={control.id}
                  value={draft.args}
                  placeholder={'-y\n@modelcontextprotocol/server-filesystem\nC:\\Projets'}
                  invalid={control.invalid}
                  aria-describedby={control.describedBy}
                  onChange={set('args')}
                />
              )}
            </SettingsField>
            <SettingsField
              id={fieldID('environment')}
              label="Variables d’environnement"
              optional
              help={
                <>
                  Une par ligne, sous la forme <code>NOM=valeur</code>.
                </>
              }
              error={errors.environment}
            >
              {(control) => (
                <TextArea
                  id={control.id}
                  value={draft.environment}
                  placeholder="API_TOKEN=…"
                  invalid={control.invalid}
                  aria-describedby={control.describedBy}
                  onChange={set('environment')}
                />
              )}
            </SettingsField>
          </>
        ) : (
          <>
            <SettingsField id={fieldID('url')} label="Adresse" error={errors.url}>
              {(control) => (
                <TextInput
                  id={control.id}
                  type="url"
                  className="settings-input-mono"
                  value={draft.url}
                  placeholder="https://mcp.exemple.com/mcp"
                  invalid={control.invalid}
                  aria-describedby={control.describedBy}
                  onChange={(event) => set('url')(event.target.value)}
                />
              )}
            </SettingsField>
            <SettingsField
              id={fieldID('headers')}
              label="En-têtes HTTP"
              optional
              help={
                <>
                  Un par ligne, sous la forme <code>Nom: valeur</code>. Si le serveur demande une connexion OAuth, elle vous
                  sera proposée après l’ajout.
                </>
              }
              error={errors.headers}
            >
              {(control) => (
                <TextArea
                  id={control.id}
                  value={draft.headers}
                  placeholder="Authorization: Bearer …"
                  invalid={control.invalid}
                  aria-describedby={control.describedBy}
                  onChange={set('headers')}
                />
              )}
            </SettingsField>
          </>
        )}
      </form>
    </Dialog>
  );
}
