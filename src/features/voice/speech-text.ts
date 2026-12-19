/**
 * Préparation du texte à lire à voix haute. Logique pure : du Markdown de l'agent à une
 * suite de morceaux prononçables.
 *
 * Pourquoi tant de nettoyage : une voix de synthèse lit tout ce qu'on lui donne. Un « # »
 * devient « dièse », un lien devient une URL épelée, un bloc de code une minute de
 * ponctuation. On ne garde donc que ce qu'un humain dirait en lisant la réponse.
 *
 * Pourquoi découper : Chrome (donc WebView2) interrompt sans prévenir les énoncés trop
 * longs (une quinzaine de secondes) ; des morceaux de taille raisonnable, enchaînés un à
 * un, contournent le problème et permettent d'arrêter la lecture sans délai.
 */

/** Ce qui remplace un bloc de code : on signale sa présence sans le lire. */
export const CODE_BLOCK_PLACEHOLDER = '(bloc de code)';

/** Taille visée d'un morceau, en caractères : une ou deux phrases. */
export const DEFAULT_CHUNK_LENGTH = 220;

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const URL_PATTERN = /\b(?:https?|ftp):\/\/[^\s<>()[\]"'`]+/gi;
const WWW_PATTERN = /\bwww\.[^\s<>()[\]"'`]+/gi;
/** Chemin de fichier : au moins deux séparateurs, avec ou sans lettre de lecteur. */
const PATH_PATTERN = /(?:[A-Za-z]:)?[\\/]?(?:[\w.@~+-]+[\\/]){2,}[\w.@~+-]*/g;
const SENTENCE_END = /[.!?…:;]$/;

/** Domaine d'une URL, sans « www. » : c'est tout ce qu'on dit d'un lien. */
export function urlHost(url: string): string {
  const withScheme = /^[a-z]+:\/\//i.test(url) ? url : `https://${url}`;
  try {
    return new URL(withScheme).hostname.replace(/^www\./i, '');
  } catch {
    // URL tronquée ou fantaisiste : on retombe sur le début jusqu'au premier « / ».
    return url.replace(/^[a-z]+:\/\//i, '').replace(/^www\./i, '').split(/[/?#]/)[0] ?? url;
  }
}

/** Dernier élément d'un chemin : « src/features/voice/a.ts » se dit « a.ts ». */
export function pathTail(path: string): string {
  const parts = path.split(/[\\/]+/).filter((part) => part !== '');
  return parts[parts.length - 1] ?? path;
}

/** « lien vers exemple.fr », en gardant la ponctuation qui suivait l'URL dans la phrase. */
function spokenLink(url: string): string {
  const trailing = /[.,;:!?]+$/.exec(url)?.[0] ?? '';
  return `lien vers ${urlHost(url.slice(0, url.length - trailing.length))}${trailing}`;
}

/** Remplace URL et chemins longs par leur forme courte. */
export function abbreviateLocations(text: string): string {
  return text
    .replace(URL_PATTERN, spokenLink)
    .replace(WWW_PATTERN, spokenLink)
    // Une date (03/12/2026) a la forme d'un chemin : la voix sait la lire, on n'y touche pas.
    .replace(PATH_PATTERN, (path) => (/^[\d/.-]+$/.test(path) ? path : pathTail(path)));
}

/** Code en ligne : un nom court se lit tel quel, un extrait plus long est résumé. */
function inlineCode(code: string): string {
  const trimmed = code.trim();
  if (trimmed.length <= 48) return trimmed;
  return '(code)';
}

/** Retire la mise en forme en ligne : emphase, code, liens, images, balises HTML. */
export function stripInline(line: string): string {
  return (
    line
      // Images avant liens : « ![texte](url) » contient la forme d'un lien.
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt: string) => (alt.trim() ? alt : '(image)'))
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
      .replace(/<((?:https?|ftp):\/\/[^>\s]+)>/gi, '$1')
      .replace(/`+([^`]+)`+/g, (_, code: string) => inlineCode(code))
      .replace(/<\/?[a-z][^>]*>/gi, ' ')
      .replace(/\*{1,2}(?=\S)([^*]*?\S)\*{1,2}/g, '$1')
      // Soulignés seulement en bord de mot : `nom_de_variable` garde ses tirets bas.
      .replace(/(^|[^\w])_{1,2}(?=\S)([^_]*?\S)_{1,2}(?=[^\w]|$)/g, '$1$2')
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
      // Échappements Markdown : le caractère reste, la barre oblique part.
      .replace(/\\([\\`*_{}[\]()#+\-.!>])/g, '$1')
      // Restes isolés : astérisques, dièses, barres de tableau qu'aucune règle n'a pris.
      .replace(/[*#|]+/g, ' ')
  );
}

/** Termine une ligne par une ponctuation, pour que la voix marque la pause. */
function closeSentence(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') return '';
  return SENTENCE_END.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * Transforme le Markdown en paragraphes de texte brut, sans syntaxe. Chaque élément du
 * résultat est un bloc (titre, paragraphe, élément de liste…) déjà ponctué.
 */
export function speechBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let fence: string | null = null;

  const flush = (): void => {
    const text = closeSentence(abbreviateLocations(stripInline(paragraph.join(' '))).replace(/\s+/g, ' '));
    if (text !== '') blocks.push(text);
    paragraph = [];
  };

  for (const raw of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const fenceMatch = FENCE.exec(raw);
    if (fence !== null) {
      // Seule une barrière du même genre, au moins aussi longue, ferme le bloc.
      if (fenceMatch?.[1] && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = null;
      continue;
    }
    if (fenceMatch?.[1]) {
      flush();
      fence = fenceMatch[1];
      // Deux blocs de code qui se suivent ne s'annoncent qu'une fois.
      if (blocks[blocks.length - 1] !== CODE_BLOCK_PLACEHOLDER) blocks.push(CODE_BLOCK_PLACEHOLDER);
      continue;
    }

    const line = raw.trim();
    if (line === '') {
      flush();
      continue;
    }
    // Filets horizontaux et lignes de séparation des tableaux : rien à dire.
    if (/^([-*_]\s*){3,}$/.test(line) || /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(line)) {
      flush();
      continue;
    }
    // Titres, éléments de liste et lignes de tableau forment chacun une phrase à part.
    const heading = /^#{1,6}\s+(.*?)\s*#*$/.exec(line);
    if (heading) {
      flush();
      paragraph.push(heading[1] ?? '');
      flush();
      continue;
    }
    const item = /^(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(line.replace(/^>\s?/, ''));
    if (item) {
      flush();
      paragraph.push(item[1] ?? '');
      continue;
    }
    if (line.startsWith('|')) {
      flush();
      const cells = line
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => cell.trim())
        .filter((cell) => cell !== '');
      paragraph.push(cells.join(', '));
      flush();
      continue;
    }
    paragraph.push(line.replace(/^(>\s?)+/, ''));
  }
  flush();
  return blocks;
}

/** Texte complet, nettoyé, tel qu'il sera lu. */
export function cleanForSpeech(markdown: string): string {
  return speechBlocks(markdown).join(' ');
}

/** Découpe une phrase trop longue aux virgules, puis aux espaces en dernier recours. */
function splitLong(sentence: string, max: number): string[] {
  if (sentence.length <= max) return [sentence];
  const pieces: string[] = [];
  let rest = sentence;
  while (rest.length > max) {
    const window = rest.slice(0, max + 1);
    let cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf(' — '), window.lastIndexOf(' ('));
    if (cut < max / 3) cut = window.lastIndexOf(' ');
    // Un mot plus long que la limite (une empreinte, un jeton) : on coupe net.
    if (cut <= 0) cut = max;
    const head = rest.slice(0, cut + (rest[cut] === ',' ? 1 : 0)).trim();
    if (head !== '') pieces.push(head);
    rest = rest.slice(cut + (rest[cut] === ',' ? 1 : 0)).trim();
  }
  if (rest !== '') pieces.push(rest);
  return pieces;
}

/** Coupe un bloc en phrases : après une ponctuation finale suivie d'un espace. */
export function splitSentences(block: string): string[] {
  return block
    .split(/(?<=[.!?…;:])\s+(?=\S)/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== '');
}

/**
 * Morceaux à confier à la synthèse, dans l'ordre. Les phrases courtes d'un même bloc sont
 * regroupées jusqu'à `maxLength` caractères ; un bloc ne déborde jamais sur le suivant,
 * pour que la pause entre paragraphes reste audible.
 */
export function speechChunks(markdown: string, maxLength = DEFAULT_CHUNK_LENGTH): string[] {
  const max = Math.max(40, Math.floor(maxLength));
  const chunks: string[] = [];
  for (const block of speechBlocks(markdown)) {
    let current = '';
    for (const sentence of splitSentences(block).flatMap((item) => splitLong(item, max))) {
      if (current === '') current = sentence;
      else if (current.length + 1 + sentence.length <= max) current = `${current} ${sentence}`;
      else {
        chunks.push(current);
        current = sentence;
      }
    }
    if (current !== '') chunks.push(current);
  }
  return chunks;
}
