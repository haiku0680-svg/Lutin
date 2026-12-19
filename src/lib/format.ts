/** Mise en forme des nombres, coûts, durées et dates, en français. */
import type { ModelRef, TokenUsage } from '@/api/types';

const compact = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 });
const integer = new Intl.NumberFormat('fr-FR');
const timeOfDay = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const shortDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const longDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const weekday = new Intl.DateTimeFormat('fr-FR', { weekday: 'long' });

/** `1234` → « 1 234 ». */
export function formatInteger(value: number): string {
  return integer.format(Math.round(value));
}

/** `13036311` → « 13 M ». Pour les compteurs de jetons, où l'ordre de grandeur suffit. */
export function formatCompact(value: number): string {
  return compact.format(value);
}

/** Total des jetons facturés d'un usage (hors lectures de cache, quasi gratuites). */
export function totalTokens(usage: TokenUsage): number {
  return usage.input + usage.output + usage.reasoning + usage.cache.write;
}

/** Coût en dollars : plus le montant est petit, plus on montre de décimales. */
export function formatCost(dollars: number): string {
  if (dollars === 0) return '0 $';
  if (dollars < 0.01) return '< 0,01 $';
  const digits = dollars < 10 ? 2 : dollars < 100 ? 1 : 0;
  return `${dollars.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits })} $`;
}

/** Durée lisible : « 850 ms », « 4,2 s », « 3 min 12 s », « 1 h 04 ». */
export function formatDuration(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return '—';
  // L'arrondi précède le choix de l'unité : fait après coup, il la ferait déborder
  // (999,5 ms → « 1000 ms », 59,5 s → « 60 s », 119,5 s → « 1 min 60 s »).
  const wholeMilliseconds = Math.round(milliseconds);
  if (wholeMilliseconds < 1000) return `${wholeMilliseconds} ms`;
  const seconds = milliseconds / 1000;
  if (seconds < 10) return `${seconds.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} s`;
  const wholeSeconds = Math.round(seconds);
  if (wholeSeconds < 60) return `${wholeSeconds} s`;
  const minutes = Math.floor(wholeSeconds / 60);
  if (minutes < 60) return `${minutes} min ${String(wholeSeconds % 60).padStart(2, '0')} s`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

/** Chronomètre compact pour une activité en cours : « 0:07 », « 12:40 ». */
export function formatElapsed(milliseconds: number): string {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** Heure seule : « 14:32 ». */
export function formatTime(timestamp: number): string {
  return timeOfDay.format(timestamp);
}

/** Date relative courte pour les listes : « 14:32 », « hier », « lundi », « 3 déc. ». */
export function formatRelativeDay(timestamp: number, now = Date.now()): string {
  const days = Math.round((startOfDay(now) - startOfDay(timestamp)) / 86_400_000);
  if (days <= 0) return formatTime(timestamp);
  if (days === 1) return 'hier';
  if (days < 7) return weekday.format(timestamp);
  return shortDate.format(timestamp);
}

/** Intitulé de groupe chronologique : « Aujourd'hui », « Hier », « Cette semaine », « Plus ancien ». */
export function dayBucket(timestamp: number, now = Date.now()): 'today' | 'yesterday' | 'week' | 'older' {
  const days = Math.round((startOfDay(now) - startOfDay(timestamp)) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return 'week';
  return 'older';
}

export const DAY_BUCKET_LABELS: Record<ReturnType<typeof dayBucket>, string> = {
  today: "Aujourd'hui",
  yesterday: 'Hier',
  week: 'Cette semaine',
  older: 'Plus ancien',
};

/** Date complète : « 3 décembre 2026 à 14:32 ». */
export function formatDateTime(timestamp: number): string {
  return `${longDate.format(timestamp)} à ${timeOfDay.format(timestamp)}`;
}

/** « anthropic/claude-sonnet-4-6 · max » : forme canonique d'une référence de modèle. */
export function formatModelRef(model: ModelRef | undefined): string {
  if (!model) return 'modèle par défaut';
  // L'identifiant seul ne désigne pas un modèle : le serveur propose le même chez plusieurs
  // fournisseurs. Un fournisseur vide (modèle encore inconnu) ne doit pas pour autant donner « / ».
  const name = model.providerID ? `${model.providerID}/${model.id}` : model.id;
  return model.variant && model.variant !== 'default' ? `${name} · ${model.variant}` : name;
}

/** Taille de fichier : « 4,1 ko », « 2,3 Mo ». */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  const units = ['ko', 'Mo', 'Go'];
  let value = bytes / 1024;
  let unit = 0;
  // On compare la valeur telle qu'elle sera affichée, arrondie au dixième : sinon
  // 1 048 575 o s'écrirait « 1 024 ko » au lieu de « 1 Mo ».
  while (Math.round(value * 10) / 10 >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} ${units[unit]}`;
}

/** Accord simple du pluriel : `plural(3, 'fichier')` → « 3 fichiers ». */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${formatInteger(count)} ${count > 1 ? pluralForm : singular}`;
}
