/** Tests de `submission.ts` : message, commande nommée ou commande shell. */
import { describe, expect, it } from 'vitest';
import { inputMode, parseSubmission } from '@/features/composer/submission';

const COMMANDS = [{ name: 'review' }, { name: 'init' }, { name: 'rea:audit_residual_unknowns' }];

describe('parseSubmission', () => {
  it('un texte ordinaire est un message, sans ses blancs de bord', () => {
    expect(parseSubmission('  Explique ce module.\n', COMMANDS)).toEqual({ kind: 'prompt', text: 'Explique ce module.' });
  });

  it('garde les retours à la ligne à l’intérieur du message', () => {
    expect(parseSubmission('un\n\ndeux', COMMANDS)).toEqual({ kind: 'prompt', text: 'un\n\ndeux' });
  });

  it.each(['', '   ', '\n\t'])('un texte vide ou blanc (%j) ne s’envoie pas', (text) => {
    expect(parseSubmission(text, COMMANDS)).toEqual({ kind: 'empty' });
  });

  it('« / » suivi d’une commande connue lance cette commande avec le reste en argument', () => {
    expect(parseSubmission('/review  le module de prix ', COMMANDS)).toEqual({
      kind: 'command',
      name: 'review',
      text: 'le module de prix',
    });
  });

  it('une commande peut n’avoir aucun argument', () => {
    expect(parseSubmission('/init', COMMANDS)).toEqual({ kind: 'command', name: 'init', text: '' });
    expect(parseSubmission('/init   ', COMMANDS)).toEqual({ kind: 'command', name: 'init', text: '' });
  });

  it('les arguments peuvent tenir sur plusieurs lignes', () => {
    expect(parseSubmission('/review\nligne 1\nligne 2', COMMANDS)).toEqual({
      kind: 'command',
      name: 'review',
      text: 'ligne 1\nligne 2',
    });
  });

  it('reconnaît les noms de commande à ponctuation', () => {
    expect(parseSubmission('/rea:audit_residual_unknowns src', COMMANDS)).toEqual({
      kind: 'command',
      name: 'rea:audit_residual_unknowns',
      text: 'src',
    });
  });

  it.each(['/usr/bin/env', '/inconnue fais ça', '/', '/ review', '/reviews'])(
    '« / » sans commande connue (%j) reste un message',
    (text) => {
      expect(parseSubmission(text, COMMANDS)).toEqual({ kind: 'prompt', text: text.trim() });
    },
  );

  it('le nom de commande est sensible à la casse, comme côté serveur', () => {
    expect(parseSubmission('/Review', COMMANDS).kind).toBe('prompt');
  });

  it('une espace en tête désamorce la commande : le texte part comme message', () => {
    expect(parseSubmission(' /review', COMMANDS)).toEqual({ kind: 'prompt', text: '/review' });
  });

  it('« ! » lance une commande shell, sans le point d’exclamation', () => {
    expect(parseSubmission('!git status ', COMMANDS)).toEqual({ kind: 'shell', command: 'git status' });
    expect(parseSubmission('!  npm test', COMMANDS)).toEqual({ kind: 'shell', command: 'npm test' });
  });

  it('« ! » seul ne lance rien', () => {
    expect(parseSubmission('!', COMMANDS)).toEqual({ kind: 'empty' });
    expect(parseSubmission('!   ', COMMANDS)).toEqual({ kind: 'empty' });
  });

  it('une espace en tête désamorce aussi le shell', () => {
    expect(parseSubmission(' !important', COMMANDS)).toEqual({ kind: 'prompt', text: '!important' });
  });

  it('sans catalogue, aucune commande n’est reconnue', () => {
    expect(parseSubmission('/review', [])).toEqual({ kind: 'prompt', text: '/review' });
  });
});

describe('inputMode', () => {
  it('message par défaut', () => {
    expect(inputMode('', COMMANDS)).toEqual({ kind: 'prompt' });
    expect(inputMode('bonjour', COMMANDS)).toEqual({ kind: 'prompt' });
  });

  it('shell dès le « ! » initial, avant même la commande', () => {
    expect(inputMode('!', COMMANDS)).toEqual({ kind: 'shell' });
    expect(inputMode('!ls', COMMANDS)).toEqual({ kind: 'shell' });
  });

  it('commande une fois le nom complet tapé', () => {
    expect(inputMode('/rev', COMMANDS)).toEqual({ kind: 'prompt' });
    expect(inputMode('/review', COMMANDS)).toEqual({ kind: 'command', name: 'review' });
    expect(inputMode('/review src', COMMANDS)).toEqual({ kind: 'command', name: 'review' });
  });
});
