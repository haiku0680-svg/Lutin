/**
 * Répartition des jetons d'une période.
 *
 * Les lectures de cache sont tenues à part : chez un agent de code elles pèsent couramment
 * plus de 95 % du volume (le contexte est relu à chaque étape) et écraseraient tout le
 * reste dans une barre unique. La barre empilée montre donc ce que le reste de l'app
 * appelle « jetons » (`totalTokens` : entrée, sortie, réflexion, écriture du cache), et le
 * cache relu est rapporté au contexte envoyé, ce qui est sa vraie mesure d'efficacité.
 */
import type { TokenUsage } from '@/api/types';

export type TokenKind = 'input' | 'output' | 'reasoning' | 'cacheWrite';

export interface TokenSegment {
  kind: TokenKind;
  label: string;
  tokens: number;
  /** Part du total, entre 0 et 1. */
  share: number;
  /** Part arrondie à l'entier ; la somme des segments fait 100 (ou 0 sans jeton). */
  percent: number;
}

export interface TokenBreakdown {
  /** Jetons hors lectures de cache : la somme des segments. */
  total: number;
  segments: TokenSegment[];
}

const LABELS: Record<TokenKind, string> = {
  input: 'Entrée',
  output: 'Sortie',
  reasoning: 'Réflexion',
  cacheWrite: 'Cache écrit',
};

/**
 * Arrondit des parts à l'entier en gardant un total de 100 (méthode du plus fort reste) :
 * des pourcentages arrondis un à un donneraient souvent 99 ou 101.
 * Sans rien à répartir, toutes les parts valent 0.
 */
export function roundPercents(values: readonly number[]): number[] {
  const clean = values.map((value) => (Number.isFinite(value) && value > 0 ? value : 0));
  const total = clean.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return clean.map(() => 0);

  const exact = clean.map((value) => (value / total) * 100);
  const rounded = exact.map(Math.floor);
  let missing = 100 - rounded.reduce((sum, value) => sum + value, 0);
  const byRemainder = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of byRemainder) {
    if (missing <= 0) break;
    rounded[index] = (rounded[index] ?? 0) + 1;
    missing -= 1;
  }
  return rounded;
}

/** Les quatre segments de la barre, dans un ordre fixe (celui du trajet d'une requête). */
export function tokenBreakdown(usage: TokenUsage): TokenBreakdown {
  const parts: [TokenKind, number][] = [
    ['input', usage.input],
    ['output', usage.output],
    ['reasoning', usage.reasoning],
    ['cacheWrite', usage.cache.write],
  ];
  const total = parts.reduce((sum, [, tokens]) => sum + tokens, 0);
  const percents = roundPercents(parts.map(([, tokens]) => tokens));
  return {
    total,
    segments: parts.map(([kind, tokens], index) => ({
      kind,
      label: LABELS[kind],
      tokens,
      share: total > 0 ? tokens / total : 0,
      percent: percents[index] ?? 0,
    })),
  };
}

export interface CacheUsage {
  /** Jetons relus depuis le cache. */
  read: number;
  /** Contexte envoyé au modèle : entrée fraîche + cache écrit + cache relu. */
  context: number;
  /** Part du contexte servie par le cache, entre 0 et 1 ; `null` sans contexte. */
  share: number | null;
}

/** Efficacité du cache : quelle part du contexte envoyé n'a pas eu à être retraitée. */
export function cacheUsage(usage: TokenUsage): CacheUsage {
  const context = usage.input + usage.cache.write + usage.cache.read;
  return { read: usage.cache.read, context, share: context > 0 ? usage.cache.read / context : null };
}
