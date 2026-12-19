import { api } from '@/api/endpoints';
import type { SessionID } from '@/api/types';
import { useAppStore } from '@/state/app-store';

export async function exportConversation(id: SessionID): Promise<void> {
  const app = useAppStore.getState();
  try {
    const { info, messages } = await api.sessions.export(id);
    const title = info.title?.trim() || 'Conversation Lutin';
    const sections = messages.flatMap((message) => {
      if (message.type === 'user') return ['## Vous\n\n' + message.text];
      if (message.type !== 'assistant') return [];
      const text = message.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n\n').trim();
      return text ? ['## Agent\n\n' + text] : [];
    });
    const blob = new Blob(['# ' + title.replace(/[\r\n]+/g, ' ') + '\n\n' + sections.join('\n\n') + '\n'], {
      type: 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = (title.replace(/[^\p{L}\p{N}_. -]/gu, '_').slice(0, 100) || 'conversation') + '.md';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    app.reportError('Export de la conversation impossible', error);
  }
}
