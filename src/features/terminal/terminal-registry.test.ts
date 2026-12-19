import { describe, expect, it, vi } from 'vitest';
import { TerminalRegistry, type ManagedSession } from '@/features/terminal/terminal-registry';
import type { TabSnapshot } from '@/features/terminal/terminal-status';

class FakeSession implements ManagedSession {
  title: string;
  constructor(readonly id: string) {
    this.title = id;
  }
  snapshot = (): TabSnapshot => ({ id: this.id, title: this.title, phase: 'open', exitCode: null, error: null, attempt: 0, connected: true });
}

const A = 'C:\\projets\\fournil';
const A_OTHER_SPELLING = 'c:/projets/fournil/';
const B = 'C:\\projets\\moulin';

function registryWith(...ids: string[]): TerminalRegistry<FakeSession> {
  const registry = new TerminalRegistry<FakeSession>();
  for (const id of ids) registry.add(A, new FakeSession(id));
  return registry;
}

describe('registre des terminaux', () => {
  it('donne une vue vide et stable pour un dossier inconnu', () => {
    const registry = new TerminalRegistry<FakeSession>();
    expect(registry.view(A)).toEqual({ started: false, tabs: [], activeID: null });
    expect(registry.view(A)).toBe(registry.view(B));
  });

  it('active le dernier terminal ajouté et marque le dossier comme démarré', () => {
    const registry = registryWith('t1', 't2');
    const view = registry.view(A);
    expect(view.started).toBe(true);
    expect(view.activeID).toBe('t2');
    expect(view.tabs.map((tab) => tab.id)).toEqual(['t1', 't2']);
  });

  it('reconnaît un dossier quelle que soit son écriture', () => {
    const registry = registryWith('t1');
    expect(registry.view(A_OTHER_SPELLING).activeID).toBe('t1');
    expect(registry.sessions(A_OTHER_SPELLING)).toHaveLength(1);
  });

  it('garde les terminaux de chaque dossier séparés', () => {
    const registry = registryWith('t1');
    registry.add(B, new FakeSession('t2'));
    expect(registry.view(A).tabs.map((tab) => tab.id)).toEqual(['t1']);
    expect(registry.view(B).tabs.map((tab) => tab.id)).toEqual(['t2']);
    expect(registry.all().map((session) => session.id)).toEqual(['t1', 't2']);
    expect(registry.find('t2')?.id).toBe('t2');
  });

  it('renvoie la même vue tant que rien ne change', () => {
    const registry = registryWith('t1');
    expect(registry.view(A)).toBe(registry.view(A));
  });

  it('refait la vue quand un terminal signale un changement', () => {
    const registry = registryWith('t1');
    const before = registry.view(A);
    const session = registry.find('t1');
    if (!session) throw new Error('terminal absent');
    session.title = 'bash';
    registry.touch('t1');
    expect(registry.view(A)).not.toBe(before);
    expect(registry.view(A).tabs[0]?.title).toBe('bash');
  });

  it('active le voisin de droite quand on ferme l’onglet actif, sinon celui de gauche', () => {
    const registry = registryWith('t1', 't2', 't3');
    registry.activate(A, 't2');
    registry.remove('t2');
    expect(registry.view(A).activeID).toBe('t3');
    registry.remove('t3');
    expect(registry.view(A).activeID).toBe('t1');
    registry.remove('t1');
    expect(registry.view(A)).toEqual({ started: true, tabs: [], activeID: null });
  });

  it('ne change pas l’onglet actif quand on en ferme un autre', () => {
    const registry = registryWith('t1', 't2');
    expect(registry.remove('t1')?.id).toBe('t1');
    expect(registry.view(A).activeID).toBe('t2');
    expect(registry.remove('inconnu')).toBeUndefined();
  });

  it('ignore l’activation d’un terminal qui n’est pas dans ce dossier', () => {
    const registry = registryWith('t1');
    registry.add(B, new FakeSession('t2'));
    registry.activate(A, 't2');
    expect(registry.view(A).activeID).toBe('t1');
  });

  it('prévient ses abonnés à chaque changement, et plus après désabonnement', () => {
    const registry = new TerminalRegistry<FakeSession>();
    const listener = vi.fn();
    const unsubscribe = registry.subscribe(listener);
    registry.add(A, new FakeSession('t1'));
    registry.touch('t1');
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    registry.remove('t1');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('rend tous les terminaux en se vidant', () => {
    const registry = registryWith('t1');
    registry.add(B, new FakeSession('t2'));
    expect(registry.clear().map((session) => session.id)).toEqual(['t1', 't2']);
    expect(registry.all()).toEqual([]);
    expect(registry.view(A).started).toBe(false);
  });
});
