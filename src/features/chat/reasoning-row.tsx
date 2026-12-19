import { Brain } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import type { ReasoningPart } from '@/api/types';
import { Elapsed } from '@/features/chat/elapsed';
import { reasoningPreview } from '@/features/chat/reasoning-preview';
import { RowShell } from '@/features/chat/row-shell';
import { Scanner } from '@/features/lutin/scanner';
import { formatDuration } from '@/lib/format';
import { Markdown } from '@/ui/markdown';

interface ReasoningRowProps {
  rowKey: string;
  part: ReasoningPart;
  /** Le modèle est en train d'écrire cette réflexion. */
  active: boolean;
  tabbable: boolean;
}

/**
 * Bloc « Réflexion » : ouvert tant que le modèle réfléchit, pour qu'on le voie avancer,
 * puis replié de lui-même en une ligne avec sa durée. Dès que l'utilisateur l'ouvre ou le
 * ferme à la main, c'est son choix qui tient.
 */
export const ReasoningRow = memo(function ReasoningRow({ rowKey, part, active, tabbable }: ReasoningRowProps) {
  const [choice, setChoice] = useState<boolean | null>(null);
  const expanded = choice ?? active;
  const preview = useMemo(() => (expanded ? '' : reasoningPreview(part.text)), [expanded, part.text]);

  const created = part.time?.created;
  const completed = part.time?.completed;
  const duration = typeof created === 'number' && typeof completed === 'number' && completed >= created ? completed - created : null;

  return (
    <RowShell
      rowKey={rowKey}
      expanded={expanded}
      onToggle={setChoice}
      tabbable={tabbable}
      tone="think"
      label={`Réflexion${preview ? ` : ${preview}` : ''}${active ? ', en cours' : ''}`}
      heading={
        <>
          <Brain className="thread-row-icon" aria-hidden="true" />
          <span className="thread-row-verb">Réflexion</span>
          {preview ? <span className="thread-row-target thread-row-preview">{preview}</span> : null}
        </>
      }
      trailing={
        active ? (
          <>
            {typeof created === 'number' ? <Elapsed since={created} className="thread-row-time" /> : null}
            <Scanner size="sm" tone="think" />
          </>
        ) : duration !== null ? (
          <span className="thread-row-time num">{formatDuration(duration)}</span>
        ) : null
      }
    >
      {part.text === '' ? (
        <span className="caret" aria-hidden="true" />
      ) : (
        <Markdown text={part.text} streaming={active} className="thread-reasoning" />
      )}
    </RowShell>
  );
});
