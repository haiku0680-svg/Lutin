import { describe, expect, it } from 'vitest';
import type { StatsTools } from '@/api/types';
import { toolRates, toolReport } from '@/features/dashboard/tool-usage';

describe('toolRates', () => {
  it('rapporte réussites et échecs à tous les appels, inachevés compris', () => {
    expect(toolRates({ calls: 10, succeeded: 8, failed: 1, unfinished: 1 })).toEqual({
      successRate: 0.8,
      failureRate: 0.1,
    });
  });

  it('n’a pas de taux sans appel', () => {
    expect(toolRates({ calls: 0, succeeded: 0, failed: 0, unfinished: 0 })).toEqual({
      successRate: null,
      failureRate: null,
    });
  });

  it('prend la somme des issues quand le total annoncé est en retard sur elles', () => {
    expect(toolRates({ calls: 5, succeeded: 8, failed: 2, unfinished: 0 })).toEqual({
      successRate: 0.8,
      failureRate: 0.2,
    });
  });

  it('donne zéro, et non « aucun taux », à un outil qui échoue toujours', () => {
    expect(toolRates({ calls: 15, succeeded: 0, failed: 15, unfinished: 0 })).toEqual({
      successRate: 0,
      failureRate: 1,
    });
  });
});

describe('toolReport', () => {
  const detail: StatsTools = {
    mode: 'detail',
    totals: { calls: 5200, succeeded: 4970, failed: 228, unfinished: 2 },
    usage: [
      { name: 'read', calls: 120, succeeded: 120, failed: 0, unfinished: 0, durationP50: 0 },
      { name: 'websearch', calls: 15, succeeded: 0, failed: 15, unfinished: 0 },
      { name: 'shell', calls: 4954, succeeded: 4756, failed: 196, unfinished: 2, durationP50: 1997 },
      { name: 'edit', calls: 96, succeeded: 79, failed: 17, unfinished: 0, durationP50: 74.5 },
      { name: 'grep', calls: 15, succeeded: 15, failed: 0, unfinished: 0, durationP50: 31 },
      { name: 'jamais-servi', calls: 0, succeeded: 0, failed: 0, unfinished: 0 },
    ],
  };

  it('classe les outils du plus au moins appelé', () => {
    expect(toolReport(detail).rows.map((row) => row.name)).toEqual(['shell', 'read', 'edit', 'websearch', 'grep']);
  });

  it('place d’abord, à appels égaux, celui qui échoue le plus', () => {
    const rows = toolReport(detail).rows;
    expect(rows[3]?.name).toBe('websearch');
    expect(rows[4]?.name).toBe('grep');
  });

  it('départage enfin par le nom', () => {
    const report = toolReport({
      mode: 'detail',
      totals: { calls: 4, succeeded: 4, failed: 0, unfinished: 0 },
      usage: [
        { name: 'write', calls: 2, succeeded: 2, failed: 0, unfinished: 0 },
        { name: 'glob', calls: 2, succeeded: 2, failed: 0, unfinished: 0 },
      ],
    });
    expect(report.rows.map((row) => row.name)).toEqual(['glob', 'write']);
  });

  it('écarte les outils qui n’ont pas servi', () => {
    expect(toolReport(detail).rows.some((row) => row.name === 'jamais-servi')).toBe(false);
  });

  it('calcule les taux de chaque outil et ceux de l’ensemble', () => {
    const report = toolReport(detail);
    const shell = report.rows[0];
    expect(shell?.successRate).toBeCloseTo(4756 / 4954, 10);
    expect(shell?.failureRate).toBeCloseTo(196 / 4954, 10);
    expect(report.successRate).toBeCloseTo(4970 / 5200, 10);
    expect(report.totals).toEqual({ calls: 5200, succeeded: 4970, failed: 228, unfinished: 2 });
  });

  it('distingue une durée médiane nulle d’une durée inconnue', () => {
    const rows = toolReport(detail).rows;
    expect(rows.find((row) => row.name === 'read')?.durationP50).toBe(0);
    expect(rows.find((row) => row.name === 'websearch')?.durationP50).toBeNull();
    expect(rows.find((row) => row.name === 'edit')?.durationP50).toBe(74.5);
  });

  it('ne rend que les totaux en mode résumé', () => {
    const report = toolReport({ mode: 'summary', totals: { calls: 10, succeeded: 9, failed: 1, unfinished: 0 } });
    expect(report.mode).toBe('summary');
    expect(report.rows).toEqual([]);
    expect(report.totals.calls).toBe(10);
    expect(report.successRate).toBe(0.9);
  });

  it('rend un rapport vide quand le serveur n’a rien relevé', () => {
    expect(toolReport({ mode: 'none' })).toEqual({
      mode: 'none',
      totals: { calls: 0, succeeded: 0, failed: 0, unfinished: 0 },
      rows: [],
      successRate: null,
      failureRate: null,
    });
  });

  it('ne réordonne pas la liste reçue', () => {
    const before = detail.mode === 'detail' ? detail.usage.map((usage) => usage.name) : [];
    toolReport(detail);
    expect(detail.mode === 'detail' ? detail.usage.map((usage) => usage.name) : []).toEqual(before);
  });
});
