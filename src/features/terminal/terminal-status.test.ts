import { describe, expect, it } from 'vitest';
import { exitText, isOpening, phaseText, phaseTone, reconnectText } from '@/features/terminal/terminal-status';

describe('état d’un terminal en mots', () => {
  it('donne le code de sortie quand il est connu', () => {
    expect(exitText(0)).toBe('Processus terminé (code 0)');
    expect(exitText(127)).toBe('Processus terminé (code 127)');
    expect(exitText(null)).toBe('Processus terminé');
  });

  it('teinte l’onglet selon la phase', () => {
    expect(phaseTone('open')).toBe('ok');
    expect(phaseTone('reconnecting')).toBe('warn');
    expect(phaseTone('creating')).toBe('warn');
    expect(phaseTone('exited')).toBe('mute');
    expect(phaseTone('failed')).toBe('err');
    expect(phaseTone('lost')).toBe('err');
  });

  it('décrit chaque phase en français', () => {
    expect(phaseText({ phase: 'connecting', exitCode: null, connected: false })).toBe('Ouverture…');
    expect(phaseText({ phase: 'reconnecting', exitCode: null, connected: false })).toBe('Ouverture…');
    expect(phaseText({ phase: 'reconnecting', exitCode: null, connected: true })).toBe('Reconnexion…');
    expect(phaseText({ phase: 'open', exitCode: null, connected: true })).toBe('En cours');
    expect(phaseText({ phase: 'exited', exitCode: 1, connected: true })).toBe('Processus terminé (code 1)');
    expect(phaseText({ phase: 'lost', exitCode: null, connected: true })).toBe('Terminal introuvable');
  });

  it('ne numérote les reconnexions qu’à partir du deuxième essai', () => {
    expect(reconnectText(1)).toBe('Connexion perdue, reconnexion…');
    expect(reconnectText(3)).toBe('Connexion perdue, nouvelle tentative (essai 3)…');
  });

  it('considère le terminal en ouverture tant qu’il n’est pas connecté une première fois', () => {
    expect(isOpening({ phase: 'creating', connected: false })).toBe(true);
    expect(isOpening({ phase: 'connecting', connected: false })).toBe(true);
    expect(isOpening({ phase: 'reconnecting', connected: false })).toBe(true);
    expect(isOpening({ phase: 'reconnecting', connected: true })).toBe(false);
    expect(isOpening({ phase: 'open', connected: true })).toBe(false);
    expect(isOpening({ phase: 'exited', connected: false })).toBe(false);
  });
});
