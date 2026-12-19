import { CircleSlash, Ellipsis, UnfoldVertical } from 'lucide-react';
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { MAX_LINE_LENGTH, renderHunkLines } from '@/features/diff/line-html';
import { maxLineNumber, type LineKind, type PatchHunk } from '@/features/diff/patch';
import type { DiffRow, GapRow } from '@/features/diff/rows';
import { formatInteger, plural } from '@/lib/format';
import { basename } from '@/lib/path';
import { useAppStore } from '@/state/app-store';

/** Rangées dessinées d'emblée, puis ajoutées à chaque « Afficher la suite ». */
const ROW_CHUNK = 600;
/** Saut des touches Page précédente / Page suivante, en rangées. */
const PAGE_ROWS = 12;

const SIGNS: Record<LineKind, string> = { add: '+', del: '−', context: '' };

interface LineRowProps {
  kind: LineKind;
  oldNumber: number | null;
  newNumber: number | null;
  /** Ligne du fichier à ouvrir au clic ; `null` si le fichier n'existe plus. */
  target: number | null;
  /** HTML sûr : texte échappé, `<span class="hljs-…">` et `<mark>` produits par `renderHunkLines`. */
  html: string;
  clipped: boolean;
  noNewline: boolean;
  name: string;
  onOpen: (line: number) => void;
}

const LineRow = memo(function LineRow({ kind, oldNumber, newNumber, target, html, clipped, noNewline, name, onOpen }: LineRowProps) {
  const numbers = (
    <>
      <span className="diff-num">{oldNumber ?? ''}</span>
      <span className="diff-num">{newNumber ?? ''}</span>
    </>
  );
  return (
    <div className="diff-row" data-kind={kind}>
      {target === null ? (
        <span className="diff-gutter">{numbers}</span>
      ) : (
        <button
          type="button"
          className="diff-gutter"
          data-nav=""
          tabIndex={-1}
          aria-label={`Ouvrir ${name} à la ligne ${target}`}
          title={`Ouvrir à la ligne ${formatInteger(target)}`}
          onClick={() => onOpen(target)}
        >
          {numbers}
        </button>
      )}
      <span className="diff-sign" aria-hidden="true">
        {SIGNS[kind]}
      </span>
      <span className="diff-text selectable" dangerouslySetInnerHTML={{ __html: html }} />
      {clipped ? (
        <span className="diff-clipped" title={`Ligne coupée à ${formatInteger(MAX_LINE_LENGTH)} caractères`}>
          …
        </span>
      ) : null}
      {noNewline ? (
        <span className="diff-eof" role="img" aria-label="Pas de saut de ligne à la fin du fichier" title="Pas de saut de ligne à la fin du fichier">
          <CircleSlash aria-hidden="true" />
        </span>
      ) : null}
    </div>
  );
});

interface GapRowViewProps {
  row: GapRow;
  onExpand: (row: GapRow) => void;
}

const GapRowView = memo(function GapRowView({ row, onExpand }: GapRowViewProps) {
  const content = (
    <>
      <span className="diff-gap-icon" aria-hidden="true">
        {row.id === null ? <Ellipsis /> : <UnfoldVertical />}
      </span>
      <span className="diff-gap-count">{plural(row.count, 'ligne inchangée', 'lignes inchangées')}</span>
      {row.section ? <span className="diff-gap-section">{row.section}</span> : null}
    </>
  );
  return (
    <div className="diff-gap">
      {row.id === null ? (
        <span className="diff-gap-content">{content}</span>
      ) : (
        <button
          type="button"
          className="diff-gap-content"
          data-nav=""
          tabIndex={-1}
          title="Afficher plus de lignes inchangées"
          onClick={() => onExpand(row)}
        >
          {content}
        </button>
      )}
    </div>
  );
});

interface DiffLinesProps {
  path: string;
  hunks: readonly PatchHunk[];
  rows: readonly DiffRow[];
  /** Langage highlight.js du fichier, s'il est connu. */
  language: string | undefined;
  /** Faux pour un fichier supprimé : il n'y a plus rien à ouvrir. */
  canOpen: boolean;
  onExpand: (row: GapRow) => void;
}

/** Les lignes d'un fichier, en vue unifiée : numéros (ancien, nouveau), signe, code coloré. */
export function DiffLines({ path, hunks, rows, language, canOpen, onExpand }: DiffLinesProps) {
  const rendered = useMemo(() => hunks.map((hunk) => renderHunkLines(hunk, language)), [hunks, language]);
  const digits = Math.max(2, String(maxLineNumber(hunks)).length);
  const name = basename(path);
  const [limit, setLimit] = useState(ROW_CHUNK);
  const container = useRef<HTMLDivElement>(null);
  /** Un dépliage au clavier vient d'avoir lieu : si son bouton a disparu, le focus est à rattraper. */
  const expanding = useRef(false);

  const open = useCallback((line: number) => useAppStore.getState().openFile(path, line), [path]);

  const expand = useCallback(
    (row: GapRow) => {
      expanding.current = true;
      onExpand(row);
    },
    [onExpand],
  );

  useLayoutEffect(() => {
    if (!expanding.current) return;
    expanding.current = false;
    const node = container.current;
    // Le repli entièrement déplié emporte son bouton : sans cela le focus retomberait sur
    // la page et la navigation au clavier repartirait de zéro.
    if (node && !node.contains(document.activeElement)) node.focus({ preventScroll: true });
  }, [rows]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const steps: Record<string, number> = {
      ArrowDown: 1,
      ArrowUp: -1,
      PageDown: PAGE_ROWS,
      PageUp: -PAGE_ROWS,
      Home: -Infinity,
      End: Infinity,
    };
    const step = steps[event.key];
    if (step === undefined) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-nav]'));
    if (buttons.length === 0) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const last = buttons.length - 1;
    // Depuis le cadre lui-même, une touche « vers le bas » entre dans les lignes.
    let next = Math.min(last, Math.max(0, current + step));
    if (current === -1) next = step === Infinity ? last : step > 0 ? 0 : -1;
    if (next === -1) return;
    event.preventDefault();
    buttons[next]?.focus();
  };

  const visible = rows.length > limit ? rows.slice(0, limit) : rows;
  const remaining = rows.length - visible.length;

  return (
    <div
      ref={container}
      className="diff-code"
      role="group"
      aria-label={`Lignes modifiées de ${name}`}
      tabIndex={0}
      style={{ '--diff-digits': digits } as CSSProperties}
      onKeyDown={onKeyDown}
    >
      <div className="diff-rows">
        {visible.map((row) => {
          if (row.type === 'gap') return <GapRowView key={row.key} row={row} onExpand={expand} />;
          const lines = rendered[row.hunk];
          return (
            <LineRow
              key={row.key}
              kind={row.line.kind}
              oldNumber={row.line.oldNumber}
              newNumber={row.line.newNumber}
              target={canOpen ? row.line.anchor : null}
              html={lines?.html[row.index] ?? ''}
              clipped={lines?.clipped[row.index] ?? false}
              noNewline={row.line.noNewline}
              name={name}
              onOpen={open}
            />
          );
        })}
        {remaining > 0 ? (
          <div className="diff-gap">
            <button
              type="button"
              className="diff-gap-content"
              data-nav=""
              tabIndex={-1}
              onClick={() => setLimit((value) => value + ROW_CHUNK)}
            >
              <span className="diff-gap-icon" aria-hidden="true">
                <UnfoldVertical />
              </span>
              <span className="diff-gap-count">
                Afficher la suite ({plural(remaining, 'ligne restante', 'lignes restantes')})
              </span>
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
