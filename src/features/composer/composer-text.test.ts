/** Tests de `composer-text.ts` : l'invite du champ selon le contexte. */
import { describe, expect, it } from 'vitest';
import { FIELD_LABELS, MODE_LABELS, placeholderText, SEND_LABELS, type PlaceholderContext } from '@/features/composer/composer-text';

const context = (change: Partial<PlaceholderContext> = {}): PlaceholderContext => ({
  open: true,
  started: true,
  busy: false,
  awaiting: false,
  delivery: 'steer',
  ...change,
});

describe('placeholderText', () => {
  it('sans conversation ouverte, invite à décrire une demande', () => {
    expect(placeholderText(context({ open: false }))).toBe('Décrivez ce que vous voulez faire…');
    // Les autres drapeaux n'ont pas de sens sans conversation : ils sont ignorés.
    expect(placeholderText(context({ open: false, busy: true, awaiting: true }))).toBe('Décrivez ce que vous voulez faire…');
  });

  it('distingue une conversation vide d’une conversation entamée', () => {
    expect(placeholderText(context({ started: false }))).toBe('Écrivez votre message…');
    expect(placeholderText(context())).toBe('Répondez à l’agent…');
  });

  it('pendant que l’agent travaille, dit quand le message sera lu', () => {
    expect(placeholderText(context({ busy: true }))).toBe('Guidez l’agent : il vous lira à sa prochaine étape…');
    expect(placeholderText(context({ busy: true, delivery: 'queue' }))).toBe('Écrivez la suite : l’agent la lira à la fin du tour…');
  });

  it('une demande en attente passe avant tout le reste', () => {
    expect(placeholderText(context({ awaiting: true }))).toBe('L’agent attend votre réponse ci-dessus…');
    expect(placeholderText(context({ awaiting: true, busy: true, delivery: 'queue' }))).toBe('L’agent attend votre réponse ci-dessus…');
  });
});

describe('libellés par mode', () => {
  it('chaque mode a son nom de champ et son verbe d’envoi', () => {
    expect(SEND_LABELS).toEqual({ prompt: 'Envoyer', command: 'Lancer', shell: 'Exécuter' });
    expect(Object.keys(FIELD_LABELS).sort()).toEqual(['command', 'prompt', 'shell']);
  });

  it('seuls les modes particuliers sont étiquetés sur le cadre', () => {
    expect(MODE_LABELS.prompt).toBeNull();
    expect(MODE_LABELS.shell).toBe('Shell');
    expect(MODE_LABELS.command).toBe('Commande');
  });
});
