import { Check } from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';
import { cx } from '@/lib/cx';
import { Kbd } from '@/ui/badge';
import { Popover, type Placement, type PopoverAnchor } from '@/ui/popover';
import '@/ui/ui.css';

export type MenuEntry =
  | {
      type?: 'item';
      id: string;
      label: string;
      icon?: ReactNode;
      /** Texte secondaire aligné à droite (valeur courante, précision). */
      hint?: string;
      /** Raccourci clavier rappelé à droite (format `Mod+K`). */
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      /** Défini : l'entrée est une option cochable (`true` = cochée). */
      checked?: boolean;
      onSelect: () => void;
    }
  | { type: 'separator'; id: string }
  | { type: 'heading'; id: string; label: string };

interface MenuProps {
  open: boolean;
  onClose: () => void;
  anchor: PopoverAnchor;
  items: readonly MenuEntry[];
  /** Nom accessible du menu. */
  label: string;
  placement?: Placement;
  matchWidth?: boolean;
  className?: string;
}

const ITEM_SELECTOR = 'button[role^="menuitem"]:not(:disabled)';

/**
 * Menu déroulant ou contextuel. Navigation aux flèches, Début/Fin, saisie de la première
 * lettre ; Entrée ou Espace valide ; Échap, Tab ou un clic à l'extérieur ferme.
 */
export function Menu({ open, onClose, anchor, items, label, placement, matchWidth, className }: MenuProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(ITEM_SELECTOR));
    if (buttons.length === 0) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = current === -1 ? 0 : (current + 1) % buttons.length;
    else if (event.key === 'ArrowUp') next = current <= 0 ? buttons.length - 1 : current - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    else if (event.key === 'Tab') {
      event.preventDefault();
      onClose();
      return;
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const letter = event.key.toLowerCase();
      const start = current + 1;
      for (let offset = 0; offset < buttons.length; offset += 1) {
        const index = (start + offset) % buttons.length;
        if (buttons[index]?.dataset.label?.startsWith(letter)) {
          next = index;
          break;
        }
      }
    }
    if (next === null) return;
    event.preventDefault();
    buttons[next]?.focus();
  };

  const firstEnabled = items.find((item) => (item.type ?? 'item') === 'item' && !('disabled' in item && item.disabled));
  const firstChecked = items.find((item) => 'checked' in item && item.checked === true && !item.disabled);
  const initial = (firstChecked ?? firstEnabled)?.id;

  return (
    <Popover
      open={open}
      onClose={onClose}
      anchor={anchor}
      placement={placement}
      matchWidth={matchWidth}
      role="menu"
      label={label}
      className={cx('ui-menu', className)}
    >
      <div className="ui-menu-list scroll-y" onKeyDown={onKeyDown}>
        {items.map((item) => {
          if (item.type === 'separator') return <div key={item.id} className="ui-menu-separator" role="separator" />;
          if (item.type === 'heading') {
            return (
              <div key={item.id} className="ui-menu-heading label" role="presentation">
                {item.label}
              </div>
            );
          }
          const checkable = item.checked !== undefined;
          return (
            <button
              key={item.id}
              type="button"
              role={checkable ? 'menuitemradio' : 'menuitem'}
              aria-checked={checkable ? item.checked : undefined}
              className="ui-menu-item"
              data-danger={item.danger || undefined}
              data-label={item.label.toLowerCase()}
              data-autofocus={item.id === initial ? '' : undefined}
              disabled={item.disabled}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
            >
              {checkable ? (
                <span className="ui-menu-check" aria-hidden="true">
                  {item.checked ? <Check /> : null}
                </span>
              ) : null}
              {item.icon ? (
                <span className="ui-menu-icon" aria-hidden="true">
                  {item.icon}
                </span>
              ) : null}
              <span className="ui-menu-label truncate">{item.label}</span>
              {item.hint ? <span className="ui-menu-hint truncate">{item.hint}</span> : null}
              {item.shortcut ? <Kbd keys={item.shortcut} /> : null}
            </button>
          );
        })}
      </div>
    </Popover>
  );
}
