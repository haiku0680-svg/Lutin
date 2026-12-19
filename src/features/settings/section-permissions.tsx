import { Pencil, RefreshCw, SearchX, ShieldCheck, Trash2 } from 'lucide-react';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { ApiError } from '@/api/client';
import { api } from '@/api/endpoints';
import { Scanner } from '@/features/lutin/scanner';
import { resourcePhase } from '@/features/settings/load-phase';
import { LoadStates } from '@/features/settings/load-states';
import {
  filterSaved,
  readSavedPermissions,
  savedPatch,
  validateSavedDraft,
  type SavedDraft,
  type SavedRow,
} from '@/features/settings/saved-permissions';
import { ProjectScope, SectionPage, SettingsGroup } from '@/features/settings/section-layout';
import { SettingsField } from '@/features/settings/settings-field';
import { useCachedResource } from '@/features/settings/use-cached-resource';
import { formatDateTime, formatRelativeDay, plural } from '@/lib/format';
import { useAppStore } from '@/state/app-store';
import { useServerEvent } from '@/state/event-bus';
import { Button, IconButton } from '@/ui/button';
import { ConfirmDialog, Dialog } from '@/ui/dialog';
import { SearchInput, TextInput } from '@/ui/field';
import { EmptyState } from '@/ui/states';

// Un « Toujours autoriser » répondu dans une conversation ajoute une autorisation.
const SAVED_EVENTS = ['permission.replied'] as const;

function SavedItem({ row, onEdit, onRemove }: { row: SavedRow; onEdit: () => void; onRemove: () => void }) {
  return (
    <li className="settings-item">
      <div className="settings-item-head">
        <span className="settings-item-name truncate" title={row.title}>
          {row.title}
        </span>
        <code className="settings-item-aside truncate">{row.action}</code>
        <div className="settings-item-actions">
          {row.updated !== null ? (
            <span className="settings-item-meta" title={`Modifiée le ${formatDateTime(row.updated)}`}>
              {formatRelativeDay(row.updated)}
            </span>
          ) : null}
          <IconButton label={`Modifier l’autorisation ${row.action} ${row.resource}`} size="sm" onClick={onEdit}>
            <Pencil />
          </IconButton>
          <IconButton label={`Supprimer l’autorisation ${row.action} ${row.resource}`} size="sm" tone="danger" onClick={onRemove}>
            <Trash2 />
          </IconButton>
        </div>
      </div>
      <code className="settings-item-code selectable">{row.resource}</code>
    </li>
  );
}

interface EditDialogProps {
  row: SavedRow;
  onClose: () => void;
  onSaved: () => void;
}

/** Modification d'une autorisation : son action et son motif. */
function EditDialog({ row, onClose, onSaved }: EditDialogProps) {
  const baseID = useId();
  const formID = `${baseID}-form`;
  const original: SavedDraft = { action: row.action, resource: row.resource };
  const [draft, setDraft] = useState<SavedDraft>(original);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const errors = checked ? validateSavedDraft(draft) : {};

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (busy) return;
    const found = validateSavedDraft(draft);
    if (found.action || found.resource) {
      flushSync(() => setChecked(true));
      document.getElementById(`${baseID}-${found.action ? 'action' : 'resource'}`)?.focus();
      return;
    }
    const patch = savedPatch(original, draft);
    if (!patch) {
      onClose();
      return;
    }
    setBusy(true);
    setConflict(null);
    api.permissions
      .updateSaved(row.id, patch)
      .then(onSaved)
      .catch((error: unknown) => {
        setBusy(false);
        // Un doublon n'est pas une panne : on le dit dans le formulaire, où il se corrige.
        if (error instanceof ApiError && error.status === 409) {
          // Le champ était désactivé pendant l'envoi : il a perdu le focus, on le lui rend.
          flushSync(() => setConflict('Une autorisation identique existe déjà pour ce projet.'));
          document.getElementById(`${baseID}-resource`)?.focus();
          return;
        }
        useAppStore.getState().reportError('Modification de l’autorisation impossible', error);
      });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Modifier l’autorisation"
      description="L’agent fera sans vous demander ce qui correspond à cette action et à ce motif."
      width={520}
      dismissable={!busy}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          <Button type="submit" form={formID} variant="primary" busy={busy}>
            Enregistrer
          </Button>
        </>
      }
    >
      <form id={formID} className="settings-form" noValidate onSubmit={submit}>
        <SettingsField
          id={`${baseID}-action`}
          label="Action"
          help="Le nom de l’outil : shell, edit, read, webfetch…"
          error={errors.action}
        >
          {(control) => (
            <TextInput
              id={control.id}
              className="settings-input-mono"
              value={draft.action}
              invalid={control.invalid}
              aria-describedby={control.describedBy}
              disabled={busy}
              onChange={(event) => setDraft((previous) => ({ ...previous, action: event.target.value }))}
            />
          )}
        </SettingsField>
        <SettingsField
          id={`${baseID}-resource`}
          label="Motif"
          help="Ce qui est autorisé ; « * » remplace n’importe quelle suite de caractères (npm *, src/*)."
          error={errors.resource ?? conflict ?? undefined}
        >
          {(control) => (
            <TextInput
              id={control.id}
              className="settings-input-mono"
              value={draft.resource}
              invalid={control.invalid}
              aria-describedby={control.describedBy}
              disabled={busy}
              data-autofocus=""
              onChange={(event) => {
                setConflict(null);
                setDraft((previous) => ({ ...previous, resource: event.target.value }));
              }}
            />
          )}
        </SettingsField>
      </form>
    </Dialog>
  );
}

/** Section « Autorisations » : les « Toujours autoriser » enregistrés pour le projet. */
export function PermissionsSection() {
  const directory = useAppStore((state) => state.directory);
  const reportError = useAppStore((state) => state.reportError);
  const toast = useAppStore((state) => state.toast);
  const saved = useCachedResource(`settings.saved-permissions|${directory ?? ''}`, async (signal) =>
    readSavedPermissions(await api.permissions.saved(directory, signal)),
  );
  useServerEvent(SAVED_EVENTS, () => saved.reload());

  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<SavedRow | null>(null);
  const [removing, setRemoving] = useState<SavedRow | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  const rows = useMemo(() => saved.data ?? [], [saved.data]);
  const shown = useMemo(() => filterSaved(rows, query), [rows, query]);
  const filtering = query.trim().length > 0;
  const phase = resourcePhase(saved.status);

  const remove = (): void => {
    if (!removing) return;
    setRemoveBusy(true);
    api.permissions
      .removeSaved(removing.id)
      .then(() => {
        toast('ok', 'Autorisation supprimée', 'L’agent vous demandera de nouveau avant de le faire.');
        setRemoving(null);
      })
      .catch((error: unknown) => reportError('Suppression de l’autorisation impossible', error))
      .finally(() => {
        setRemoveBusy(false);
        saved.reload();
      });
  };

  return (
    <SectionPage
      title="Autorisations"
      lead="Ce que vous avez permis une fois pour toutes en répondant « Toujours autoriser ». L’agent le fait sans vous demander, dans ce projet."
      scope={<ProjectScope />}
    >
      <SettingsGroup
        title="Toujours autorisé"
        meta={phase === 'ready' && rows.length > 0 ? (filtering ? `${shown.length} sur ${rows.length}` : plural(rows.length, 'autorisation')) : undefined}
        actions={
          <>
            {saved.refreshing ? <Scanner size="sm" /> : null}
            {rows.length > 0 ? (
              <SearchInput
                className="settings-filter"
                size="sm"
                value={query}
                onChange={setQuery}
                label="Filtrer les autorisations"
                placeholder="Filtrer…"
              />
            ) : null}
            <IconButton label="Actualiser" size="sm" onClick={saved.reload}>
              <RefreshCw />
            </IconButton>
          </>
        }
      >
        <p className="sr-only" role="status">
          {filtering && phase === 'ready' ? plural(shown.length, 'autorisation') : ''}
        </p>
        <LoadStates
          phase={phase}
          loadingLabel="Chargement des autorisations…"
          errorTitle="Impossible de charger les autorisations"
          errorMessage={saved.error}
          onRetry={saved.reload}
          isEmpty={shown.length === 0}
          empty={
            filtering && rows.length > 0 ? (
              <EmptyState
                compact
                icon={<SearchX />}
                title="Aucun résultat"
                description={`Rien ne correspond à « ${query.trim()} ».`}
                action={
                  <Button size="sm" onClick={() => setQuery('')}>
                    Effacer le filtre
                  </Button>
                }
              />
            ) : (
              <EmptyState
                compact
                icon={<ShieldCheck />}
                title="Aucune autorisation enregistrée"
                description="Quand l’agent demande la permission, « Toujours autoriser » l’enregistre ici."
              />
            )
          }
        >
          {() => (
            <ul className="settings-card settings-list">
              {shown.map((row) => (
                <SavedItem key={row.id} row={row} onEdit={() => setEditing(row)} onRemove={() => setRemoving(row)} />
              ))}
            </ul>
          )}
        </LoadStates>
      </SettingsGroup>

      {editing ? (
        <EditDialog
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            toast('ok', 'Autorisation modifiée');
            saved.reload();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={removing !== null}
        title="Supprimer cette autorisation ?"
        message={
          removing ? (
            <>
              {removing.title} : <code className="mono">{removing.resource}</code>. L’agent vous demandera de nouveau la
              permission avant de le faire.
            </>
          ) : null
        }
        confirmLabel="Supprimer"
        danger
        busy={removeBusy}
        onConfirm={remove}
        onCancel={() => setRemoving(null)}
      />
    </SectionPage>
  );
}
