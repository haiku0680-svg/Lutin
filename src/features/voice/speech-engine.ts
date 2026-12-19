/**
 * Moteur de lecture : enchaîne les morceaux de texte sur `window.speechSynthesis`.
 *
 * Les types ci-dessous ne décrivent que ce dont le moteur se sert de l'API Web Speech :
 * les tests lui substituent une fausse synthèse, sans navigateur.
 */
import type { VoiceLike } from '@/features/voice/voice-prefs';

export interface UtteranceLike {
  text: string;
  lang: string;
  voice: VoiceLike | null;
  rate: number;
  pitch: number;
  volume: number;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
}

export interface SynthLike {
  speak(utterance: UtteranceLike): void;
  cancel(): void;
  getVoices(): readonly VoiceLike[];
  addEventListener(type: 'voiceschanged', listener: () => void): void;
  removeEventListener(type: 'voiceschanged', listener: () => void): void;
}

export interface SpeechPlatform {
  synth: SynthLike;
  createUtterance(text: string): UtteranceLike;
}

export interface SpeakSettings {
  voice: VoiceLike | null;
  /** Langue de l'énoncé : celle de la voix, pour que la prononciation suive. */
  lang: string;
  rate: number;
  pitch: number;
  volume: number;
}

export interface PlayHandlers {
  /** Tout a été lu, ou la synthèse a été coupée par quelqu'un d'autre. */
  onEnd: () => void;
  onError: (reason: string) => void;
}

/** Erreurs qui ne sont que la conséquence d'un arrêt demandé : rien à signaler. */
const QUIET_ERRORS = new Set(['interrupted', 'canceled']);

/** La synthèse du navigateur, si elle existe (absente des tests et de certains WebView). */
export function detectSpeechPlatform(): SpeechPlatform | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    return null;
  }
  const synth = window.speechSynthesis;
  return {
    // Les objets natifs ont la forme attendue ; seul le type de `voice` est plus large ici.
    synth: synth as unknown as SynthLike,
    createUtterance: (text) => new SpeechSynthesisUtterance(text) as unknown as UtteranceLike,
  };
}

export class SpeechPlayer {
  private readonly platform: SpeechPlatform;
  /** Numéro de la lecture en cours : un rappel d'une lecture abandonnée est ignoré. */
  private run = 0;
  /**
   * L'énoncé en cours est gardé ici : Chrome peut ramasser un énoncé que plus rien ne
   * référence, et son `onend` ne se déclenche alors jamais.
   */
  private current: UtteranceLike | null = null;

  constructor(platform: SpeechPlatform) {
    this.platform = platform;
  }

  get playing(): boolean {
    return this.current !== null;
  }

  /** Lit `chunks` l'un après l'autre ; remplace toute lecture en cours. */
  play(chunks: readonly string[], settings: SpeakSettings, handlers: PlayHandlers): void {
    this.halt();
    const run = this.run;
    let index = 0;

    const finish = (): void => {
      this.current = null;
      handlers.onEnd();
    };

    const next = (): void => {
      if (run !== this.run) return;
      const text = chunks[index];
      index += 1;
      if (text === undefined) {
        finish();
        return;
      }
      const utterance = this.platform.createUtterance(text);
      utterance.lang = settings.lang;
      if (settings.voice) utterance.voice = settings.voice;
      utterance.rate = settings.rate;
      utterance.pitch = settings.pitch;
      utterance.volume = settings.volume;
      utterance.onend = next;
      utterance.onerror = (event) => {
        if (run !== this.run) return;
        this.run += 1;
        if (QUIET_ERRORS.has(event.error ?? '')) {
          // Coupée de l'extérieur (une autre app, le système) : on s'arrête simplement.
          finish();
          return;
        }
        this.current = null;
        this.platform.synth.cancel();
        handlers.onError(event.error ?? 'erreur inconnue');
      };
      this.current = utterance;
      this.platform.synth.speak(utterance);
    };

    next();
  }

  /** Arrête la lecture ; renvoie vrai s'il y en avait une. */
  stop(): boolean {
    const was = this.current !== null;
    this.halt();
    return was;
  }

  private halt(): void {
    this.run += 1;
    this.current = null;
    // Même sans lecture connue : une file restée coincée (bogue de Chrome) bloquerait la suivante.
    this.platform.synth.cancel();
  }
}
