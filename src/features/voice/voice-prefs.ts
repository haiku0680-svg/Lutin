/**
 * Préférences de la synthèse vocale et catalogue des voix. Logique pure : la validation de
 * ce qui est relu du stockage, et l'ordre dans lequel les voix sont proposées.
 */

export interface VoicePrefs {
  /** Lire la réponse à la fin de chaque tour de la conversation ouverte. */
  autoRead: boolean;
  /** Lire aussi la fin des tours des sous-conversations (sous-agents). */
  includeSubConversations: boolean;
  /** `voiceURI` de la voix choisie ; `null` : la meilleure voix française disponible. */
  voiceURI: string | null;
  rate: number;
  pitch: number;
  volume: number;
}

/** Bornes des curseurs. L'API accepte plus large, mais au-delà la voix devient inaudible. */
export const RATE_RANGE = { min: 0.5, max: 2, step: 0.1 } as const;
export const PITCH_RANGE = { min: 0, max: 2, step: 0.1 } as const;
export const VOLUME_RANGE = { min: 0, max: 1, step: 0.05 } as const;

export const DEFAULT_VOICE_PREFS: VoicePrefs = {
  autoRead: false,
  includeSubConversations: false,
  voiceURI: null,
  rate: 1,
  pitch: 1,
  volume: 1,
};

export const VOICE_PREFS_KEY = 'voice.prefs';

function clamp(value: unknown, range: { min: number; max: number }, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(range.max, Math.max(range.min, value));
}

/**
 * Relit des préférences venues du stockage : chaque champ invalide reprend sa valeur par
 * défaut, sans faire perdre les autres (une ancienne version a pu en écrire moins).
 */
export function normalizeVoicePrefs(value: unknown): VoicePrefs {
  const raw = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const d = DEFAULT_VOICE_PREFS;
  return {
    autoRead: typeof raw.autoRead === 'boolean' ? raw.autoRead : d.autoRead,
    includeSubConversations:
      typeof raw.includeSubConversations === 'boolean' ? raw.includeSubConversations : d.includeSubConversations,
    voiceURI: typeof raw.voiceURI === 'string' && raw.voiceURI !== '' ? raw.voiceURI : d.voiceURI,
    rate: clamp(raw.rate, RATE_RANGE, d.rate),
    pitch: clamp(raw.pitch, PITCH_RANGE, d.pitch),
    volume: clamp(raw.volume, VOLUME_RANGE, d.volume),
  };
}

/** Ce que l'interface sait d'une voix : de quoi l'afficher et la retrouver. */
export interface VoiceOption {
  uri: string;
  name: string;
  /** Étiquette de langue BCP 47 (`fr-FR`), parfois vide. */
  lang: string;
  /** Voix installée sur la machine (vs voix en ligne, qui a besoin du réseau). */
  local: boolean;
  /** Voix par défaut du système. */
  isDefault: boolean;
}

/** Forme minimale d'une voix du navigateur : permet de tester sans `speechSynthesis`. */
export interface VoiceLike {
  voiceURI: string;
  name: string;
  lang: string;
  localService: boolean;
  default: boolean;
}

export function toVoiceOption(voice: VoiceLike): VoiceOption {
  return { uri: voice.voiceURI, name: voice.name, lang: voice.lang, local: voice.localService, isDefault: voice.default };
}

export function isFrench(lang: string): boolean {
  return /^fr(?:[-_]|$)/i.test(lang);
}

/**
 * Ordre de présentation : les voix françaises d'abord (celles de France avant les autres
 * pays francophones), puis les autres par langue ; à langue égale, les voix locales avant
 * les voix en ligne, puis par nom.
 */
export function sortVoices<T extends Pick<VoiceOption, 'name' | 'lang' | 'local'>>(voices: readonly T[]): T[] {
  const rank = (voice: T): number => {
    if (/^fr[-_]fr$/i.test(voice.lang)) return 0;
    if (isFrench(voice.lang)) return 1;
    return 2;
  };
  return [...voices].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (rank(a) === 2 ? a.lang.localeCompare(b.lang) : 0) ||
      Number(b.local) - Number(a.local) ||
      a.name.localeCompare(b.name, 'fr'),
  );
}

/**
 * Voix à utiliser : celle choisie si elle existe encore, sinon la première française
 * (dans l'ordre de `sortVoices`), sinon celle du système, sinon la première venue.
 */
export function pickVoice<T extends VoiceOption>(voices: readonly T[], uri: string | null): T | undefined {
  if (uri !== null) {
    const chosen = voices.find((voice) => voice.uri === uri);
    if (chosen) return chosen;
  }
  return sortVoices(voices.filter((voice) => isFrench(voice.lang)))[0] ?? voices.find((voice) => voice.isDefault) ?? voices[0];
}

/** Libellé d'une voix dans la liste : « Microsoft Denise (fr-FR, en ligne) ». */
export function voiceLabel(voice: VoiceOption): string {
  const details = [voice.lang, voice.local ? null : 'en ligne'].filter((item) => item !== null && item !== '');
  return details.length > 0 ? `${voice.name} (${details.join(', ')})` : voice.name;
}
