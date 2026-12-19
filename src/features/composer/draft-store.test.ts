/** Tests de `draft-store.ts` : un brouillon par conversation, gardé en mémoire. */
import { beforeEach, describe, expect, it } from 'vitest';
import { draftKey, EMPTY_DRAFT, useDraftStore } from '@/features/composer/draft-store';
import type { Attachment } from '@/features/composer/mentions';

const store = () => useDraftStore.getState();

const attachment: Attachment = {
  kind: 'file',
  uri: 'file:///C:/p/a.ts',
  path: 'a.ts',
  mention: { start: 0, end: 5, text: '@a.ts' },
};

beforeEach(() => {
  useDraftStore.setState({ drafts: {}, sending: {}, handledInsert: 0 });
});

describe('draftKey', () => {
  it('une conversation ouverte a sa propre clé', () => {
    expect(draftKey('ses_1', 'C:/p')).toBe('session:ses_1');
    expect(draftKey('ses_1', null)).toBe('session:ses_1');
  });

  it('la nouvelle conversation dépend du dossier, quelle que soit son écriture', () => {
    expect(draftKey(null, 'C:\\Users\\Me\\Projet\\')).toBe(draftKey(null, 'c:/users/me/projet'));
    expect(draftKey(null, 'C:/a')).not.toBe(draftKey(null, 'C:/b'));
  });

  it('sans dossier, une clé existe quand même', () => {
    expect(draftKey(null, null)).toBe('new:');
  });
});

describe('useDraftStore', () => {
  it('garde un texte par clé', () => {
    store().setText('session:a', 'bonjour');
    store().setText('session:b', 'salut');
    expect(store().drafts['session:a']?.text).toBe('bonjour');
    expect(store().drafts['session:b']?.text).toBe('salut');
  });

  it('garde les pièces jointes avec le texte', () => {
    store().setText('session:a', '@a.ts');
    store().setAttachments('session:a', [attachment]);
    expect(store().drafts['session:a']).toEqual({ text: '@a.ts', attachments: [attachment], files: [] });
  });

  it('un brouillon qui n’a que des fichiers joints est gardé, puis oublié quand on les retire', () => {
    const image = { uri: 'data:image/png;base64,AAAA', name: 'a.png', path: null, size: 3, kind: 'image' as const, preview: null };
    store().setFiles('session:a', [image]);
    expect(store().drafts['session:a']).toEqual({ text: '', attachments: [], files: [image] });
    store().setFiles('session:a', []);
    expect(store().drafts['session:a']).toBeUndefined();
  });

  it('un brouillon redevenu vide ne laisse pas de trace', () => {
    store().setText('session:a', 'x');
    store().setText('session:a', '');
    expect('session:a' in store().drafts).toBe(false);
  });

  it('ne notifie pas les abonnés quand le texte ne change pas', () => {
    store().setText('session:a', 'x');
    const before = store().drafts;
    store().setText('session:a', 'x');
    store().setText('session:vide', '');
    expect(store().drafts).toBe(before);
  });

  it('clear efface le brouillon, texte et pièces jointes', () => {
    store().setText('session:a', '@a.ts');
    store().setAttachments('session:a', [attachment]);
    store().clear('session:a');
    expect(store().drafts['session:a'] ?? EMPTY_DRAFT).toBe(EMPTY_DRAFT);
  });

  it('move rattache le brouillon et son envoi en cours à la nouvelle clé', () => {
    store().setText('new:c:/p', 'premier message');
    store().setSending('new:c:/p', true);
    store().move('new:c:/p', 'session:ses_9');
    expect(store().drafts).toEqual({ 'session:ses_9': { text: 'premier message', attachments: [], files: [] } });
    expect(store().sending).toEqual({ 'session:ses_9': true });
  });

  it('move sans brouillon de départ ne crée rien et n’efface pas la destination', () => {
    store().setText('session:b', 'déjà là');
    store().move('new:', 'session:b');
    expect(store().drafts).toEqual({ 'session:b': { text: 'déjà là', attachments: [], files: [] } });
    expect(store().sending).toEqual({});
  });

  it('move vers la même clé ne change rien', () => {
    store().setText('session:a', 'x');
    const before = store().drafts;
    store().move('session:a', 'session:a');
    expect(store().drafts).toBe(before);
  });

  it('setSending marque puis libère une clé', () => {
    store().setSending('session:a', true);
    expect(store().sending['session:a']).toBe(true);
    store().setSending('session:a', false);
    expect(store().sending).toEqual({});
  });

  it('markInsertHandled retient la dernière insertion traitée et ne revient jamais en arrière', () => {
    store().markInsertHandled(3);
    expect(store().handledInsert).toBe(3);
    store().markInsertHandled(2);
    expect(store().handledInsert).toBe(3);
    store().markInsertHandled(4);
    expect(store().handledInsert).toBe(4);
  });
});
