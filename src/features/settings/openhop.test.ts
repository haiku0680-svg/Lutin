import { describe, expect, it } from 'vitest';
import type { ServerEvent } from '@/api/types';
import {
  AUTO_HOP_COOLDOWN_MS,
  autoHopCooldownRemaining,
  classifyLimitEvent,
  DEFAULT_OPENHOP_PREFS,
  isFreeLimitError,
  normalizeOpenhopPrefs,
} from '@/features/settings/openhop';

describe('reconnaissance de la limite gratuite', () => {
  it('reconnaît le type du fournisseur gratuit et les formulations du journal', () => {
    expect(isFreeLimitError({ type: 'provider.free-limit', message: 'consumed' })).toBe(true);
    expect(isFreeLimitError({ type: 'provider_error', message: 'Free usage limit reached' })).toBe(true);
    expect(isFreeLimitError({ type: 'x', message: 'QuotaExceeded for this IP' })).toBe(true);
    expect(isFreeLimitError({ type: 'x', message: 'too many requests' })).toBe(true);
    expect(isFreeLimitError({ type: 'provider.quota', message: 'requires more credits', status: 402 })).toBe(true);
  });

  it('reconnaît un 429 même sans formulation connue', () => {
    expect(isFreeLimitError({ type: 'http', message: 'nope', status: 429 })).toBe(true);
  });

  it('laisse passer les autres erreurs', () => {
    expect(isFreeLimitError({ type: 'provider_error', message: 'invalid api key', status: 401 })).toBe(false);
    expect(isFreeLimitError({ type: 'network', message: 'fetch failed' })).toBe(false);
    expect(isFreeLimitError(undefined)).toBe(false);
    expect(isFreeLimitError(null)).toBe(false);
  });
});

describe('préférences openhop', () => {
  it('retombe sur les défauts champ par champ', () => {
    expect(normalizeOpenhopPrefs(undefined)).toEqual(DEFAULT_OPENHOP_PREFS);
    expect(normalizeOpenhopPrefs({ enabled: true })).toEqual({ enabled: true, autoContinue: true });
    expect(normalizeOpenhopPrefs({ enabled: 'oui', autoContinue: 0 })).toEqual(DEFAULT_OPENHOP_PREFS);
    expect(normalizeOpenhopPrefs({ enabled: false, autoContinue: false })).toEqual({
      enabled: false,
      autoContinue: false,
    });
  });
});

describe('déclencheur de pivot à partir d’un événement serveur', () => {
  const freeLimit = { type: 'provider.free-limit', message: 'consumed' };
  const other = { type: 'network', message: 'fetch failed' };
  const base = { id: 'e', data: { sessionID: 'ses_1', assistantMessageID: 'msg_1' } };

  it('pivote sans « continue » quand OpenCode a planifié la relance', () => {
    const event = {
      ...base,
      type: 'session.retry.scheduled',
      data: { ...base.data, attempt: 1, at: 0, error: freeLimit },
    } as ServerEvent;
    expect(classifyLimitEvent(event)).toEqual({ sessionID: 'ses_1', needsContinue: false });
  });

  it('demande un « continue » sur un pas cassé par la limite', () => {
    const event = {
      ...base,
      type: 'session.step.failed',
      data: { ...base.data, error: freeLimit },
    } as ServerEvent;
    expect(classifyLimitEvent(event)).toEqual({ sessionID: 'ses_1', needsContinue: true });
  });

  it('demande un « continue » quand toute l’exécution tombe', () => {
    const event = {
      ...base,
      type: 'session.execution.failed',
      data: { sessionID: 'ses_1', error: freeLimit },
    } as ServerEvent;
    expect(classifyLimitEvent(event)).toEqual({ sessionID: 'ses_1', needsContinue: true });
  });

  it('ignore les autres erreurs et les événements non pertinents', () => {
    const notFreeLimit = {
      ...base,
      type: 'session.step.failed',
      data: { ...base.data, error: other },
    } as ServerEvent;
    const unrelated = {
      ...base,
      type: 'session.execution.started',
      data: { sessionID: 'ses_1' },
    } as ServerEvent;
    expect(classifyLimitEvent(notFreeLimit)).toBeNull();
    expect(classifyLimitEvent(unrelated)).toBeNull();
  });
});

describe('délai entre rotations automatiques', () => {
  it('interdit un second pivot pendant le refroidissement', () => {
    expect(autoHopCooldownRemaining(0, 100_000)).toBe(0);
    expect(autoHopCooldownRemaining(100_000, 100_000)).toBe(AUTO_HOP_COOLDOWN_MS);
    expect(autoHopCooldownRemaining(100_000, 100_000 + AUTO_HOP_COOLDOWN_MS)).toBe(0);
    expect(autoHopCooldownRemaining(100_000, 100_000 + AUTO_HOP_COOLDOWN_MS + 1)).toBe(0);
  });
});
