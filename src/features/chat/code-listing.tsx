import { useMemo, useState } from 'react';
import { ShowMore } from '@/features/chat/show-more';
import { clampList } from '@/features/chat/text-clamp';
import { highlightLines } from '@/lib/highlight';

interface CodeListingProps {
  /** Lignes à afficher avec leur numéro dans le fichier. */
  lines: readonly { number: number; text: string }[];
  /** Langage highlight.js, d'après le nom du fichier. */
  language?: string;
  /** Lignes montrées avant « Afficher tout ». */
  maxLines?: number;
  /** Nom accessible de l'extrait. */
  label: string;
}

/** Extrait de fichier coloré, avec les numéros de ligne du fichier dans la marge. */
export function CodeListing({ lines, language, maxLines = 16, label }: CodeListingProps) {
  const [expanded, setExpanded] = useState(false);
  const clamped = useMemo(() => clampList(lines, maxLines), [lines, maxLines]);
  const shown = expanded ? lines : clamped.shown;
  // On ne colore que ce qui est montré : un fichier de deux mille lignes replié n'en coûte que seize.
  const html = useMemo(() => highlightLines(shown.map((line) => line.text).join('\n'), language), [shown, language]);

  return (
    <div className="thread-long">
      <div className="thread-code thread-hscroll" role="group" aria-label={label} tabIndex={0}>
        <div className="thread-code-rows">
          {shown.map((line, index) => (
            <div key={line.number} className="thread-code-row">
              <span className="thread-code-no num" aria-hidden="true">
                {line.number}
              </span>
              {/* `highlightLines` ne renvoie que du texte échappé et des <span class="hljs-…">. */}
              <code className="thread-code-text hljs selectable" dangerouslySetInnerHTML={{ __html: html[index] ?? '' }} />
            </div>
          ))}
        </div>
      </div>
      {clamped.hidden > 0 ? (
        <ShowMore expanded={expanded} hidden={clamped.hidden} onToggle={() => setExpanded((value) => !value)} />
      ) : null}
    </div>
  );
}
