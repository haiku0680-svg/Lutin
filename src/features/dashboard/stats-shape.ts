/**
 * Remise en forme de la réponse de `GET /api/experimental/session/stats`.
 *
 * La route est expérimentale : plutôt que de faire confiance au type annoncé, chaque champ
 * est relu et ramené à une valeur sûre (nombre fini positif, tableau, jour valide). Une
 * réponse partielle donne ainsi des zéros à l'écran, jamais un plantage ni un « NaN ».
 */
import type { ModelUsage, SessionStats, StatsTools, TokenUsage, ToolTotals, ToolUsage } from '@/api/types';
import { isDayKey, type DayKey } from '@/features/dashboard/day-key';

export interface DayActivity {
  date: DayKey;
  steps: number;
}

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Quantité : un nombre fini et positif, sinon zéro. */
function amount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function count(value: unknown): number {
  return Math.round(amount(value));
}

function parseTokens(value: unknown): TokenUsage {
  const record = fields(value);
  const cache = fields(record?.cache);
  return {
    input: amount(record?.input),
    output: amount(record?.output),
    reasoning: amount(record?.reasoning),
    cache: { read: amount(cache?.read), write: amount(cache?.write) },
  };
}

function parseTotals(value: unknown): ToolTotals {
  const record = fields(value);
  return {
    calls: count(record?.calls),
    succeeded: count(record?.succeeded),
    failed: count(record?.failed),
    unfinished: count(record?.unfinished),
  };
}

function parseToolUsage(value: unknown): ToolUsage | null {
  const record = fields(value);
  if (!record || typeof record.name !== 'string' || record.name.length === 0) return null;
  const usage: ToolUsage = { name: record.name, ...parseTotals(record) };
  // Une durée nulle est une vraie mesure (outil instantané) : seule l'absence est omise.
  if (typeof record.durationP50 === 'number' && Number.isFinite(record.durationP50) && record.durationP50 >= 0) {
    usage.durationP50 = record.durationP50;
  }
  return usage;
}

function parseTools(value: unknown): StatsTools {
  const record = fields(value);
  if (!record || (record.mode !== 'summary' && record.mode !== 'detail')) return { mode: 'none' };
  const totals = parseTotals(record.totals);
  if (record.mode === 'summary') return { mode: 'summary', totals };
  const usage = list(record.usage)
    .map(parseToolUsage)
    .filter((item) => item !== null);
  return { mode: 'detail', totals, usage };
}

/** Jours actifs triés par date ; les doublons éventuels d'un même jour sont additionnés. */
export function parseActivity(value: unknown): DayActivity[] {
  const byDay = new Map<DayKey, number>();
  for (const item of list(value)) {
    const record = fields(item);
    if (!record || !isDayKey(record.date)) continue;
    const steps = count(record.steps);
    if (steps === 0) continue;
    byDay.set(record.date, (byDay.get(record.date) ?? 0) + steps);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, steps]) => ({ date, steps }));
}

function parseModel(value: unknown): ModelUsage | null {
  const record = fields(value);
  const model = fields(record?.model);
  if (!record || !model || typeof model.id !== 'string' || typeof model.providerID !== 'string') return null;
  return {
    model: {
      id: model.id,
      providerID: model.providerID,
      ...(typeof model.variant === 'string' && model.variant.length > 0 ? { variant: model.variant } : {}),
    },
    steps: count(record.steps),
    tokens: parseTokens(record.tokens),
    cost: amount(record.cost),
  };
}

/** Statistiques d'une période sans la moindre activité. */
export function emptyStats(from = 0, to = 0): SessionStats {
  return {
    range: { from, to },
    sessions: 0,
    subagents: 0,
    prompts: 0,
    steps: 0,
    tokens: parseTokens(null),
    cost: 0,
    tools: { mode: 'none' },
    activeDays: 0,
    streak: 0,
    activity: [],
    models: [],
  };
}

/**
 * Valide et normalise la réponse du serveur. Lève si ce n'est même pas un objet : mieux
 * vaut l'état d'erreur (avec « Réessayer ») qu'un tableau de bord rempli de faux zéros.
 */
export function parseStats(value: unknown): SessionStats {
  const record = fields(value);
  if (!record) throw new Error('Le serveur a renvoyé des statistiques illisibles.');
  const range = fields(record.range);
  return {
    range: { from: amount(range?.from), to: amount(range?.to) },
    sessions: count(record.sessions),
    subagents: count(record.subagents),
    prompts: count(record.prompts),
    steps: count(record.steps),
    tokens: parseTokens(record.tokens),
    cost: amount(record.cost),
    tools: parseTools(record.tools),
    activeDays: count(record.activeDays),
    streak: count(record.streak),
    activity: parseActivity(record.activity),
    models: list(record.models)
      .map(parseModel)
      .filter((item) => item !== null),
  };
}

/** Vrai si rien ne s'est passé sur la période : ni conversation, ni message, ni étape. */
export function isEmptyStats(stats: SessionStats): boolean {
  return stats.sessions === 0 && stats.prompts === 0 && stats.steps === 0;
}
