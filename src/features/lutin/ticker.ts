/**
 * Horloge partagée des sprites : une seule minuterie pour tous les lutins affichés, pour
 * qu'ils restent synchrones et que rien ne tourne quand aucun n'est à l'écran ou que la
 * fenêtre est cachée.
 */
import { useSyncExternalStore } from 'react';
import { SPRITE_FPS } from '@/features/lutin/sprite-frames';

const listeners = new Set<() => void>();
let tick = 0;
let timer: ReturnType<typeof setInterval> | undefined;

function start(): void {
  if (timer !== undefined || listeners.size === 0 || document.hidden) return;
  timer = setInterval(() => {
    tick += 1;
    for (const listener of listeners) listener();
  }, 1000 / SPRITE_FPS);
}

function stop(): void {
  clearInterval(timer);
  timer = undefined;
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else start();
  });
}

export function subscribeTick(listener: () => void): () => void {
  listeners.add(listener);
  start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}

export function currentTick(): number {
  return tick;
}

const noSubscription = (): (() => void) => () => undefined;

/**
 * Valeur dérivée du compteur d'images. Le composant n'est rendu de nouveau que lorsque
 * `select(tick)` change : un lutin au repos ne coûte que deux rendus toutes les cinq secondes.
 */
export function useTickValue(select: (tick: number) => number, enabled = true): number {
  return useSyncExternalStore(enabled ? subscribeTick : noSubscription, () => select(tick));
}

const reducedMotionQuery = typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

function subscribeReducedMotion(listener: () => void): () => void {
  reducedMotionQuery?.addEventListener('change', listener);
  return () => reducedMotionQuery?.removeEventListener('change', listener);
}

/** Vrai si l'utilisateur a demandé au système de réduire les animations. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, () => reducedMotionQuery?.matches ?? false);
}
