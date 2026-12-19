import type { ImportedConversation } from '@/platform/backend';

export type ExportableConversation = ImportedConversation & { key: string; importedAt: number };

export function archiveJson(conversations: readonly ExportableConversation[], exportedAt = new Date().toISOString()): string {
  return JSON.stringify({
    schema: 'lutin.conversation-archive/v1',
    exportedAt,
    conversations: conversations.map(({ id, provider, title, createdAt, messages }) => ({
      id, provider, title, createdAt,
      messages: messages.map(({ role, text, createdAt: messageDate }) => ({ role, text, createdAt: messageDate })),
    })),
  }, null, 2);
}

export function conversationMarkdown(conversation: ImportedConversation): string {
  const messages = conversation.messages.map((message) => {
    const role = message.role === 'user' ? 'Vous' : conversation.provider;
    const date = message.createdAt === null ? '' : ` · ${new Date(message.createdAt * 1000).toISOString()}`;
    return `## ${role}${date}\n\n${message.text}`;
  });
  return [
    `# ${conversation.title.replace(/[\r\n]+/g, ' ')}`,
    `Source : ${conversation.provider}`,
    `Messages : ${conversation.messages.length}`,
    '',
    ...messages.flatMap((message) => [message, '']),
  ].join('\n');
}

export function exportFilename(title: string, extension: 'json' | 'md'): string {
  const safe = title.replace(/[^\p{L}\p{N}_. -]/gu, '_').replace(/[. ]+$/g, '').slice(0, 100);
  return `${safe || 'conversation'}.${extension}`;
}

export function downloadExport(filename: string, contents: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
