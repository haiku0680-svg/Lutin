/**
 * Lecture prudente des arguments et métadonnées d'un appel d'outil. Le serveur les type
 * comme des objets libres : chaque outil y met ce qu'il veut, et un outil inconnu (MCP,
 * extension) peut y mettre n'importe quoi. Rien n'est donc supposé, tout est vérifié.
 */
import type { ToolInput, ToolPart } from '@/api/types';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Première chaîne non vide trouvée sous l'une des clés. */
export function textField(source: unknown, ...keys: string[]): string | undefined {
  if (!isRecord(source)) return undefined;
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

export function numberField(source: unknown, key: string): number | undefined {
  if (!isRecord(source)) return undefined;
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function booleanField(source: unknown, key: string): boolean | undefined {
  if (!isRecord(source)) return undefined;
  const value = source[key];
  return typeof value === 'boolean' ? value : undefined;
}

/** Tableau sous `key`, ou un tableau vide. */
export function listField(source: unknown, key: string): unknown[] {
  if (!isRecord(source)) return [];
  const value: unknown = source[key];
  return Array.isArray(value) ? value : [];
}

/* ── Arguments encore en cours d'écriture ─────────────────────────────────────────────── */

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', '\\': '\\', '/': '/' };

interface ScannedString {
  value: string;
  /** Position juste après le guillemet fermant, ou la fin du texte s'il manque. */
  end: number;
  closed: boolean;
}

/** Lit une chaîne JSON à partir de son guillemet ouvrant, même si le texte s'arrête avant la fin. */
function scanString(text: string, start: number): ScannedString {
  let value = '';
  let index = start + 1;
  while (index < text.length) {
    const char = text.charAt(index);
    if (char === '"') return { value, end: index + 1, closed: true };
    if (char !== '\\') {
      value += char;
      index += 1;
      continue;
    }
    const escape = text.charAt(index + 1);
    // Séquence d'échappement coupée par la fin du texte : on s'arrête sur ce qui est sûr.
    if (escape === '') break;
    if (escape === 'u') {
      const hex = text.slice(index + 2, index + 6);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) break;
      value += String.fromCharCode(Number.parseInt(hex, 16));
      index += 6;
      continue;
    }
    value += ESCAPES[escape] ?? escape;
    index += 2;
  }
  return { value, end: text.length, closed: false };
}

/** Position qui suit la valeur composée (objet ou tableau) ouverte en `start`, ou -1 si elle est incomplète. */
function skipNested(text: string, start: number): number {
  let depth = 0;
  let index = start;
  while (index < text.length) {
    const char = text[index];
    if (char === '"') {
      const scanned = scanString(text, index);
      if (!scanned.closed) return -1;
      index = scanned.end;
      continue;
    }
    if (char === '{' || char === '[') depth += 1;
    if (char === '}' || char === ']') {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
    index += 1;
  }
  return -1;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // Texte incomplet ou invalide : c'est le cas normal pendant l'écriture, pas une panne.
    return undefined;
  }
}

/**
 * Tire ce qu'on peut d'arguments JSON que le modèle n'a pas fini d'écrire : les champs de
 * premier niveau déjà complets, plus la chaîne en cours (un chemin, une commande, le
 * contenu d'un fichier), pour montrer ce que l'outil va faire sans attendre la fin.
 */
export function parsePartialInput(text: string): ToolInput {
  const complete = parseJson(text);
  if (isRecord(complete)) return complete;

  const fields: ToolInput = {};
  const skipBlanks = (from: number): number => {
    let index = from;
    while (index < text.length && /[\s,]/.test(text[index] ?? '')) index += 1;
    return index;
  };

  let index = text.indexOf('{');
  if (index === -1) return fields;
  index = skipBlanks(index + 1);
  while (index < text.length && text[index] === '"') {
    const key = scanString(text, index);
    if (!key.closed) break;
    index = skipBlanks(key.end);
    if (text[index] !== ':') break;
    index = skipBlanks(index + 1);
    const char = text[index];
    if (char === undefined) break;
    if (char === '"') {
      const value = scanString(text, index);
      fields[key.value] = value.value;
      if (!value.closed) break;
      index = value.end;
    } else if (char === '{' || char === '[') {
      const end = skipNested(text, index);
      if (end === -1) break;
      const value = parseJson(text.slice(index, end));
      if (value !== undefined) fields[key.value] = value;
      index = end;
    } else {
      const match = /^[^,}\s]+/.exec(text.slice(index));
      const literal = match?.[0] ?? '';
      // Un nombre collé à la fin du texte peut encore s'allonger (« 12 » puis « 120 »).
      if (literal === '' || index + literal.length >= text.length) break;
      const value = parseJson(literal);
      if (value !== undefined) fields[key.value] = value;
      index += literal.length;
    }
    index = skipBlanks(index);
  }
  return fields;
}

/** Arguments d'un appel, quel que soit son état : partiels tant que le modèle les écrit. */
export function toolInput(part: ToolPart): ToolInput {
  const { state } = part;
  if (state.status === 'streaming') return parsePartialInput(state.input);
  return isRecord(state.input) ? state.input : {};
}

/** Métadonnées d'un appel ; vides tant que l'outil n'a rien publié. */
export function toolMetadata(part: ToolPart): Record<string, unknown> {
  const { state } = part;
  if (state.status === 'streaming') return {};
  return isRecord(state.metadata) ? state.metadata : {};
}
