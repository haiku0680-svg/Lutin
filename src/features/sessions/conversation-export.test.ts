import { describe, expect, it } from 'vitest';
import { archiveJson, conversationMarkdown, exportFilename } from '@/features/sessions/conversation-export';
import type { ImportedConversation } from '@/platform/backend';

const conversation: ImportedConversation = {
  id: 'id-1', provider: 'Claude', title: 'Sujet', createdAt: 1,
  messages: [
    { role: 'user', text: 'Question complète', createdAt: 1 },
    { role: 'assistant', text: 'Réponse complète', createdAt: 2 },
  ],
};

describe('export de conversations importées', () => {
  it('exporte le texte complet et ses métadonnées dans un JSON réimportable', () => {
    const json = JSON.parse(archiveJson([{ ...conversation, key: 'Claude:id-1', importedAt: 50 }], '2026-01-01T00:00:00.000Z')) as {
      schema: string;
      conversations: ImportedConversation[];
    };
    expect(json.schema).toBe('lutin.conversation-archive/v1');
    expect(json.conversations[0]).toEqual(conversation);
  });

  it('garde le rôle et le texte de chaque message dans le Markdown', () => {
    const markdown = conversationMarkdown(conversation);
    expect(markdown).toContain('# Sujet');
    expect(markdown).toContain('## Vous');
    expect(markdown).toContain('Question complète');
    expect(markdown).toContain('## Claude');
    expect(markdown).toContain('Réponse complète');
  });

  it('produit des noms de fichiers utilisables', () => {
    expect(exportFilename('Mon sujet: / test.', 'json')).toBe('Mon sujet_ _ test.json');
  });
});
