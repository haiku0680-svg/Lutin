/** Tests de la cadence des reconnexions d'un terminal. */
import { describe, expect, it } from 'vitest';
import {
  nextAttempt,
  RECONNECT_MAX_MS,
  RECONNECT_MIN_MS,
  reconnectDelay,
  STABLE_CONNECTION_MS,
} from '@/features/terminal/reconnect';

describe('reconnectDelay', () => {
  it('double l’attente à chaque tentative, à partir d’une demi-seconde', () => {
    expect([1, 2, 3, 4, 5].map(reconnectDelay)).toEqual([500, 1000, 2000, 4000, 8000]);
  });

  it('plafonne l’attente, aussi loin que l’on aille', () => {
    for (const attempt of [6, 7, 20, 1000, Number.MAX_SAFE_INTEGER]) {
      expect(reconnectDelay(attempt)).toBe(RECONNECT_MAX_MS);
    }
  });

  it('ne décroît jamais d’une tentative à la suivante', () => {
    for (let attempt = 1; attempt < 40; attempt += 1) {
      expect(reconnectDelay(attempt + 1)).toBeGreaterThanOrEqual(reconnectDelay(attempt));
    }
  });

  it('traite un numéro de tentative invalide comme la première', () => {
    for (const attempt of [0, -3, 0.4, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(reconnectDelay(attempt)).toBe(RECONNECT_MIN_MS);
    }
  });
});

describe('nextAttempt', () => {
  it('compte une tentative de plus quand la connexion ne s’est jamais ouverte', () => {
    expect(nextAttempt(0, null)).toBe(1);
    expect(nextAttempt(3, null)).toBe(4);
  });

  it('compte une tentative de plus quand la connexion s’est refermée aussitôt', () => {
    expect(nextAttempt(2, 0)).toBe(3);
    expect(nextAttempt(2, STABLE_CONNECTION_MS - 1)).toBe(3);
  });

  it('repart de la première tentative après une connexion restée stable', () => {
    expect(nextAttempt(6, STABLE_CONNECTION_MS)).toBe(1);
    expect(nextAttempt(6, 3_600_000)).toBe(1);
  });

  it('fait donc croître l’attente tant que le serveur ne tient pas la connexion', () => {
    let attempt = 0;
    const delays: number[] = [];
    for (const openForMs of [null, 40, null, 120, null, null]) {
      attempt = nextAttempt(attempt, openForMs);
      delays.push(reconnectDelay(attempt));
    }

    expect(delays).toEqual([500, 1000, 2000, 4000, 8000, 8000]);
  });
});
