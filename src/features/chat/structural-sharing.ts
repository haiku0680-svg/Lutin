/**
 * Partage de structure : entre deux versions d'un même arbre de données, garder les
 * références de l'ancienne partout où le contenu n'a pas changé.
 *
 * La chronologie est recalculée à chaque événement du direct, et une relecture REST remplace
 * les messages par des copies identiques : sans cela, `memo` ne retiendrait rien et tout le
 * fil serait redessiné à chaque lettre reçue.
 */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function keyOf(value: unknown): string | undefined {
  return isPlainObject(value) && typeof value.key === 'string' ? value.key : undefined;
}

/**
 * Éléments de l'ancienne liste, retrouvables par leur champ `key`. Les listes de la
 * chronologie grandissent par les deux bouts (messages anciens en tête, direct en queue) :
 * comparer par position ferait tout changer au moindre ajout en tête.
 */
function indexByKey(items: readonly unknown[]): Map<string, unknown> | null {
  const index = new Map<string, unknown>();
  for (const item of items) {
    const key = keyOf(item);
    if (key === undefined) return null;
    index.set(key, item);
  }
  return index;
}

function shareArray(previous: readonly unknown[], next: readonly unknown[]): readonly unknown[] {
  const byKey = indexByKey(previous);
  let same = previous.length === next.length;
  const shared = next.map((item, position) => {
    const key = byKey ? keyOf(item) : undefined;
    const counterpart = key !== undefined ? byKey?.get(key) : previous[position];
    const result = shareStructure(counterpart, item);
    if (result !== previous[position]) same = false;
    return result;
  });
  return same ? previous : shared;
}

function shareObject(previous: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown> {
  const keys = Object.keys(next);
  let same = Object.keys(previous).length === keys.length;
  const shared: Record<string, unknown> = {};
  for (const key of keys) {
    const result = shareStructure(previous[key], next[key]);
    shared[key] = result;
    if (result !== previous[key] || !Object.hasOwn(previous, key)) same = false;
  }
  return same ? previous : shared;
}

/**
 * Renvoie une valeur égale à `next` qui réutilise les objets et tableaux de `previous`
 * partout où ils sont identiques en profondeur. Ne modifie aucun des deux.
 */
export function shareStructure<T>(previous: unknown, next: T): T {
  if (Object.is(previous, next)) return next;
  if (Array.isArray(previous) && Array.isArray(next)) return shareArray(previous, next) as T;
  if (isPlainObject(previous) && isPlainObject(next)) return shareObject(previous, next) as T;
  return next;
}
