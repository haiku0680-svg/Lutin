/**
 * Pièces jointes du compositeur : chaque `@fichier` ou `@agent` choisi dans les suggestions
 * devient une pièce jointe liée à sa mention dans le texte.
 *
 * Le texte reste libre : l'utilisateur peut déplacer, couper ou effacer une mention après
 * coup. On ne suit donc pas les positions à chaque frappe ; on retrouve les mentions dans
 * le texte au moment d'afficher et d'envoyer. Une pièce jointe dont la mention a disparu
 * n'est ni montrée ni envoyée, mais elle revient si la mention revient (Ctrl+Z).
 */
import type { PromptAttachments, PromptFile, PromptMention } from '@/api/types';
import type { TextEdit } from '@/features/composer/text-edit';
import { joinPath, normalizePath } from '@/lib/path';

export type Attachment =
  | {
      kind: 'file';
      /** `file:///C:/chemin/absolu` : le serveur lit lui-même le fichier. */
      uri: string;
      /** Chemin relatif au projet, tel qu'affiché et tel qu'écrit dans la mention. */
      path: string;
      mention: PromptMention;
    }
  | {
      kind: 'agent';
      /** Identifiant de l'agent (sous-agent) à solliciter. */
      agent: string;
      mention: PromptMention;
    };

/** Identité d'une pièce jointe : un même fichier ou agent n'est joint qu'une fois. */
export function attachmentKey(attachment: Attachment): string {
  return attachment.kind === 'file' ? `file:${attachment.uri}` : `agent:${attachment.agent}`;
}

function encodeSegment(segment: string): string {
  try {
    return encodeURIComponent(segment);
  } catch {
    // Nom mal formé (demi-paire de substitution isolée) : mieux vaut une adresse imparfaite,
    // que le serveur refusera pour ce seul fichier, qu'une suggestion impossible à valider.
    return segment;
  }
}

const DRIVE = /^[A-Za-z]:$/;
const ABSOLUTE = /^(?:[A-Za-z]:)?\//;

/**
 * Adresse `file:` d'un fichier du projet, au format de `pathToFileURL` : `file:///C:/a/b`
 * sous Windows, `file:///home/a/b` ailleurs, `file://serveur/partage/a` pour un chemin
 * réseau. Les caractères spéciaux sont encodés, sans quoi « # » ou « % » couperaient le chemin.
 */
export function fileUri(directory: string, relativePath: string): string {
  const relative = normalizePath(relativePath);
  const absolute = ABSOLUTE.test(relative) ? relative : joinPath(directory, relative);
  const encoded = absolute
    .split('/')
    .map((segment, index) => (index === 0 && DRIVE.test(segment) ? segment : encodeSegment(segment)))
    .join('/');
  if (/^[A-Za-z]:\//.test(absolute)) return `file:///${encoded}`;
  // « //serveur/partage » porte déjà ses deux barres : seul le schéma manque.
  if (absolute.startsWith('//')) return `file:${encoded}`;
  return `file://${encoded.startsWith('/') ? '' : '/'}${encoded}`;
}

/** Texte d'une mention tel qu'il est écrit dans le message. */
export function mentionText(target: string): string {
  return `@${target}`;
}

const WORD = /[\p{L}\p{N}_]/u;
/** Un de ces caractères juste après la mention la prolongerait en un autre nom. */
const CONTINUES = /[\p{L}\p{N}_\-/\\]/u;

/**
 * La portion `[start, end[` du texte est-elle bien une mention entière ? `@src/a.ts` ne
 * doit pas être reconnue dans `@src/a.tsx`, ni dans une adresse comme `moi@src/a.ts`.
 */
function isWholeMention(text: string, start: number, end: number): boolean {
  const before = text[start - 1];
  if (before !== undefined && (WORD.test(before) || before === '@')) return false;
  const after = text[end];
  if (after === undefined) return true;
  if (CONTINUES.test(after)) return false;
  if (after !== '.') return true;
  // Le point final d'une phrase est permis ; suivi d'une lettre, il prolonge le nom (« a.ts.bak »).
  const next = text[end + 1];
  return next === undefined || !WORD.test(next);
}

/**
 * Pièces jointes encore mentionnées dans `text`, avec la position réelle de leur mention,
 * dans l'ordre du texte. Quand la même mention apparaît plusieurs fois, on garde
 * l'occurrence la plus proche de la dernière position connue.
 */
export function resolveAttachments(text: string, attachments: readonly Attachment[]): Attachment[] {
  const taken = new Set<number>();
  const resolved: Attachment[] = [];
  for (const attachment of attachments) {
    const needle = attachment.mention.text;
    if (needle.length === 0) continue;
    const known = attachment.mention.start;
    let best = -1;
    for (let index = text.indexOf(needle); index !== -1; index = text.indexOf(needle, index + 1)) {
      if (taken.has(index) || !isWholeMention(text, index, index + needle.length)) continue;
      if (best === -1 || Math.abs(index - known) < Math.abs(best - known)) best = index;
    }
    if (best === -1) continue;
    taken.add(best);
    resolved.push({ ...attachment, mention: { start: best, end: best + needle.length, text: needle } });
  }
  return resolved.sort((a, b) => a.mention.start - b.mention.start);
}

/**
 * Retrait d'une mention du texte (la croix d'une pastille) : elle part avec l'une des
 * espaces qui l'entouraient, pour ne laisser ni double espace ni espace orpheline.
 */
export function mentionRemovalEdit(text: string, mention: Pick<PromptMention, 'start' | 'end'>): TextEdit {
  let { start, end } = mention;
  if (text[end] === ' ') end += 1;
  else if (text[start - 1] === ' ') start -= 1;
  return { range: { start, end }, insert: '' };
}

/** Ajoute une pièce jointe, ou met à jour celle qui désigne déjà le même fichier ou agent. */
export function withAttachment(attachments: readonly Attachment[], added: Attachment): Attachment[] {
  const key = attachmentKey(added);
  if (!attachments.some((attachment) => attachmentKey(attachment) === key)) return [...attachments, added];
  return attachments.map((attachment) => (attachmentKey(attachment) === key ? added : attachment));
}

export function withoutAttachment(attachments: readonly Attachment[], key: string): Attachment[] {
  return attachments.filter((attachment) => attachmentKey(attachment) !== key);
}

/**
 * Pièces jointes à envoyer avec `text` : seules celles dont la mention figure encore dans
 * le texte partent, avec leur position dans ce texte précis. `undefined` s'il n'y en a aucune.
 */
export function promptAttachments(text: string, attachments: readonly Attachment[]): PromptAttachments | undefined {
  const files: PromptFile[] = [];
  const agents: NonNullable<PromptAttachments['agents']> = [];
  for (const attachment of resolveAttachments(text, attachments)) {
    if (attachment.kind === 'file') files.push({ uri: attachment.uri, name: attachment.path, mention: attachment.mention });
    else agents.push({ name: attachment.agent, mention: attachment.mention });
  }
  if (files.length === 0 && agents.length === 0) return undefined;
  return { ...(files.length > 0 ? { files } : {}), ...(agents.length > 0 ? { agents } : {}) };
}
