import { ChevronDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { listTurns } from '@/features/diff/turns';
import type { DiffScope } from '@/features/diff/use-diff-data';
import { plural } from '@/lib/format';
import { useThread } from '@/state/session-store';
import { Button } from '@/ui/button';
import { focusFirst } from '@/ui/layers';
import { Menu, type MenuEntry } from '@/ui/menu';

/** Au-delà, le menu deviendrait une liste à faire défiler : les tours récents suffisent. */
const MAX_TURNS = 10;

interface DiffScopeMenuProps {
  sessionID: string;
  scope: DiffScope;
  onChange: (scope: DiffScope) => void;
}

/**
 * Choix de la portée des modifications d'une conversation : le dernier tour, toute la
 * conversation, ou un tour précis reconnu à la demande qui l'a ouvert.
 */
export function DiffScopeMenu({ sessionID, scope, onChange }: DiffScopeMenuProps) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const messages = useThread(sessionID)?.messages;
  const turns = useMemo(() => (messages ? listTurns(messages) : []), [messages]);

  // `Popover` donne le focus au panneau alors qu'il est encore masqué (position pas encore
  // calculée) : le focus reste sur le bouton et les flèches ne font rien. On le rattrape
  // une fois le menu affiché, sans rien faire si le focus y est déjà entré.
  useEffect(() => {
    if (!open) return undefined;
    // Une tâche plus tard, le rendu qui rend le panneau visible est fait.
    const timer = setTimeout(() => {
      const panel = document.querySelector<HTMLElement>('.diff-scope-menu');
      if (panel && document.activeElement === anchor.current) focusFirst(panel);
    }, 0);
    return () => clearTimeout(timer);
  }, [open]);

  // Le tout dernier tour est déjà proposé sous le nom « Dernier tour ».
  const earlier = turns.slice(0, -1).slice(-MAX_TURNS).reverse();
  const selected = scope.kind === 'turn' ? turns.find((turn) => turn.id === scope.messageID) : undefined;

  let label = 'Dernier tour';
  if (scope.kind === 'all') label = 'Toute la conversation';
  else if (scope.kind === 'turn') label = selected?.title ? `Tour : ${selected.title}` : 'Tour précédent';

  const items: MenuEntry[] = [
    { id: 'last', label: 'Dernier tour', checked: scope.kind === 'last', onSelect: () => onChange({ kind: 'last' }) },
    { id: 'all', label: 'Toute la conversation', checked: scope.kind === 'all', onSelect: () => onChange({ kind: 'all' }) },
  ];
  if (earlier.length > 0) {
    items.push({ type: 'separator', id: 'separator' }, { type: 'heading', id: 'heading', label: 'Tours précédents' });
    for (const turn of earlier) {
      items.push({
        id: turn.id,
        label: turn.title || 'Message sans texte',
        hint: turn.files > 0 ? plural(turn.files, 'fichier') : undefined,
        checked: scope.kind === 'turn' && scope.messageID === turn.id,
        onSelect: () => onChange({ kind: 'turn', messageID: turn.id }),
      });
    }
  }

  return (
    <>
      <Button
        ref={anchor}
        variant="ghost"
        size="sm"
        className="diff-scope"
        trailing={<ChevronDown aria-hidden="true" />}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Choisir la portée des modifications"
        onClick={() => setOpen((value) => !value)}
      >
        {label}
      </Button>
      <Menu
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        items={items}
        label="Portée des modifications"
        placement="bottom-start"
        className="diff-scope-menu"
      />
    </>
  );
}
