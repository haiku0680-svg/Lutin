import { memo, type ReactNode } from 'react';
import { LutinSprite } from '@/features/lutin/lutin-sprite';
import { Scanner } from '@/features/lutin/scanner';
import type { PaletteEntry } from '@/features/palette/entries';
import type { Range } from '@/features/palette/fuzzy';
import type { Hit } from '@/features/palette/results';
import { shortcutLabel } from '@/lib/hotkeys';
import { Badge, Kbd } from '@/ui/badge';

interface HighlightedProps {
  text: string;
  /** Portions de `text` trouvées par la recherche, triées et sans chevauchement. */
  ranges: readonly Range[];
}

/** Le texte d'une ligne, avec les lettres trouvées par la recherche mises en évidence. */
function Highlighted({ text, ranges }: HighlightedProps) {
  if (ranges.length === 0) return text;
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) parts.push(text.slice(cursor, range.start));
    parts.push(
      <mark key={range.start} className="palette-mark">
        {text.slice(range.start, range.end)}
      </mark>,
    );
    cursor = range.end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

interface PaletteOptionProps {
  /** Identifiant DOM, visé par `aria-activedescendant` du champ de recherche. */
  id: string;
  /** Position dans la liste entière, toutes sections confondues. */
  index: number;
  hit: Hit<PaletteEntry>;
  active: boolean;
}

/** Une ligne de résultat. Mémoïsée : déplacer la sélection ne redessine que deux lignes. */
export const PaletteOption = memo(function PaletteOption({ id, index, hit, active }: PaletteOptionProps) {
  const { entry } = hit;
  const Icon = entry.icon;
  // Nom accessible explicite : le contenu mis bout à bout (titre, groupe, touches) se lirait
  // d'un seul tenant, sans pause.
  const label = [entry.title, entry.subtitle, entry.badge, entry.busy ? 'agent au travail' : undefined, entry.hint]
    .filter((part) => part !== undefined && part.length > 0)
    .join(', ');
  return (
    <div
      id={id}
      className="palette-option"
      role="option"
      aria-selected={active}
      aria-label={label}
      aria-keyshortcuts={entry.shortcut ? shortcutLabel(entry.shortcut) : undefined}
      data-index={index}
      data-kind={entry.kind}
    >
      <span className="palette-option-icon" aria-hidden="true">
        {entry.themeID ? (
          // Les jetons de couleur sont redéfinis sous `data-theme` : le lutin prend ceux du thème proposé.
          <span className="palette-swatch" data-theme={entry.themeID}>
            <LutinSprite scale={1} animated={false} />
          </span>
        ) : Icon ? (
          <Icon />
        ) : null}
      </span>
      <span className="palette-option-title truncate">
        <Highlighted text={entry.title} ranges={hit.titleRanges} />
      </span>
      {entry.subtitle ? (
        <span className="palette-option-subtitle truncate">
          <Highlighted text={entry.subtitle} ranges={hit.subtitleRanges} />
        </span>
      ) : null}
      <span className="palette-option-meta">
        {entry.busy ? <Scanner size="sm" /> : null}
        {entry.badge ? <Badge>{entry.badge}</Badge> : null}
        {entry.hint ? <span className="palette-option-hint">{entry.hint}</span> : null}
        {entry.shortcut ? <Kbd keys={entry.shortcut} /> : null}
      </span>
    </div>
  );
});
