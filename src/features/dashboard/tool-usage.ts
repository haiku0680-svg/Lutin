/** Fiabilité des outils : du relevé du serveur aux lignes du tableau, les plus appelés d'abord. */
import type { StatsTools, ToolTotals } from '@/api/types';

export interface ToolRates {
  /** Parts des appels, entre 0 et 1 ; `null` quand il n'y a eu aucun appel. */
  successRate: number | null;
  failureRate: number | null;
}

export interface ToolRow extends ToolTotals, ToolRates {
  name: string;
  /** Durée médiane d'un appel en millisecondes ; `null` si le serveur ne la donne pas. */
  durationP50: number | null;
}

export interface ToolReport extends ToolRates {
  /** `none` : le serveur n'a rien relevé ; `summary` : des totaux sans détail par outil. */
  mode: StatsTools['mode'];
  totals: ToolTotals;
  rows: ToolRow[];
}

const NO_CALLS: ToolTotals = { calls: 0, succeeded: 0, failed: 0, unfinished: 0 };

/**
 * Taux rapportés à tous les appels, inachevés compris : la barre et le pourcentage
 * gardent ainsi le même dénominateur. Si le total annoncé est inférieur à la somme de ses
 * parties (relevé pris en cours d'exécution), c'est la somme qui fait foi.
 */
export function toolRates(totals: ToolTotals): ToolRates {
  const calls = Math.max(totals.calls, totals.succeeded + totals.failed + totals.unfinished);
  if (calls <= 0) return { successRate: null, failureRate: null };
  return { successRate: totals.succeeded / calls, failureRate: totals.failed / calls };
}

export function toolReport(tools: StatsTools): ToolReport {
  if (tools.mode === 'none') return { mode: 'none', totals: NO_CALLS, rows: [], ...toolRates(NO_CALLS) };
  const report = { mode: tools.mode, totals: tools.totals, ...toolRates(tools.totals) };
  if (tools.mode === 'summary') return { ...report, rows: [] };

  const rows = tools.usage
    .filter((usage) => usage.calls > 0 || usage.succeeded + usage.failed + usage.unfinished > 0)
    .map((usage): ToolRow => ({
      name: usage.name,
      calls: usage.calls,
      succeeded: usage.succeeded,
      failed: usage.failed,
      unfinished: usage.unfinished,
      durationP50: usage.durationP50 ?? null,
      ...toolRates(usage),
    }))
    .sort((a, b) => b.calls - a.calls || b.failed - a.failed || a.name.localeCompare(b.name));
  return { ...report, rows };
}
