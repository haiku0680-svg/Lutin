import { describe, expect, it } from 'vitest';
import type { AssistantMessage, IdleMessage, SessionInfo, SessionMessage, UserMessage } from '@/api/types';
import { concernsOpenConversation, finalAnswer } from '@/features/voice/turn-answer';

const user = (id: string): UserMessage => ({ id, type: 'user', time: { created: 1 }, text: 'question' });

const assistant = (id: string, ...texts: string[]): AssistantMessage =>
  ({
    id,
    type: 'assistant',
    time: { created: 2 },
    agent: 'build',
    model: { providerID: 'p', id: 'm' },
    content: texts.map((text) => (text.startsWith('tool:') ? toolPart(text) : { type: 'text', text })),
  }) as AssistantMessage;

function toolPart(name: string): AssistantMessage['content'][number] {
  return {
    type: 'tool',
    id: name,
    name,
    state: { status: 'completed' },
    time: { created: 2 },
  } as unknown as AssistantMessage['content'][number];
}

const idle = (id: string): IdleMessage => ({ id, type: 'idle', time: { created: 3 }, outcome: 'succeeded' }) as IdleMessage;

describe('réponse finale d’un tour', () => {
  it('prend le texte de la dernière étape qui a écrit, repérée par la fin du tour', () => {
    const messages: SessionMessage[] = [
      user('u1'),
      assistant('a1', 'Je regarde le fichier.', 'tool:read'),
      assistant('a2', 'Voici la réponse.', 'Avec une suite.'),
      idle('end1'),
    ];
    expect(finalAnswer(messages)).toEqual({ key: 'end1', text: 'Voici la réponse.\n\nAvec une suite.', ended: true });
  });

  it('remonte à une étape antérieure quand la dernière n’a fait qu’appeler des outils', () => {
    const messages: SessionMessage[] = [user('u1'), assistant('a1', 'Conclusion.'), assistant('a2', 'tool:read')];
    expect(finalAnswer(messages)).toEqual({ key: 'a1', text: 'Conclusion.', ended: false });
  });

  it('ne remonte pas au-delà du message de l’utilisateur', () => {
    expect(finalAnswer([assistant('a0', 'Ancienne réponse.'), user('u1'), assistant('a1', 'tool:x')])).toBeNull();
  });

  it('ne lit pas la réponse d’un tour précédent quand le dernier n’a rien écrit', () => {
    expect(finalAnswer([assistant('a0', 'Ancienne.'), idle('e0'), idle('e1')])).toBeNull();
  });

  it('ignore les textes vides et renvoie null sans message', () => {
    expect(finalAnswer([user('u'), assistant('a', '   ')])).toBeNull();
    expect(finalAnswer([])).toBeNull();
  });
});

describe('conversations concernées par la lecture automatique', () => {
  const session = (id: string, parentID?: string): SessionInfo => ({ id, parentID }) as SessionInfo;
  const sessions = {
    root: session('root'),
    child: session('child', 'root'),
    grandchild: session('grandchild', 'child'),
    other: session('other'),
    loopA: session('loopA', 'loopB'),
    loopB: session('loopB', 'loopA'),
  };

  it('concerne toujours la conversation ouverte', () => {
    expect(concernsOpenConversation('root', 'root', sessions, false)).toBe(true);
  });

  it('ne concerne rien sans conversation ouverte', () => {
    expect(concernsOpenConversation('root', null, sessions, true)).toBe(false);
  });

  it('n’inclut les sous-conversations que sur demande, à toute profondeur', () => {
    expect(concernsOpenConversation('child', 'root', sessions, false)).toBe(false);
    expect(concernsOpenConversation('child', 'root', sessions, true)).toBe(true);
    expect(concernsOpenConversation('grandchild', 'root', sessions, true)).toBe(true);
  });

  it('exclut les autres conversations et survit à un cycle de parenté', () => {
    expect(concernsOpenConversation('other', 'root', sessions, true)).toBe(false);
    expect(concernsOpenConversation('loopA', 'root', sessions, true)).toBe(false);
    expect(concernsOpenConversation('inconnue', 'root', sessions, true)).toBe(false);
  });
});
