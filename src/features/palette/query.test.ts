import { describe, expect, it } from 'vitest';
import { parseQuery, serverSearchWord, withMode } from '@/features/palette/query';

describe('parseQuery', () => {
  it('cherche partout sans préfixe', () => {
    expect(parseQuery('  tva ')).toEqual({ mode: 'all', text: 'tva' });
  });

  it('reconnaît chaque préfixe et le retire du texte cherché', () => {
    expect(parseQuery('>thème')).toEqual({ mode: 'actions', text: 'thème' });
    expect(parseQuery('# tva')).toEqual({ mode: 'sessions', text: 'tva' });
    expect(parseQuery('@src/prix')).toEqual({ mode: 'files', text: 'src/prix' });
    expect(parseQuery(':')).toEqual({ mode: 'themes', text: '' });
  });

  it('ne lit le préfixe qu’en tête de saisie', () => {
    expect(parseQuery('tva >')).toEqual({ mode: 'all', text: 'tva >' });
  });
});

describe('withMode', () => {
  it('change de préfixe en gardant le texte', () => {
    expect(withMode('>thème', 'files')).toBe('@thème');
    expect(withMode('tva', 'sessions')).toBe('#tva');
  });

  it('retire le préfixe pour revenir à la recherche globale', () => {
    expect(withMode('@prix', 'all')).toBe('prix');
  });
});

describe('serverSearchWord', () => {
  it('garde le mot le plus long de la saisie', () => {
    expect(serverSearchWord('tva viennoiseries pain')).toBe('viennoiseries');
  });

  it('ne demande rien au serveur pour une saisie trop courte', () => {
    expect(serverSearchWord('a')).toBeNull();
    expect(serverSearchWord('')).toBeNull();
  });
});
