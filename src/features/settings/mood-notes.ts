/** Ce que raconte la page du lutin : quand on croise chaque humeur, et quelques chiffres. */
import type { ScannerMode } from '@/features/lutin/scanner';
import { frameKey, MOOD_LABELS, restKey, spritePixels, SPRITE_FPS } from '@/features/lutin/sprite-frames';
import type { Mood } from '@/state/session-reducer';

/** Nom d'une humeur pour une étiquette, avec sa majuscule : « Réfléchit », « Au repos ». */
export function moodName(mood: Mood): string {
  const label = MOOD_LABELS[mood];
  return label.charAt(0).toLocaleUpperCase('fr') + label.slice(1);
}

export interface MoodNote {
  /** À quel moment l'app montre cette humeur. */
  when: string;
  /** Ce que fait le lutin à l'écran. */
  gesture: string;
}

export const MOOD_NOTES: Record<Mood, MoodNote> = {
  idle: {
    when: 'Quand l’agent n’a rien en cours et attend votre prochain message.',
    gesture: 'Immobile, il cligne des yeux de temps en temps pour montrer qu’il est là.',
  },
  thinking: {
    when: 'Quand le modèle réfléchit : avant de répondre, puis entre deux outils.',
    gesture: 'Il regarde sa bulle de pensée se former, point par point.',
  },
  writing: {
    when: 'Quand la réponse s’écrit, lettre à lettre.',
    gesture: 'Les yeux baissés, il tape du pied et les caractères s’alignent au sol.',
  },
  working: {
    when: 'Quand un outil tourne : lecture, recherche, commande, modification de fichier.',
    gesture: 'Un petit saut par seconde, des étincelles tout autour.',
  },
  waiting: {
    when: 'Quand l’agent a besoin de vous : une permission à accorder, une question à trancher.',
    gesture: 'Il lève les yeux vers un point d’interrogation qui clignote.',
  },
  error: {
    when: 'Quand une réponse échoue, ou qu’un chargement ne passe pas.',
    gesture: 'Il sursaute, puis garde les yeux plissés.',
  },
  done: {
    when: 'Juste après une réponse menée à bien, pendant quelques secondes.',
    gesture: 'Deux sauts de joie, sous des étoiles qui scintillent.',
  },
  sleeping: {
    when: 'Après quelques minutes sans activité, ou quand il n’y a rien à montrer.',
    gesture: 'Les yeux fermés, il laisse monter un « z ».',
  },
};

const SCANNER_SENTENCES: Record<ScannerMode, string> = {
  scan: 'Le scanner balaie sa rangée de blocs, sans s’arrêter.',
  pulse: 'Le scanner clignote lentement : c’est à vous.',
  still: 'Le scanner reste allumé, immobile.',
  off: 'Le scanner est éteint.',
};

/** Ce que fait le scanner dans un mode donné, en une phrase. */
export function scannerSentence(mode: ScannerMode): string {
  return SCANNER_SENTENCES[mode];
}

/** Trente secondes d'animation : bien plus que la plus longue boucle d'une humeur. */
const SAMPLED_FRAMES = 30 * SPRITE_FPS;

const signature = (mood: Mood, key: number): string =>
  spritePixels(mood, key)
    .map((pixel) => `${pixel.x},${pixel.y},${pixel.ink}`)
    .sort()
    .join(';');

/**
 * Nombre de dessins différents dans la boucle d'une humeur. Deux images de numéros
 * différents peuvent être identiques : on compare donc les pixels, pas les numéros.
 */
export function poseCount(mood: Mood): number {
  const keys = new Set<number>();
  for (let tick = 0; tick < SAMPLED_FRAMES; tick += 1) keys.add(frameKey(mood, tick));
  const drawings = new Set<string>();
  for (const key of keys) drawings.add(signature(mood, key));
  return drawings.size;
}

/** Nombre de pixels allumés dans la pose de repos d'une humeur, accessoires compris. */
export function litPixelCount(mood: Mood): number {
  return spritePixels(mood, restKey(mood)).length;
}

/** Humeur qui suit `mood` dans `moods`, en boucle (défilé, clic sur le lutin). */
export function nextMood(moods: readonly Mood[], mood: Mood): Mood {
  const index = moods.indexOf(mood);
  return moods[(index + 1) % moods.length] ?? mood;
}
