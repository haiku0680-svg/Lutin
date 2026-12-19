/**
 * File des demandes de l'agent (permissions et questions) telle que le compositeur la
 * présente : une à la fois. Ces demandes arrivent du serveur par le flux d'événements ;
 * elles sont relues ici champ par champ, pour qu'une demande mal formée ne fasse jamais
 * tomber le compositeur (elle est écartée, ou affichée sans la partie illisible).
 */
import type { FormField, FormInfo, FormOption, FormWhen, PermissionRequest } from '@/api/types';
import { permissionTitle } from '@/features/composer/permission-text';

export type PendingRequest = { kind: 'permission'; request: PermissionRequest } | { kind: 'form'; form: FormInfo };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const finite = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const flag = (value: unknown): boolean | undefined => (typeof value === 'boolean' ? value : undefined);
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/** Demande de permission relue, ou `null` s'il lui manque de quoi y répondre. */
export function cleanPermission(value: unknown): PermissionRequest | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.sessionID !== 'string') return null;
  return {
    id: value.id,
    sessionID: value.sessionID,
    action: text(value.action) ?? '',
    resources: strings(value.resources),
    save: strings(value.save),
    message: text(value.message),
  };
}

function cleanOptions(value: unknown): FormOption[] {
  const options: FormOption[] = [];
  for (const item of Array.isArray(value) ? value : []) {
    if (!isRecord(item) || typeof item.value !== 'string') continue;
    const optionValue = item.value;
    // Deux options de même valeur seraient indiscernables dans la réponse.
    if (options.some((option) => option.value === optionValue)) continue;
    const label = text(item.label)?.trim() ?? '';
    options.push({ value: optionValue, label: label.length > 0 ? label : optionValue, description: text(item.description) });
  }
  return options;
}

function cleanConditions(value: unknown): FormWhen[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const conditions: FormWhen[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.key !== 'string') continue;
    if (item.op !== 'eq' && item.op !== 'neq') continue;
    const expected = item.value;
    if (typeof expected !== 'string' && typeof expected !== 'number' && typeof expected !== 'boolean') continue;
    conditions.push({ key: item.key, op: item.op, value: expected });
  }
  return conditions;
}

/** Champ de formulaire relu, ou `null` si son type est inconnu ou s'il est inutilisable. */
export function cleanField(value: unknown): FormField | null {
  if (!isRecord(value) || typeof value.key !== 'string' || value.key.length === 0) return null;
  const key = value.key;
  const title = text(value.title);
  const description = text(value.description);
  if (value.type === 'external') {
    const url = text(value.url);
    return url === undefined ? null : { key, type: 'external', url, title, description };
  }
  const base = { key, title, description, required: flag(value.required), hidden: flag(value.hidden), when: cleanConditions(value.when) };
  switch (value.type) {
    case 'string': {
      const format =
        value.format === 'email' || value.format === 'uri' || value.format === 'date' || value.format === 'date-time'
          ? value.format
          : undefined;
      return {
        ...base,
        type: 'string',
        format,
        minLength: finite(value.minLength),
        maxLength: finite(value.maxLength),
        pattern: text(value.pattern),
        placeholder: text(value.placeholder),
        default: text(value.default),
        options: value.options === undefined ? undefined : cleanOptions(value.options),
        custom: flag(value.custom),
      };
    }
    case 'number':
    case 'integer':
      return {
        ...base,
        type: value.type,
        minimum: finite(value.minimum),
        maximum: finite(value.maximum),
        default: finite(value.default),
      };
    case 'boolean':
      return { ...base, type: 'boolean', default: flag(value.default) };
    case 'multiselect': {
      const options = cleanOptions(value.options);
      // Sans option ni saisie libre, il n'y aurait rien à cocher.
      if (options.length === 0 && value.custom !== true) return null;
      return {
        ...base,
        type: 'multiselect',
        options,
        minItems: finite(value.minItems),
        maxItems: finite(value.maxItems),
        custom: flag(value.custom),
        default: Array.isArray(value.default) ? strings(value.default) : undefined,
      };
    }
    default:
      return null;
  }
}

/** Question relue, ou `null` s'il lui manque de quoi y répondre. Les champs illisibles sont écartés. */
export function cleanForm(value: unknown): FormInfo | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.sessionID !== 'string') return null;
  const fields: FormField[] = [];
  for (const item of Array.isArray(value.fields) ? value.fields : []) {
    const field = cleanField(item);
    // Les réponses sont rangées par clé : un doublon écraserait le premier champ.
    if (field && !fields.some((known) => known.key === field.key)) fields.push(field);
  }
  return { id: value.id, sessionID: value.sessionID, title: text(value.title) ?? '', fields };
}

/**
 * Demandes en attente, dans l'ordre où les présenter : les permissions d'abord (un outil
 * est suspendu tant qu'on n'a pas répondu), puis les questions.
 */
export function pendingRequests(
  permissions: readonly PermissionRequest[] | undefined,
  forms: readonly FormInfo[] | undefined,
): PendingRequest[] {
  const queue: PendingRequest[] = [];
  for (const item of permissions ?? []) {
    const request = cleanPermission(item);
    if (request) queue.push({ kind: 'permission', request });
  }
  for (const item of forms ?? []) {
    const form = cleanForm(item);
    if (form) queue.push({ kind: 'form', form });
  }
  return queue;
}

/** Titre affiché d'une question : le sien, ou un intitulé neutre quand le serveur n'en donne pas. */
export function formTitle(form: Pick<FormInfo, 'title'>): string {
  const title = form.title.trim();
  return title.length > 0 ? title : 'Question';
}

/** Ce que la zone `aria-live` annonce quand une demande se présente ; chaîne vide : rien. */
export function requestAnnouncement(request: PendingRequest | undefined, total: number): string {
  if (!request) return '';
  const what =
    request.kind === 'permission'
      ? `Autorisation demandée : ${permissionTitle(request.request.action)}`
      : `Question de l’agent : ${formTitle(request.form)}`;
  return total > 1 ? `${what} (${total} demandes en attente)` : what;
}
