/** Ce que la section « Serveur OpenCode » dit de la connexion, mis en mots. */
import type { StreamStatus } from '@/api/events';
import type { ScannerMode, ScannerTone } from '@/features/lutin/scanner';
import type { Mood } from '@/state/session-reducer';

/**
 * Adresse présentable d'un serveur : protocole, hôte, port et chemin, rien d'autre. Les
 * identifiants qu'une URL peut embarquer (`http://nom:secret@hôte`), ses paramètres et son
 * fragment sont retirés, pour qu'aucun secret ne puisse arriver à l'écran. Renvoie `null`
 * si l'adresse est illisible : mieux vaut ne rien afficher qu'une chaîne non vérifiée.
 */
export function displayUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.trim().length === 0) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    // Pas une URL absolue : rien à montrer.
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${path}`;
}

/** Adresses présentables, sans doublon, dans l'ordre donné par le serveur. */
export function displayUrls(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const item of raw) {
    const url = displayUrl(item);
    if (url) seen.add(url);
  }
  return [...seen];
}

export interface ServerFact {
  id: string;
  term: string;
  /** Une valeur par ligne : le serveur peut écouter sur plusieurs adresses. */
  values: string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const nonEmpty = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

/**
 * Faits affichables sur le serveur, lus un à un dans la réponse de `GET /api/info`. Un champ
 * absent ou d'une forme inattendue est omis, et rien d'autre que cette liste ne peut
 * atteindre l'écran : le mot de passe de la connexion, en particulier, n'en fait pas partie.
 */
export function serverFacts(info: unknown, cliPath: unknown): ServerFact[] {
  const record = isRecord(info) ? info : {};
  const facts: ServerFact[] = [];
  const add = (id: string, term: string, value: string | null): void => {
    if (value !== null) facts.push({ id, term, values: [value] });
  };

  add('version', 'Version d’OpenCode', nonEmpty(record.version));
  // Un identifiant de processus se lit chiffre à chiffre : pas de séparateur de milliers.
  const pid = record.pid;
  add('pid', 'Processus (PID)', typeof pid === 'number' && Number.isInteger(pid) && pid > 0 ? String(pid) : null);
  add('hostname', 'Machine', nonEmpty(record.hostname));
  const urls = displayUrls(record.urls);
  if (urls.length > 0) {
    facts.push({ id: 'urls', term: urls.length > 1 ? 'Adresses d’écoute' : 'Adresse d’écoute', values: urls });
  }
  add('cli', 'Exécutable', nonEmpty(cliPath));
  add('tmp', 'Dossier temporaire', isRecord(record.paths) ? nonEmpty(record.paths.tmp) : null);
  const persistentPty = isRecord(record.capabilities) ? record.capabilities.persistentPty : undefined;
  add('pty', 'Terminaux persistants', yesNo(typeof persistentPty === 'boolean' ? persistentPty : null));
  return facts;
}

export interface StreamFacts {
  title: string;
  detail: string;
  tone: 'ok' | 'warn' | 'err';
  /** Le lutin et son scanner disent la même chose que le texte. */
  mood: Mood;
  scanner: { mode: ScannerMode; tone: ScannerTone };
}

const STREAM_FACTS: Record<StreamStatus, StreamFacts> = {
  open: {
    title: 'En direct',
    detail: 'Le flux d’événements est ouvert : l’interface suit l’agent en temps réel.',
    tone: 'ok',
    mood: 'idle',
    scanner: { mode: 'still', tone: 'ok' },
  },
  connecting: {
    title: 'Reconnexion…',
    detail: 'Le flux d’événements est coupé, Lutin tente de le rouvrir. L’affichage peut avoir un peu de retard.',
    tone: 'warn',
    mood: 'waiting',
    scanner: { mode: 'scan', tone: 'warn' },
  },
  closed: {
    title: 'Hors ligne',
    detail: 'Le flux d’événements est fermé. Redémarrez le serveur pour retrouver le direct.',
    tone: 'err',
    mood: 'error',
    scanner: { mode: 'still', tone: 'err' },
  },
};

export function streamFacts(status: StreamStatus): StreamFacts {
  return STREAM_FACTS[status];
}

/** Mise en garde avant de redémarrer le serveur pendant que l'agent travaille. */
export function restartWarning(busyCount: number): string {
  if (busyCount > 1) {
    return `L’agent travaille dans ${busyCount} conversations. Si vous redémarrez le serveur maintenant, ses réponses seront interrompues et devront être relancées.`;
  }
  return 'L’agent travaille dans une conversation. Si vous redémarrez le serveur maintenant, sa réponse sera interrompue et devra être relancée.';
}

/** Texte d'un fait facultatif du serveur : « oui », « non », ou `null` s'il n'est pas communiqué. */
export function yesNo(value: boolean | null | undefined): string | null {
  if (value === true) return 'Oui';
  if (value === false) return 'Non';
  return null;
}
