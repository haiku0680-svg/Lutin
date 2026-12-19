import { useMemo, useState } from 'react';
import { ShowMore } from '@/features/chat/show-more';
import { clampText } from '@/features/chat/text-clamp';
import { cx } from '@/lib/cx';
import { highlightCode } from '@/lib/highlight';

interface LongTextProps {
  text: string;
  /** Lignes montrées avant « Afficher tout ». */
  maxLines?: number;
  /** Langage highlight.js : le texte est alors coloré et défile horizontalement, sans retour à la ligne. */
  language?: string;
  className?: string;
}

/**
 * Texte brut (sortie d'outil, consigne, JSON) à chasse fixe, coupé au-delà de quelques
 * lignes. Pas de défilement vertical interne : une molette posée dessus continuerait de
 * faire défiler ce bloc au lieu du fil.
 */
export function LongText({ text, maxLines = 12, language, className }: LongTextProps) {
  const [expanded, setExpanded] = useState(false);
  const clamped = useMemo(() => clampText(text, maxLines), [text, maxLines]);
  const shown = expanded ? text : clamped.text;
  // `highlightCode` ne renvoie que du texte échappé et des <span class="hljs-…">.
  const html = useMemo(() => (language ? highlightCode(shown, language) : null), [shown, language]);

  return (
    <div className={cx('thread-long', className)}>
      {html === null ? (
        <pre className="thread-pre selectable" data-wrap="">
          {shown}
        </pre>
      ) : (
        <pre className="thread-pre thread-hscroll selectable" tabIndex={0}>
          <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
        </pre>
      )}
      {clamped.clamped ? (
        <ShowMore expanded={expanded} hidden={clamped.hiddenLines} onToggle={() => setExpanded((value) => !value)} />
      ) : null}
    </div>
  );
}
