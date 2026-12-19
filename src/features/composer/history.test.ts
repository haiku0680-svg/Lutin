/** Tests de `history.ts` : rappel des messages envoyés avec les flèches. */
import { describe, expect, it } from 'vitest';
import type { InboxUserItem, SessionMessage } from '@/api/types';
import { recallDirection, recallNewer, recallOlder, sentHistory } from '@/features/composer/history';

const user = (id: string, text: string): SessionMessage => ({ id, type: 'user', time: { created: 1 }, text });

const shell = (id: string, command: string): SessionMessage => ({
  id,
  type: 'shell',
  time: { created: 1 },
  shellID: `sh_${id}`,
  command,
  status: 'exited',
});

const assistant = (id: string): SessionMessage => ({
  id,
  type: 'assistant',
  time: { created: 1 },
  agent: 'build',
  model: { id: 'm', providerID: 'p' },
  content: [{ type: 'text', text: 'réponse' }],
});

const queued = (id: string, text: string): InboxUserItem => ({
  id,
  sessionID: 'ses_1',
  time: { created: 2 },
  type: 'user',
  payload: { text },
  delivery: 'queue',
});

describe('sentHistory', () => {
  it('ne garde que ce que l’utilisateur a envoyé, du plus ancien au plus récent', () => {
    const messages = [user('1', 'premier'), assistant('2'), user('3', 'deuxième'), assistant('4')];
    expect(sentHistory(messages, [])).toEqual(['premier', 'deuxième']);
  });

  it('restitue les commandes shell avec leur « ! »', () => {
    expect(sentHistory([user('1', 'avant'), shell('2', 'git status')], [])).toEqual(['avant', '!git status']);
  });

  it('ajoute les messages encore en file, après les messages remis', () => {
    expect(sentHistory([user('1', 'remis')], [queued('q1', 'en file')])).toEqual(['remis', 'en file']);
  });

  it('ne compte qu’une fois deux envois identiques à la suite', () => {
    const messages = [user('1', 'encore'), assistant('2'), user('3', 'encore'), user('4', 'autre'), user('5', 'encore')];
    expect(sentHistory(messages, [queued('q', 'encore')])).toEqual(['encore', 'autre', 'encore']);
  });

  it('ignore les messages vides', () => {
    expect(sentHistory([user('1', '   '), user('2', '')], [])).toEqual([]);
  });
});

describe('recallOlder / recallNewer', () => {
  const history = ['un', 'deux', 'trois'];

  it('part du message le plus récent', () => {
    expect(recallOlder(history, null)).toEqual({ index: 2, text: 'trois' });
  });

  it('remonte d’un cran à chaque appel, puis reste sur le plus ancien', () => {
    const first = recallOlder(history, null);
    const second = recallOlder(history, first);
    const third = recallOlder(history, second);
    expect(second).toEqual({ index: 1, text: 'deux' });
    expect(third).toEqual({ index: 0, text: 'un' });
    expect(recallOlder(history, third)).toBe(third);
  });

  it('ne rappelle rien quand l’historique est vide', () => {
    expect(recallOlder([], null)).toBeNull();
  });

  it('redescend d’un cran, puis rend la main (champ vide) après le plus récent', () => {
    expect(recallNewer(history, { index: 0, text: 'un' })).toEqual({ index: 1, text: 'deux' });
    expect(recallNewer(history, { index: 2, text: 'trois' })).toBeNull();
  });

  it('se repère au texte quand l’historique a grandi par le début', () => {
    const grown = ['zéro', ...history];
    expect(recallOlder(grown, { index: 1, text: 'deux' })).toEqual({ index: 1, text: 'un' });
    expect(recallNewer(grown, { index: 1, text: 'deux' })).toEqual({ index: 3, text: 'trois' });
  });

  it('repart de la fin quand l’entrée rappelée n’existe plus', () => {
    expect(recallOlder(history, { index: 1, text: 'disparu' })).toEqual({ index: 2, text: 'trois' });
    expect(recallNewer(history, { index: 1, text: 'disparu' })).toBeNull();
  });
});

describe('recallDirection', () => {
  const caret = (position: number) => ({ start: position, end: position });

  it('flèche haut sur un champ vide : remonte', () => {
    expect(recallDirection('ArrowUp', '', caret(0), null)).toBe('older');
  });

  it('flèche bas sur un champ vide : rien à faire', () => {
    expect(recallDirection('ArrowDown', '', caret(0), null)).toBeNull();
  });

  it('un texte tapé à la main garde ses flèches', () => {
    expect(recallDirection('ArrowUp', 'en cours', caret(0), null)).toBeNull();
    expect(recallDirection('ArrowDown', 'en cours', caret(8), null)).toBeNull();
  });

  it('un texte rappelé et intact continue le parcours dans les deux sens', () => {
    const recall = { index: 1, text: 'deux' };
    expect(recallDirection('ArrowUp', 'deux', caret(4), recall)).toBe('older');
    expect(recallDirection('ArrowDown', 'deux', caret(4), recall)).toBe('newer');
  });

  it('un texte rappelé puis retouché redevient un texte ordinaire', () => {
    const recall = { index: 1, text: 'deux' };
    expect(recallDirection('ArrowUp', 'deux !', caret(6), recall)).toBeNull();
    expect(recallDirection('ArrowDown', 'deux !', caret(6), recall)).toBeNull();
  });

  it('dans un rappel de plusieurs lignes, les flèches parcourent d’abord les lignes', () => {
    const text = 'ligne 1\nligne 2';
    const recall = { index: 0, text };
    expect(recallDirection('ArrowUp', text, caret(text.length), recall)).toBeNull();
    expect(recallDirection('ArrowUp', text, caret(3), recall)).toBe('older');
    expect(recallDirection('ArrowDown', text, caret(3), recall)).toBeNull();
    expect(recallDirection('ArrowDown', text, caret(text.length), recall)).toBe('newer');
  });

  it('ne touche pas à une sélection en cours', () => {
    expect(recallDirection('ArrowUp', 'deux', { start: 0, end: 4 }, { index: 1, text: 'deux' })).toBeNull();
  });
});
