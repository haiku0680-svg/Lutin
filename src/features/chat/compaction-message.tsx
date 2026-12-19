import { ChevronRight, FoldVertical } from 'lucide-react';
import { memo, useId, useState } from 'react';
import type { CompactionMessage } from '@/api/types';
import { textField } from '@/features/chat/tool-fields';
import { Scanner } from '@/features/lutin/scanner';
import { Markdown } from '@/ui/markdown';

const TITLES: Record<CompactionMessage['status'], string> = {
  running: 'Compactage du contexte…',
  completed: 'Contexte compacté',
  failed: 'Compactage échoué',
};

interface CompactionMessageViewProps {
  message: CompactionMessage;
}

/**
 * Séparateur « Contexte compacté » : à partir d'ici, l'agent ne se souvient de ce qui
 * précède que par un résumé. Le résumé se déplie pour qui veut vérifier ce qu'il a retenu.
 */
export const CompactionMessageView = memo(function CompactionMessageView({ message }: CompactionMessageViewProps) {
  const [open, setOpen] = useState(false);
  const bodyID = useId();
  const summary = typeof message.summary === 'string' ? message.summary.trim() : '';
  const running = message.status === 'running';
  const reason = message.reason === 'manual' ? 'à votre demande' : 'automatique';
  const failure = message.status === 'failed' ? (textField(message.error, 'message')?.trim() ?? '') : '';

  const label = (
    <>
      <FoldVertical className="thread-rule-icon" aria-hidden="true" />
      <span className="thread-rule-title">{TITLES[message.status]}</span>
      <span className="thread-rule-detail">{reason}</span>
    </>
  );

  return (
    <div className="thread-compaction" data-anchor={message.id} data-status={message.status}>
      <div className="thread-rule">
        {summary !== '' ? (
          <button
            type="button"
            className="thread-rule-label"
            aria-expanded={open}
            aria-controls={open ? bodyID : undefined}
            title={open ? 'Masquer le résumé' : 'Afficher le résumé'}
            onClick={() => setOpen((value) => !value)}
          >
            <ChevronRight className="thread-rule-chevron" aria-hidden="true" />
            {label}
          </button>
        ) : (
          <span className="thread-rule-label">{label}</span>
        )}
        {running ? <Scanner size="sm" tone="think" /> : null}
      </div>
      {failure !== '' ? <p className="thread-compaction-error selectable">{failure}</p> : null}
      {open && summary !== '' ? (
        <div id={bodyID} className="thread-compaction-summary">
          <Markdown text={summary} streaming={running} className="thread-prose" />
        </div>
      ) : null}
    </div>
  );
});
