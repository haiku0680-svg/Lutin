import { memo, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { ReasoningRow } from '@/features/chat/reasoning-row';
import type { ActivityRow } from '@/features/chat/timeline';
import { ToolRow } from '@/features/chat/tool-row';

const TOGGLE = '[data-row-toggle]';

/**
 * Déplace le focus d'un en-tête de ligne à un autre. La recherche porte sur tout le fil,
 * pas seulement sur cette suite : les flèches enjambent ainsi le texte entre deux suites.
 */
function moveFocus(from: HTMLElement, key: string): boolean {
  const scope = from.closest('.thread-scroll') ?? from.ownerDocument.body;
  const toggles = Array.from(scope.querySelectorAll<HTMLElement>(TOGGLE));
  const index = toggles.indexOf(from);
  if (index === -1) return false;
  const target =
    key === 'ArrowDown'
      ? toggles[index + 1]
      : key === 'ArrowUp'
        ? toggles[index - 1]
        : key === 'Home'
          ? toggles[0]
          : toggles[toggles.length - 1];
  if (!target || target === from) return false;
  target.focus();
  return true;
}

interface ActivityGroupProps {
  rows: ActivityRow[];
  directory: string | null;
}

/**
 * Suite compacte de réflexions et d'appels d'outils : une ligne chacun, lisible d'un coup
 * d'œil même quand l'agent enchaîne dix lectures.
 *
 * Au clavier, la suite n'est qu'un seul arrêt de tabulation (sinon traverser un long tour
 * demanderait des dizaines d'appuis) ; les flèches passent d'une ligne à l'autre, Entrée
 * déplie, Échap replie.
 */
export const ActivityGroup = memo(function ActivityGroup({ rows, directory }: ActivityGroupProps) {
  const [current, setCurrent] = useState<string | null>(null);
  // La ligne mémorisée peut avoir disparu (relecture du fil) : on retombe sur la première.
  const tabStop = rows.some((row) => row.key === current) ? current : (rows[0]?.key ?? null);

  const onFocus = (event: FocusEvent<HTMLUListElement>): void => {
    const row = event.target.closest<HTMLElement>('[data-row]');
    const key = row?.dataset.row;
    if (key !== undefined && key !== current) setCurrent(key);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
    // Seulement depuis un en-tête : dans le détail d'une ligne, ces touches font défiler le
    // code ou déplacent la sélection, et doivent le rester.
    if (!(event.target instanceof HTMLElement) || !event.target.matches(TOGGLE)) return;
    if (moveFocus(event.target, event.key)) event.preventDefault();
  };

  return (
    <ul className="thread-group" aria-label="Activité de l’agent" onFocus={onFocus} onKeyDown={onKeyDown}>
      {rows.map((row) =>
        row.kind === 'tool' ? (
          <ToolRow
            key={row.key}
            rowKey={row.key}
            part={row.part}
            active={row.active}
            tabbable={row.key === tabStop}
            directory={directory}
          />
        ) : (
          <ReasoningRow key={row.key} rowKey={row.key} part={row.part} active={row.active} tabbable={row.key === tabStop} />
        ),
      )}
    </ul>
  );
});
