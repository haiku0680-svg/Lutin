/**
 * openhop intégré : préférences et reconnaissance de la limite gratuite d'OpenCode.
 * Logique pure (le pilotage de WARP vit dans le backend Rust, l'envoi de « continue »
 * dans `state/boot`). Motifs repris du garde d'openhop externe, qui surveille les mêmes
 * erreurs dans le journal d'OpenCode.
 */
import type { ServerEvent, SessionID, StructuredError } from '@/api/types';
import { isBoolean, loadPreference, savePreference } from '@/lib/storage';

export interface OpenhopPrefs {
  /** Router le serveur OpenCode par le proxy WARP et pivoter à la limite gratuite. */
  enabled: boolean;
  /** Envoyer « continue » à la conversation coupée après une rotation réussie. */
  autoContinue: boolean;
}

export const DEFAULT_OPENHOP_PREFS: OpenhopPrefs = { enabled: false, autoContinue: true };

export const OPENHOP_PREFS_KEY = 'openhop.prefs';

/** Délai minimal entre deux rotations automatiques (celui du garde d'openhop). */
export const AUTO_HOP_COOLDOWN_MS = 75_000;

/** Chaque champ invalide reprend sa valeur par défaut sans faire perdre les autres. */
export function normalizeOpenhopPrefs(value: unknown): OpenhopPrefs {
  const raw = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return {
    enabled: isBoolean(raw.enabled) ? raw.enabled : DEFAULT_OPENHOP_PREFS.enabled,
    autoContinue: isBoolean(raw.autoContinue) ? raw.autoContinue : DEFAULT_OPENHOP_PREFS.autoContinue,
  };
}

/** Relit les préférences à chaque appel : le watcher suit un changement de réglage sans redémarrer. */
export function loadOpenhopPrefs(): OpenhopPrefs {
  return normalizeOpenhopPrefs(
    loadPreference<unknown>(OPENHOP_PREFS_KEY, DEFAULT_OPENHOP_PREFS, (value) => typeof value === 'object' && value !== null),
  );
}

export function saveOpenhopPrefs(prefs: OpenhopPrefs): void {
  savePreference(OPENHOP_PREFS_KEY, prefs);
}

/**
 * Signaux de quota épuisé reconnus par openhop : types d'erreur du fournisseur gratuit
 * (`provider.free-limit` d'OpenCode, `provider.quota` d'OpenRouter), formulations du
 * journal, ou 429. Le 429 seul compte parce que la limite gratuite d'OpenCode arrive
 * souvent sous cette forme — et l'utilisateur a activé le pivot. `provider.quota` couvre
 * les modèles `:free` d'OpenRouter, qui sont limités par IP ; sur un vrai manque de
 * crédit compte le hop ne résout rien, mais le refroidissement évite la boucle serrée.
 */
const LIMIT_PATTERNS =
  /provider\.free-limit|provider\.quota|quota_?exceeded|free usage limit|usage limit reached|rate.?limit|too many requests|credits exhausted|free-tier usage/i;

export function isFreeLimitError(error: StructuredError | null | undefined): boolean {
  if (!error) return false;
  return error.status === 429 || LIMIT_PATTERNS.test(error.type) || LIMIT_PATTERNS.test(error.message);
}

/** Temps restant avant de pouvoir pivoter à nouveau ; `0` si c'est permis. */
export function autoHopCooldownRemaining(lastHopAt: number, now: number): number {
  if (lastHopAt <= 0) return 0;
  return Math.max(0, AUTO_HOP_COOLDOWN_MS - (now - lastHopAt));
}

/** Décision de pivot déduite d'un événement serveur : quelle session, et s'il faut relancer. */
export interface AutoHopIntent {
  sessionID: SessionID;
  /**
   * `true` : la conversation s'est arrêtée, Lutin doit envoyer « continue ».
   * `false` : OpenCode a déjà planifié une relance, on change juste l'IP et il repart tout seul.
   */
  needsContinue: boolean;
}

/**
 * Lit un événement serveur et dit si la limite gratuite vient d'être atteinte. On couvre
 * les trois formes qu'OpenCode émet : un retry planifié (le cas le plus fréquent, avec
 * `retryAfterMs`), un pas cassé, ou l'exécution carrément abandonnée. Sans ça, seul le
 * dernier déclenchait un pivot — et sur un quota, OpenCode retry d'abord, donc rien ne
 * partait jamais.
 */
export function classifyLimitEvent(event: ServerEvent): AutoHopIntent | null {
  if (event.type === 'session.retry.scheduled' && isFreeLimitError(event.data.error)) {
    return { sessionID: event.data.sessionID, needsContinue: false };
  }
  if (
    (event.type === 'session.step.failed' || event.type === 'session.execution.failed') &&
    isFreeLimitError(event.data.error)
  ) {
    return { sessionID: event.data.sessionID, needsContinue: true };
  }
  return null;
}
