/**
 * Bilan chiffré d'un tour, en quelques mots : ce qui se lit sous la réponse de l'agent une
 * fois qu'il est revenu au repos.
 */
import type { TurnSummary } from '@/features/chat/timeline';
import { formatCompact, formatCost, formatDuration, plural } from '@/lib/format';

/** Durée du tour, ou `null` si elle est inconnue. */
export function turnDuration(summary: TurnSummary | null): string | null {
  return summary === null || summary.durationMs === null ? null : formatDuration(summary.durationMs);
}

/**
 * Chiffres du tour, dans l'ordre où on les lit : étapes, outils, jetons, coût. Rien de ce
 * qui est inconnu ou nul n'y figure : « 0 outil » n'apprend rien, et un coût de zéro veut
 * presque toujours dire « non facturé au jeton » (abonnement, modèle local), pas « gratuit ».
 */
export function turnFacts(summary: TurnSummary): string[] {
  const facts: string[] = [];
  // Une seule étape est le cas ordinaire : la mentionner serait du bruit.
  if (summary.steps > 1) facts.push(plural(summary.steps, 'étape'));
  if (summary.tools > 0) facts.push(plural(summary.tools, 'outil'));
  if (summary.tokens !== null && summary.tokens > 0) {
    facts.push(`${formatCompact(summary.tokens)} ${summary.tokens > 1 ? 'jetons' : 'jeton'}`);
  }
  if (summary.cost !== null && summary.cost > 0) facts.push(formatCost(summary.cost));
  return facts;
}
