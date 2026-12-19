import { Terminal } from 'lucide-react';
import { memo, useMemo } from 'react';
import type { ShellMessage } from '@/api/types';
import { Elapsed } from '@/features/chat/elapsed';
import { TerminalBlock } from '@/features/chat/terminal-block';
import { cleanTerminalText } from '@/features/chat/tool-output';
import { Scanner } from '@/features/lutin/scanner';
import { formatBytes, formatDateTime, formatDuration, formatTime } from '@/lib/format';

interface ShellStatus {
  text: string;
  tone: 'info' | 'ok' | 'warn' | 'err';
}

function shellStatus(message: ShellMessage): ShellStatus {
  switch (message.status) {
    case 'running':
      return { text: 'en cours', tone: 'info' };
    case 'timeout':
      return { text: 'délai dépassé', tone: 'warn' };
    case 'killed':
      return { text: 'arrêtée', tone: 'warn' };
    case 'exited': {
      if (message.exit === undefined) return { text: 'terminée', tone: 'ok' };
      // Le code peut arriver en nombre ou en texte (nom de signal) selon le système.
      const succeeded = message.exit === 0 || message.exit === '0';
      return { text: `code ${String(message.exit)}`, tone: succeeded ? 'ok' : 'err' };
    }
  }
}

interface ShellMessageViewProps {
  message: ShellMessage;
}

/**
 * Commande lancée par l'utilisateur dans la conversation (préfixe « ! ») : la commande, ce
 * qu'elle a répondu, et comment elle s'est terminée, comme dans un terminal.
 */
export const ShellMessageView = memo(function ShellMessageView({ message }: ShellMessageViewProps) {
  const output = useMemo(() => cleanTerminalText(message.output?.output ?? ''), [message.output?.output]);
  const status = shellStatus(message);
  const running = message.status === 'running';
  const { created, completed } = message.time;
  const duration = typeof completed === 'number' && completed >= created ? completed - created : null;
  const size = message.output?.size;

  return (
    <section className="thread-shell" data-anchor={message.id} aria-label="Commande de terminal">
      <header className="thread-shell-head">
        <Terminal aria-hidden="true" />
        <span className="label">Terminal</span>
        <span className="thread-shell-status" data-tone={status.tone}>
          {status.text}
        </span>
        <span className="thread-shell-meta">
          {running ? (
            <>
              <Elapsed since={created} className="thread-row-time" />
              <Scanner size="sm" tone="info" />
            </>
          ) : duration !== null ? (
            <span className="thread-row-time num">{formatDuration(duration)}</span>
          ) : null}
          <time className="thread-row-time num" dateTime={new Date(created).toISOString()} title={formatDateTime(created)}>
            {formatTime(created)}
          </time>
        </span>
      </header>
      <TerminalBlock command={message.command} output={output} running={running} />
      {message.output?.truncated ? (
        <p className="thread-quiet thread-shell-note">
          Sortie tronquée{typeof size === 'number' && size > 0 ? ` : ${formatBytes(size)} au total` : ''}
        </p>
      ) : null}
    </section>
  );
});
