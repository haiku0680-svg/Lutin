/** Regroupement des rechargements : accalmie, attente maximale, un seul chargement à la fois. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRefreshScheduler, type RefreshScheduler } from '@/features/diff/refresh-scheduler';

describe('createRefreshScheduler', () => {
  let runs: number;
  let scheduler: RefreshScheduler;

  beforeEach(() => {
    vi.useFakeTimers();
    runs = 0;
    scheduler = createRefreshScheduler({
      run: () => {
        runs += 1;
      },
      delay: 400,
      maxWait: 3000,
    });
  });

  afterEach(() => {
    scheduler.dispose();
    vi.useRealTimers();
  });

  it('ne recharge rien sans demande', () => {
    vi.advanceTimersByTime(10_000);
    expect(runs).toBe(0);
  });

  it('attend l’accalmie avant de recharger', () => {
    scheduler.request();
    vi.advanceTimersByTime(399);
    expect(runs).toBe(0);
    vi.advanceTimersByTime(1);
    expect(runs).toBe(1);
  });

  it('regroupe une rafale en un seul rechargement', () => {
    for (let index = 0; index < 5; index += 1) {
      scheduler.request();
      vi.advanceTimersByTime(200);
    }
    expect(runs).toBe(0);
    vi.advanceTimersByTime(400);
    expect(runs).toBe(1);
    vi.advanceTimersByTime(10_000);
    expect(runs).toBe(1);
  });

  it('n’attend jamais plus que l’attente maximale pendant une rafale continue', () => {
    for (let elapsed = 0; elapsed < 3000; elapsed += 100) {
      scheduler.request();
      vi.advanceTimersByTime(100);
    }
    expect(runs).toBe(1);
  });

  it('repart de zéro après un rechargement', () => {
    scheduler.request();
    vi.advanceTimersByTime(400);
    scheduler.request();
    vi.advanceTimersByTime(399);
    expect(runs).toBe(1);
    vi.advanceTimersByTime(1);
    expect(runs).toBe(2);
  });

  it('ne lance pas deux chargements à la fois, puis rattrape la demande retenue', () => {
    scheduler.request();
    vi.advanceTimersByTime(400);
    expect(runs).toBe(1);
    scheduler.setBusy(true);
    scheduler.request();
    scheduler.request();
    vi.advanceTimersByTime(5000);
    expect(runs).toBe(1);
    scheduler.setBusy(false);
    vi.advanceTimersByTime(399);
    expect(runs).toBe(1);
    vi.advanceTimersByTime(1);
    expect(runs).toBe(2);
  });

  it('ne recharge pas à la fin d’un chargement si rien n’a été demandé entre-temps', () => {
    scheduler.setBusy(true);
    scheduler.setBusy(false);
    vi.advanceTimersByTime(5000);
    expect(runs).toBe(0);
  });

  it('retient les demandes tant que le panneau est masqué', () => {
    scheduler.setActive(false);
    scheduler.request();
    scheduler.request();
    vi.advanceTimersByTime(60_000);
    expect(runs).toBe(0);
  });

  it('recharge sans attendre au retour du panneau, une seule fois', () => {
    scheduler.setActive(false);
    scheduler.request();
    scheduler.request();
    scheduler.setActive(true);
    vi.advanceTimersByTime(0);
    expect(runs).toBe(1);
    vi.advanceTimersByTime(10_000);
    expect(runs).toBe(1);
  });

  it('ne recharge pas au retour du panneau si rien n’a changé', () => {
    scheduler.setActive(false);
    scheduler.setActive(true);
    vi.advanceTimersByTime(10_000);
    expect(runs).toBe(0);
  });

  it('annule une demande en attente quand le panneau est masqué avant l’échéance', () => {
    scheduler.request();
    vi.advanceTimersByTime(200);
    scheduler.setActive(false);
    vi.advanceTimersByTime(10_000);
    expect(runs).toBe(0);
    scheduler.setActive(true);
    vi.advanceTimersByTime(0);
    expect(runs).toBe(1);
  });

  it('attend la fin du chargement en cours au retour du panneau', () => {
    scheduler.setBusy(true);
    scheduler.setActive(false);
    scheduler.request();
    scheduler.setActive(true);
    vi.advanceTimersByTime(5000);
    expect(runs).toBe(0);
    scheduler.setBusy(false);
    vi.advanceTimersByTime(400);
    expect(runs).toBe(1);
  });

  it('oublie tout une fois arrêté', () => {
    scheduler.request();
    scheduler.dispose();
    vi.advanceTimersByTime(10_000);
    expect(runs).toBe(0);
  });
});
