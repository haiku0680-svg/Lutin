/** Tours d'une conversation, déduits des messages chargés. */
import { describe, expect, it } from 'vitest';
import type { AssistantMessage, IdleMessage, SessionMessage, UserMessage } from '@/api/types';
import { listTurns } from '@/features/diff/turns';

let clock = 1_000;

function user(id: string, text: string): UserMessage {
  clock += 1_000;
  return { id, type: 'user', time: { created: clock }, text };
}

function assistant(id: string, files?: string[]): AssistantMessage {
  clock += 1_000;
  return {
    id,
    type: 'assistant',
    time: { created: clock },
    agent: 'build',
    model: { id: 'modele', providerID: 'fournisseur' },
    content: [],
    snapshot: files === undefined ? undefined : { files },
  };
}

function idle(id: string): IdleMessage {
  clock += 1_000;
  return { id, type: 'idle', time: { created: clock }, outcome: 'succeeded' };
}

describe('listTurns', () => {
  it('ne rend rien pour une conversation vide', () => {
    expect(listTurns([])).toEqual([]);
  });

  it('ouvre un tour à chaque message de l’utilisateur, dans l’ordre', () => {
    const messages: SessionMessage[] = [
      user('msg_1', 'Ajoute la TVA'),
      assistant('msg_2'),
      idle('msg_3'),
      user('msg_4', 'Explique la remise'),
      assistant('msg_5'),
      idle('msg_6'),
    ];
    expect(listTurns(messages).map((turn) => [turn.id, turn.title])).toEqual([
      ['msg_1', 'Ajoute la TVA'],
      ['msg_4', 'Explique la remise'],
    ]);
  });

  it('retient la date du message qui ouvre le tour', () => {
    const first = user('msg_1', 'Bonjour');
    expect(listTurns([first])[0]?.created).toBe(first.time.created);
  });

  it('compte une seule fois chaque fichier touché pendant le tour', () => {
    const messages: SessionMessage[] = [
      user('msg_1', 'Ajoute la TVA'),
      assistant('msg_2', ['src/tva.ts']),
      assistant('msg_3', ['src/tva.ts', 'tests/tva.test.ts']),
      assistant('msg_4'),
      idle('msg_5'),
      user('msg_6', 'Merci'),
      assistant('msg_7', []),
    ];
    expect(listTurns(messages).map((turn) => turn.files)).toEqual([2, 0]);
  });

  it('ne mélange pas les fichiers de deux tours', () => {
    const messages: SessionMessage[] = [
      user('msg_1', 'Un'),
      assistant('msg_2', ['a.ts', 'b.ts']),
      user('msg_3', 'Deux'),
      assistant('msg_4', ['a.ts']),
    ];
    expect(listTurns(messages).map((turn) => turn.files)).toEqual([2, 1]);
  });

  it('ignore les messages pas encore confirmés par le serveur', () => {
    const messages: SessionMessage[] = [user('msg_1', 'Un'), assistant('msg_2', ['a.ts']), user('local:1', 'En cours d’envoi')];
    expect(listTurns(messages).map((turn) => turn.id)).toEqual(['msg_1']);
  });

  it('ignore le travail de l’agent qui précède le premier message chargé', () => {
    const messages: SessionMessage[] = [assistant('msg_0', ['a.ts']), user('msg_1', 'Un')];
    expect(listTurns(messages)).toMatchObject([{ id: 'msg_1', files: 0 }]);
  });

  it('prend pour titre la première ligne non vide, espaces resserrés', () => {
    const turns = listTurns([user('msg_1', '\n\n  Ajoute   la TVA\tà 5,5 %  \nsur les baguettes')]);
    expect(turns[0]?.title).toBe('Ajoute la TVA à 5,5 %');
  });

  it('abrège un titre trop long', () => {
    const title = listTurns([user('msg_1', 'mot '.repeat(60))])[0]?.title ?? '';
    expect(title.length).toBeLessThanOrEqual(72);
    expect(title.endsWith('…')).toBe(true);
    expect(title.endsWith(' …')).toBe(false);
  });

  it('laisse un titre vide à un message sans texte', () => {
    expect(listTurns([user('msg_1', '   ')])[0]?.title).toBe('');
  });
});
