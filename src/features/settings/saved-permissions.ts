/**
 * Autorisations enregistrées (« Toujours autoriser ») : lecture de la liste, filtre, et
 * préparation d'une modification. Logique pure.
 */
import { permissionTitle } from '@/features/composer/permission-text';

export interface SavedRow {
  id: string;
  /** Nom technique de l'action (`shell`, `edit`…). */
  action: string;
  /** Motif de ressource autorisé (`npm *`, `src/*`…). */
  resource: string;
  /** L'action dite en français : « Exécuter une commande ». */
  title: string;
  /** Dernière modification, en millisecondes ; `null` si le serveur ne l'a pas donnée. */
  updated: number | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });

function readTime(value: unknown): number | null {
  if (!isRecord(value)) return null;
  const time = value.updated ?? value.created;
  return typeof time === 'number' && Number.isFinite(time) ? time : null;
}

/**
 * Lit la réponse de `GET /api/permission/saved` sans rien supposer de sa forme. Les
 * entrées sont regroupées par action, puis classées par motif.
 */
export function readSavedPermissions(data: unknown): SavedRow[] {
  if (!Array.isArray(data)) return [];
  const rows: SavedRow[] = [];
  const seen = new Set<string>();
  for (const item of data) {
    if (!isRecord(item)) continue;
    const { id, action, resource } = item;
    if (typeof id !== 'string' || id.length === 0 || seen.has(id)) continue;
    if (typeof action !== 'string' || typeof resource !== 'string') continue;
    seen.add(id);
    rows.push({ id, action, resource, title: permissionTitle(action), updated: readTime(item.time) });
  }
  return rows.sort(
    (a, b) => collator.compare(a.title, b.title) || collator.compare(a.action, b.action) || collator.compare(a.resource, b.resource),
  );
}

/** Garde les autorisations dont l'action, son intitulé ou le motif contiennent le texte cherché. */
export function filterSaved(rows: readonly SavedRow[], query: string): SavedRow[] {
  const needle = query.trim().toLocaleLowerCase('fr');
  if (needle.length === 0) return [...rows];
  return rows.filter((row) =>
    [row.action, row.title, row.resource].some((text) => text.toLocaleLowerCase('fr').includes(needle)),
  );
}

export interface SavedDraft {
  action: string;
  resource: string;
}

export type SavedDraftErrors = Partial<Record<keyof SavedDraft, string>>;

/**
 * Le serveur accepte une action ou un motif vides, mais une autorisation vide ne
 * correspondrait plus à rien de lisible : on la refuse ici.
 */
export function validateSavedDraft(draft: SavedDraft): SavedDraftErrors {
  const errors: SavedDraftErrors = {};
  const action = draft.action.trim();
  if (action.length === 0) errors.action = 'Indiquez l’action autorisée.';
  else if (/\s/.test(action)) errors.action = 'Une action est un seul mot, sans espace.';
  if (draft.resource.trim().length === 0) errors.resource = 'Indiquez ce qui est autorisé (« * » pour tout).';
  return errors;
}

/**
 * Corps de `PATCH /api/permission/saved/{id}` : seuls les champs changés. `null` quand
 * rien n'a changé, pour ne pas envoyer de requête inutile.
 */
export function savedPatch(original: SavedDraft, draft: SavedDraft): Partial<SavedDraft> | null {
  const patch: Partial<SavedDraft> = {};
  const action = draft.action.trim();
  const resource = draft.resource.trim();
  if (action !== original.action) patch.action = action;
  if (resource !== original.resource) patch.resource = resource;
  return Object.keys(patch).length > 0 ? patch : null;
}
