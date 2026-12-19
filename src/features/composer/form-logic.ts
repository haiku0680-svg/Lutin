/**
 * Questions de l'agent (formulaires) : valeurs de départ, champs à montrer selon les
 * réponses déjà données, validation, et construction de la réponse envoyée au serveur.
 * Tout est pur : les composants ne font qu'afficher les champs et recueillir les saisies.
 */
import type {
  FormAnswer,
  FormField,
  FormInfo,
  FormMultiselectField,
  FormNumberField,
  FormStringField,
  FormValue,
  FormWhen,
} from '@/api/types';
import { formatInteger, plural } from '@/lib/format';

/** État d'un contrôle de saisie, tel que l'utilisateur le manipule. */
export type FieldInput =
  /** Texte libre, nombre, date : ce qui est tapé, pas encore interprété. */
  | { kind: 'text'; value: string }
  /** Choix unique parmi des options ; `custom` : la réponse est la saisie libre `other`. */
  | { kind: 'choice'; selected: string | null; custom: boolean; other: string }
  /** Oui / non ; `null` tant que rien n'est choisi. */
  | { kind: 'toggle'; value: boolean | null }
  /** Choix multiples, plus une saisie libre quand le champ l'autorise. */
  | { kind: 'multi'; selected: string[]; other: string };

export type FormInputs = Record<string, FieldInput>;
export type FormErrors = Record<string, string>;

/** Un champ texte se présente-t-il comme une liste d'options ? */
export function hasOptions(field: FormStringField): boolean {
  return Array.isArray(field.options) && field.options.length > 0;
}

/** Intitulé d'un champ : son titre, à défaut sa clé. */
export function fieldTitle(field: FormField): string {
  const title = field.title?.trim();
  return title && title.length > 0 ? title : field.key;
}

/* ── Nombres et dates ─────────────────────────────────────────────────────────────────── */

const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/;

/**
 * Lit un nombre saisi à la française ou à l'anglaise : « 1 250,5 », « 1250.5 », « -3 ».
 * `null` si ce n'est pas un nombre.
 */
export function parseNumber(text: string): number | null {
  const compact = text.replace(/\s/g, '').replace(/−/g, '-').replace(',', '.');
  if (!NUMBER.test(compact)) return null;
  const value = Number(compact);
  return Number.isFinite(value) ? value : null;
}

const isBound = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const decimal = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 });

/** Nombre à afficher dans une phrase. `@/lib/format` ne sait écrire que des entiers. */
function boundText(value: number): string {
  return Number.isInteger(value) ? formatInteger(value) : decimal.format(value);
}

/** Nombre à placer dans un champ : sans séparateur de milliers, virgule décimale. */
function editableNumber(value: number): string {
  return String(value).replace('.', ',');
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isDate(text: string): boolean {
  if (!DATE.test(text)) return false;
  const time = Date.parse(`${text}T00:00:00Z`);
  // L'aller-retour écarte les dates que le moteur « corrige » (un 31 février devenu 3 mars).
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === text;
}

/**
 * Date et heure locales (`2026-12-03T14:30`, ce que rend un champ `datetime-local`) vers
 * l'instant ISO 8601 attendu par le serveur. `null` si la saisie n'est pas une date.
 */
export function toISODateTime(text: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(text)) return null;
  const time = new Date(text).getTime();
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** L'inverse : un instant ISO vers la valeur d'un champ `datetime-local`. */
function toLocalDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number): string => String(part).padStart(2, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${day}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/* ── Valeurs de départ ────────────────────────────────────────────────────────────────── */

function initialText(field: FormStringField): string {
  const value = typeof field.default === 'string' ? field.default : '';
  if (field.format === 'date-time') return toLocalDateTime(value);
  if (field.format === 'date') return isDate(value) ? value : '';
  return value;
}

/** État de départ d'un champ ; `null` pour ceux qui ne se saisissent pas. */
export function initialInput(field: FormField): FieldInput | null {
  switch (field.type) {
    case 'string': {
      if (!hasOptions(field)) return { kind: 'text', value: initialText(field) };
      const fallback = typeof field.default === 'string' ? field.default : '';
      if (field.options?.some((option) => option.value === fallback)) {
        return { kind: 'choice', selected: fallback, custom: false, other: '' };
      }
      // Une valeur par défaut hors des options n'a de sens que si la saisie libre est permise.
      const custom = field.custom === true && fallback.length > 0;
      return { kind: 'choice', selected: null, custom, other: custom ? fallback : '' };
    }
    case 'number':
    case 'integer':
      return { kind: 'text', value: isBound(field.default) ? editableNumber(field.default) : '' };
    case 'boolean':
      return { kind: 'toggle', value: typeof field.default === 'boolean' ? field.default : null };
    case 'multiselect': {
      const defaults = Array.isArray(field.default) ? field.default.filter((value) => typeof value === 'string') : [];
      const known = new Set(field.options.map((option) => option.value));
      const extra = field.custom === true ? defaults.find((value) => !known.has(value)) : undefined;
      return { kind: 'multi', selected: defaults.filter((value) => known.has(value)), other: extra ?? '' };
    }
    default:
      return null;
  }
}

export function initialInputs(form: FormInfo): FormInputs {
  const inputs: FormInputs = {};
  for (const field of form.fields) {
    const input = initialInput(field);
    if (input) inputs[field.key] = input;
  }
  return inputs;
}

/* ── Valeur d'un champ ────────────────────────────────────────────────────────────────── */

function multiValues(field: FormMultiselectField, selected: readonly string[], other: string): string[] {
  // Dans l'ordre des options, quel que soit l'ordre des clics.
  const values = field.options.map((option) => option.value).filter((value) => selected.includes(value));
  const extra = other.trim();
  if (field.custom === true && extra.length > 0 && !values.includes(extra)) values.push(extra);
  return values;
}

/**
 * Valeur répondue pour un champ, ou `undefined` s'il est resté sans réponse (vide, rien de
 * coché, nombre illisible).
 */
export function inputValue(field: FormField, input: FieldInput | undefined): FormValue | undefined {
  if (!input || field.type === 'external') return undefined;
  switch (input.kind) {
    case 'text': {
      const text = input.value.trim();
      if (text.length === 0) return undefined;
      if (field.type === 'number' || field.type === 'integer') return parseNumber(text) ?? undefined;
      if (field.type === 'string' && field.format === 'date-time') return toISODateTime(text) ?? text;
      return text;
    }
    case 'choice': {
      if (!input.custom) return input.selected ?? undefined;
      const other = input.other.trim();
      return other.length > 0 ? other : undefined;
    }
    case 'toggle':
      return input.value ?? undefined;
    case 'multi': {
      if (field.type !== 'multiselect') return undefined;
      const values = multiValues(field, input.selected, input.other);
      return values.length > 0 ? values : undefined;
    }
  }
}

/* ── Conditions d'affichage ───────────────────────────────────────────────────────────── */

function satisfies(condition: FormWhen, value: FormValue | undefined): boolean {
  const expected = String(condition.value);
  // Comparaison souple : « 2 » coché dans une liste vaut le nombre 2 attendu par la condition.
  const equal =
    value !== undefined && (Array.isArray(value) ? value.some((item) => item === expected) : String(value) === expected);
  return condition.op === 'eq' ? equal : !equal;
}

/**
 * Clés des champs « en jeu » : ceux dont toutes les conditions `when` sont remplies. Une
 * condition porte sur la réponse d'un autre champ ; un champ hors jeu compte comme sans
 * réponse, un champ masqué (`hidden`) comme répondant sa valeur par défaut.
 */
export function activeKeys(form: FormInfo, inputs: FormInputs): Set<string> {
  const fields = new Map(form.fields.map((field) => [field.key, field]));
  const resolved = new Map<string, boolean>();
  const visiting = new Set<string>();

  const isActive = (key: string): boolean => {
    const known = resolved.get(key);
    if (known !== undefined) return known;
    const field = fields.get(key);
    if (!field) return false;
    // Conditions en boucle (A dépend de B qui dépend de A) : la boucle est coupée en
    // tenant le champ déjà en cours d'examen pour sans réponse.
    if (visiting.has(key)) return false;
    visiting.add(key);
    const conditions = field.type === 'external' ? [] : (field.when ?? []);
    const active = conditions.every((condition) => satisfies(condition, valueOf(condition.key)));
    visiting.delete(key);
    resolved.set(key, active);
    return active;
  };

  const valueOf = (key: string): FormValue | undefined => {
    const field = fields.get(key);
    if (!field || field.type === 'external' || !isActive(key)) return undefined;
    return field.hidden ? field.default : inputValue(field, inputs[key]);
  };

  return new Set(form.fields.filter((field) => isActive(field.key)).map((field) => field.key));
}

/** Champs à afficher, dans l'ordre du formulaire. */
export function displayedFields(form: FormInfo, inputs: FormInputs): FormField[] {
  const active = activeKeys(form, inputs);
  return form.fields.filter((field) => field.type === 'external' || (field.hidden !== true && active.has(field.key)));
}

/* ── Validation ───────────────────────────────────────────────────────────────────────── */

const REQUIRED = 'Ce champ est obligatoire';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isUri(text: string): boolean {
  try {
    return new URL(text).protocol.length > 1;
  } catch {
    return false;
  }
}

function matchesPattern(pattern: string, text: string): boolean {
  try {
    return new RegExp(pattern, 'u').test(text);
  } catch {
    // Motif que ce moteur ne sait pas lire : au serveur de trancher, on ne bloque pas la réponse.
    return true;
  }
}

function checkText(field: FormStringField, text: string): string | null {
  // Les longueurs se comptent en caractères, pas en unités UTF-16 (un émoji vaut un).
  const length = Array.from(text).length;
  if (isBound(field.minLength) && length < field.minLength) return `Au moins ${plural(field.minLength, 'caractère')}`;
  if (isBound(field.maxLength) && length > field.maxLength) return `Au plus ${plural(field.maxLength, 'caractère')}`;
  if (typeof field.pattern === 'string' && !matchesPattern(field.pattern, text)) {
    return 'Le format attendu n’est pas respecté';
  }
  switch (field.format) {
    case 'email':
      return EMAIL.test(text) ? null : 'Adresse e-mail invalide';
    case 'uri':
      return isUri(text) ? null : 'Adresse web invalide';
    case 'date':
      return isDate(text) ? null : 'Date invalide';
    case 'date-time':
      return toISODateTime(text) === null ? 'Date et heure invalides' : null;
    default:
      return null;
  }
}

function checkNumber(field: FormNumberField, text: string): string | null {
  const whole = field.type === 'integer';
  const value = parseNumber(text);
  if (value === null || (whole && !Number.isInteger(value))) return whole ? 'Saisissez un nombre entier' : 'Saisissez un nombre';
  if (isBound(field.minimum) && value < field.minimum) return `Valeur minimale : ${boundText(field.minimum)}`;
  if (isBound(field.maximum) && value > field.maximum) return `Valeur maximale : ${boundText(field.maximum)}`;
  return null;
}

/** Message d'erreur d'un champ pour sa saisie actuelle, ou `null` si elle est recevable. */
export function validateField(field: FormField, input: FieldInput | undefined): string | null {
  if (field.type === 'external' || !input) return null;
  const required = field.required === true;
  switch (input.kind) {
    case 'text': {
      const text = input.value.trim();
      if (text.length === 0) return required ? REQUIRED : null;
      if (field.type === 'number' || field.type === 'integer') return checkNumber(field, text);
      return field.type === 'string' ? checkText(field, text) : null;
    }
    case 'choice': {
      if (!input.custom) return input.selected === null && required ? 'Choisissez une option' : null;
      const other = input.other.trim();
      if (other.length === 0) return required ? 'Précisez votre réponse' : null;
      return field.type === 'string' ? checkText(field, other) : null;
    }
    case 'toggle':
      return input.value === null && required ? 'Choisissez oui ou non' : null;
    case 'multi': {
      if (field.type !== 'multiselect') return null;
      const count = multiValues(field, input.selected, input.other).length;
      if (count === 0) return required ? 'Choisissez au moins une option' : null;
      if (isBound(field.minItems) && count < field.minItems) return `Choisissez au moins ${plural(field.minItems, 'option')}`;
      if (isBound(field.maxItems) && count > field.maxItems) return `Choisissez au plus ${plural(field.maxItems, 'option')}`;
      return null;
    }
  }
}

/**
 * Erreurs du formulaire, par clé de champ. Seuls les champs affichés sont vérifiés :
 * l'utilisateur ne peut pas corriger ce qu'il ne voit pas.
 */
export function validateForm(form: FormInfo, inputs: FormInputs): FormErrors {
  const errors: FormErrors = {};
  for (const field of displayedFields(form, inputs)) {
    const error = validateField(field, inputs[field.key]);
    if (error !== null) errors[field.key] = error;
  }
  return errors;
}

/** Rappel des bornes d'un champ, à afficher sous son intitulé : « De 1 à 10 ». */
export function fieldConstraint(field: FormField): string | null {
  if (field.type === 'number' || field.type === 'integer') {
    const min = isBound(field.minimum) ? boundText(field.minimum) : null;
    const max = isBound(field.maximum) ? boundText(field.maximum) : null;
    if (min !== null && max !== null) return `De ${min} à ${max}`;
    if (min !== null) return `${min} au minimum`;
    return max !== null ? `${max} au maximum` : null;
  }
  if (field.type === 'multiselect') {
    const min = isBound(field.minItems) && field.minItems > 0 ? field.minItems : null;
    const max = isBound(field.maxItems) ? field.maxItems : null;
    if (min !== null && max !== null) {
      return min === max ? plural(min, 'choix', 'choix') : `De ${formatInteger(min)} à ${plural(max, 'choix', 'choix')}`;
    }
    if (min !== null) return `${plural(min, 'choix', 'choix')} au minimum`;
    return max !== null ? `${plural(max, 'choix', 'choix')} au maximum` : null;
  }
  return null;
}

/* ── Étapes externes ──────────────────────────────────────────────────────────────────── */

export interface ExternalLink {
  href: string;
  /** Destination telle qu'on la montre : l'hôte réel et le chemin, sans paramètres. */
  label: string;
}

/**
 * Lien d'une étape à faire hors de l'app, ou `null` s'il ne peut pas être ouvert : seuls
 * le web et le courriel le sont. L'hôte affiché est celui que le navigateur joindra
 * vraiment (`https://banque.fr@ailleurs.io` mène chez `ailleurs.io`).
 */
export function externalLink(url: string): ExternalLink | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    // Pas une adresse : l'étape s'affiche sans bouton, avec le texte reçu.
    return null;
  }
  if (parsed.protocol === 'mailto:') return parsed.pathname.length > 0 ? { href: parsed.href, label: parsed.pathname } : null;
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  return { href: parsed.href, label: `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}` };
}

/* ── Réponse ──────────────────────────────────────────────────────────────────────────── */

/**
 * Réponse à envoyer : une valeur par champ en jeu qui en a une. Les champs masqués
 * répondent leur valeur par défaut ; les champs facultatifs laissés vides sont omis.
 */
export function buildAnswer(form: FormInfo, inputs: FormInputs): FormAnswer {
  const active = activeKeys(form, inputs);
  const answer: FormAnswer = {};
  for (const field of form.fields) {
    if (field.type === 'external' || !active.has(field.key)) continue;
    const value = field.hidden ? field.default : inputValue(field, inputs[field.key]);
    if (value !== undefined) answer[field.key] = value;
  }
  return answer;
}
