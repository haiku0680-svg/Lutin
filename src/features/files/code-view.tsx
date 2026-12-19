import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import {
  chunkLines,
  clampLine,
  gutterDigits,
  LINE_HEIGHT,
  lineNumbers,
  lineTop,
  MAX_HIGHLIGHT_COLUMNS,
  scrollTopForLine,
} from '@/features/files/code-lines';
import { highlightLines } from '@/lib/highlight';

/** Durée de la mise en évidence d'une ligne, en millisecondes. La feuille de style s'y accorde. */
const FLASH_DURATION = 2400;

export interface LineTarget {
  line: number;
  /** Distingue deux demandes visant la même ligne. */
  nonce: number;
}

interface CodeViewProps {
  /** Texte préparé (voir `prepareText`) : fins de ligne unifiées, pas de saut final. */
  text: string;
  lineCount: number;
  columns: number;
  /** Langage highlight.js, ou `undefined` pour un texte sans coloration. */
  language: string | undefined;
  /** Ligne à amener à l'écran et à mettre en évidence un instant. */
  target: LineTarget | null;
  /** Appelé une fois la ligne visée atteinte, pour que la demande ne soit pas rejouée. */
  onTargetApplied: (nonce: number) => void;
  /** Seul le début du fichier est affiché. */
  truncated: boolean;
  /** Nom accessible de la zone de code. */
  label: string;
}

/**
 * Texte d'un fichier, lignes numérotées et colorées. Les lignes ont une hauteur fixe et sont
 * regroupées en blocs que le navigateur ne met en page qu'à l'approche de l'écran : un gros
 * fichier s'ouvre aussi vite qu'un petit, et l'on va à une ligne par simple calcul.
 */
export const CodeView = memo(function CodeView({
  text,
  lineCount,
  columns,
  language,
  target,
  onTargetApplied,
  truncated,
  label,
}: CodeViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const linesRef = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState<LineTarget | null>(null);
  const applied = useRef(0);

  // `highlightLines` ne renvoie que du texte échappé et des <span class="hljs-…">.
  const chunks = useMemo(
    () => chunkLines(highlightLines(text, columns > MAX_HIGHLIGHT_COLUMNS ? undefined : language)),
    [text, columns, language],
  );
  const numbers = useMemo(() => lineNumbers(lineCount), [lineCount]);

  const latestApplied = useRef(onTargetApplied);
  useEffect(() => {
    latestApplied.current = onTargetApplied;
  });

  useEffect(() => {
    const element = scrollRef.current;
    if (!target || !element || applied.current === target.nonce) return undefined;
    const line = clampLine(target.line, lineCount);
    const apply = (): boolean => {
      // Aperçu caché derrière un autre onglet : sans hauteur, le défilement serait perdu.
      if (element.clientHeight === 0) return false;
      applied.current = target.nonce;
      element.scrollTop = scrollTopForLine(line, element.clientHeight);
      element.scrollLeft = 0;
      setFlash({ line, nonce: target.nonce });
      latestApplied.current(target.nonce);
      return true;
    };
    if (apply()) return undefined;
    const observer = new ResizeObserver(() => {
      if (apply()) observer.disconnect();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [target, lineCount]);

  useEffect(() => {
    if (!flash) return undefined;
    const timer = setTimeout(() => setFlash(null), FLASH_DURATION);
    return () => clearTimeout(timer);
  }, [flash]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'a') return;
    const lines = linesRef.current;
    const selection = window.getSelection();
    if (!lines || !selection) return;
    // « Tout sélectionner » se limite au code : ni les numéros de ligne, ni le reste de l'app.
    event.preventDefault();
    selection.selectAllChildren(lines);
  };

  const band = flash ? <span key={flash.nonce} className="files-code-flash" style={{ top: lineTop(flash.line) }} /> : null;
  const variables = { '--files-gutter-digits': gutterDigits(lineCount), '--files-columns': columns } as CSSProperties;

  return (
    <div ref={scrollRef} className="files-code scroll selectable" role="group" aria-label={label} tabIndex={0} style={variables} onKeyDown={onKeyDown}>
      <div className="files-code-sheet">
        <div className="files-code-gutter" aria-hidden="true">
          {band}
          <pre className="files-code-numbers">{numbers}</pre>
        </div>
        <div className="files-code-text">
          {band}
          <div ref={linesRef} className="files-code-lines hljs">
            {chunks.map((chunk) => (
              <pre
                key={chunk.start}
                className="files-code-chunk"
                style={{ height: chunk.count * LINE_HEIGHT }}
                dangerouslySetInnerHTML={{ __html: chunk.html }}
              />
            ))}
          </div>
          {truncated ? <p className="files-code-end">Aperçu tronqué : la suite du fichier n’est pas affichée</p> : null}
        </div>
      </div>
    </div>
  );
});
