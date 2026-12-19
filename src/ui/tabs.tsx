import type { KeyboardEvent, ReactNode } from 'react';
import { cx } from '@/lib/cx';
import '@/ui/ui.css';

export interface TabItem<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
  /** Compteur ou pastille affiché après le libellé. */
  badge?: ReactNode;
}

/** Identifiants DOM d'un onglet et de son panneau, pour relier `aria-controls` / `aria-labelledby`. */
export function tabIDs(prefix: string, id: string): { tab: string; panel: string } {
  return { tab: `${prefix}-tab-${id}`, panel: `${prefix}-panel-${id}` };
}

function moveFocus(event: KeyboardEvent<HTMLElement>, selector: string): number | null {
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(selector));
  const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
  let next: number | null = null;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % buttons.length;
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (current - 1 + buttons.length) % buttons.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = buttons.length - 1;
  if (next === null) return null;
  event.preventDefault();
  buttons[next]?.focus();
  return next;
}

interface TabsProps<T extends string> {
  items: readonly TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Nom accessible du groupe d'onglets. */
  label: string;
  /** Préfixe des identifiants DOM (voir `tabIDs`) ; le panneau associé doit porter `role="tabpanel"`. */
  idPrefix: string;
  className?: string;
}

/** Barre d'onglets : l'onglet actif est souligné d'un trait d'accent. Flèches pour naviguer. */
export function Tabs<T extends string>({ items, value, onChange, label, idPrefix, className }: TabsProps<T>) {
  return (
    <div
      className={cx('ui-tabs', className)}
      role="tablist"
      aria-label={label}
      onKeyDown={(event) => {
        const next = moveFocus(event, '[role="tab"]');
        const item = next === null ? undefined : items[next];
        if (item) onChange(item.id);
      }}
    >
      {items.map((item) => {
        const ids = tabIDs(idPrefix, item.id);
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            id={ids.tab}
            type="button"
            role="tab"
            className="ui-tab"
            aria-selected={selected}
            aria-controls={ids.panel}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item.id)}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge}
          </button>
        );
      })}
    </div>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  /** Infobulle (utile quand `iconOnly` masque le libellé). */
  title?: string;
}

interface SegmentedProps<T extends string> {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Nom accessible du groupe. */
  label: string;
  size?: 'sm' | 'md';
  /** N'affiche que les icônes ; le libellé reste lu par les lecteurs d'écran. */
  iconOnly?: boolean;
  className?: string;
}

/** Sélecteur à choix unique en boutons accolés (modes d'affichage, périodes…). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  size = 'md',
  iconOnly = false,
  className,
}: SegmentedProps<T>) {
  return (
    <div
      className={cx('ui-segmented', className)}
      role="radiogroup"
      aria-label={label}
      data-size={size}
      onKeyDown={(event) => {
        const next = moveFocus(event, '[role="radio"]');
        const option = next === null ? undefined : options[next];
        if (option) onChange(option.value);
      }}
    >
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            className="ui-segment"
            aria-checked={checked}
            aria-label={iconOnly ? option.label : undefined}
            title={option.title ?? (iconOnly ? option.label : undefined)}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(option.value)}
          >
            {option.icon}
            {iconOnly ? null : <span>{option.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
