import { describe, expect, it } from 'vitest';
import type { ImportedConversation } from '@/platform/backend';
import { continuationContext } from '@/features/sessions/conversation-continuation';

const conversation: ImportedConversation = {
  id: 'c1', provider: 'Claude', title: 'Projet', createdAt: null,
  messages: [
    { role: 'user', text: 'Question initiale', createdAt: null },
    { role: 'assistant', text: 'Réponse', createdAt: null },
  ],
};

describe('transfert d’une conversation importée', () => {
  it('conserve l’ordre, les rôles et le nombre de messages', () => {
    const result = continuationContext(conversation);
    expect(result.prompt.indexOf('Utilisateur: Question initiale')).toBeLessThan(result.prompt.indexOf('Claude: Réponse'));
    expect(result).toMatchObject({ includedMessages: 2, omittedMessages: 0, truncated: false });
  });

  it('borne les gros historiques en gardant les échanges les plus récents', () => {
    const large = { ...conversation, messages: [
      { role: 'user' as const, text: 'ancien '.repeat(10_000), createdAt: null },
      { role: 'assistant' as const, text: 'récent', createdAt: null },
    ] };
    const result = continuationContext(large);
    expect(result.truncated).toBe(true);
    expect(result.omittedMessages).toBe(0);
    expect(result.prompt).toContain('début du message tronqué');
    expect(result.prompt.indexOf('ancien')).toBeLessThan(result.prompt.indexOf('récent'));
    expect(result.prompt.length).toBeLessThan(50_000);
  });
});
