/** Tests de `text-edit.ts` : positions, remplacements et insertion venue d'ailleurs. */
import { describe, expect, it } from 'vitest';
import {
  applyEdit,
  clampRange,
  fold,
  insertionEdit,
  isOnFirstLine,
  isOnLastLine,
  matchesTerms,
} from '@/features/composer/text-edit';

describe('clampRange', () => {
  it('laisse intacte une plage déjà dans le texte', () => {
    expect(clampRange('bonjour', { start: 2, end: 5 })).toEqual({ start: 2, end: 5 });
  });

  it('ramène une plage qui déborde dans les bornes du texte', () => {
    expect(clampRange('abc', { start: -4, end: 99 })).toEqual({ start: 0, end: 3 });
    expect(clampRange('abc', { start: 10, end: 12 })).toEqual({ start: 3, end: 3 });
  });

  it('ne rend jamais une fin placée avant le début', () => {
    expect(clampRange('abcdef', { start: 4, end: 1 })).toEqual({ start: 4, end: 4 });
  });
});

describe('applyEdit', () => {
  it('remplace la plage et place le curseur après le texte inséré', () => {
    expect(applyEdit('lis @sr puis', { range: { start: 4, end: 7 }, insert: '@src/prix.ts' })).toEqual({
      text: 'lis @src/prix.ts puis',
      caret: 16,
    });
  });

  it('insère sans rien retirer quand la plage est vide', () => {
    expect(applyEdit('ac', { range: { start: 1, end: 1 }, insert: 'b' })).toEqual({ text: 'abc', caret: 2 });
  });

  it('supprime la plage quand il n’y a rien à insérer', () => {
    expect(applyEdit('abcdef', { range: { start: 1, end: 4 }, insert: '' })).toEqual({ text: 'aef', caret: 1 });
  });

  it('tolère une plage périmée, plus longue que le texte', () => {
    expect(applyEdit('ab', { range: { start: 5, end: 9 }, insert: 'c' })).toEqual({ text: 'abc', caret: 3 });
  });
});

describe('insertionEdit', () => {
  it('insère tel quel dans un champ vide', () => {
    expect(insertionEdit('', { start: 0, end: 0 }, 'Écris des tests pour ')).toEqual({
      range: { start: 0, end: 0 },
      insert: 'Écris des tests pour ',
    });
  });

  it('détache d’une espace le texte qui se collerait au mot précédent', () => {
    expect(insertionEdit('regarde', { start: 7, end: 7 }, 'src/prix.ts').insert).toBe(' src/prix.ts');
  });

  it.each(['regarde ', 'regarde\n', '(', '« ', '"'])('n’ajoute pas d’espace après %j', (before) => {
    expect(insertionEdit(before, { start: before.length, end: before.length }, 'src').insert).toBe('src');
  });

  it('n’ajoute pas d’espace quand le texte inséré commence déjà par un blanc', () => {
    expect(insertionEdit('a', { start: 1, end: 1 }, '\nb').insert).toBe('\nb');
  });

  it('remplace la sélection en cours', () => {
    const edit = insertionEdit('avant milieu après', { start: 6, end: 12 }, 'centre');
    expect(edit).toEqual({ range: { start: 6, end: 12 }, insert: 'centre' });
    expect(applyEdit('avant milieu après', edit).text).toBe('avant centre après');
  });

  it('un texte vide ne déplace rien (simple demande de focus)', () => {
    expect(insertionEdit('abc', { start: 3, end: 3 }, '')).toEqual({ range: { start: 3, end: 3 }, insert: '' });
  });
});

describe('isOnFirstLine / isOnLastLine', () => {
  const text = 'un\ndeux\ntrois';

  it('reconnaît la première ligne, fin de ligne comprise', () => {
    expect(isOnFirstLine(text, 0)).toBe(true);
    expect(isOnFirstLine(text, 2)).toBe(true);
    expect(isOnFirstLine(text, 3)).toBe(false);
  });

  it('reconnaît la dernière ligne, début de ligne compris', () => {
    expect(isOnLastLine(text, text.length)).toBe(true);
    expect(isOnLastLine(text, 8)).toBe(true);
    expect(isOnLastLine(text, 7)).toBe(false);
  });

  it('un texte d’une seule ligne est à la fois la première et la dernière', () => {
    expect(isOnFirstLine('seule', 3)).toBe(true);
    expect(isOnLastLine('seule', 3)).toBe(true);
  });
});

describe('fold', () => {
  it('ignore la casse et les accents', () => {
    expect(fold('Élevée')).toBe('elevee');
    expect(fold('BÊTA çà')).toBe('beta ca');
  });
});

describe('matchesTerms', () => {
  it('exige chaque mot de la recherche, dans n’importe quel ordre', () => {
    expect(matchesTerms('Claude Sonnet 4.6 anthropic', 'anthropic sonnet')).toBe(true);
    expect(matchesTerms('Claude Sonnet 4.6 anthropic', 'sonnet openai')).toBe(false);
  });

  it('compare sans casse ni accents', () => {
    expect(matchesTerms('Modèle bêta', 'BETA modele')).toBe(true);
  });

  it('une recherche vide correspond à tout', () => {
    expect(matchesTerms('quoi que ce soit', '   ')).toBe(true);
  });
});
