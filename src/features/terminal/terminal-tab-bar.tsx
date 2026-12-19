import { ChevronDown, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { tabIndexForKey } from '@/features/terminal/tab-order';
import { phaseText, phaseTone, type TabSnapshot } from '@/features/terminal/terminal-status';
import { TITLE_MAX_LENGTH, type ShellChoice } from '@/features/terminal/terminal-titles';
import { IconButton } from '@/ui/button';
import { Menu, type MenuEntry } from '@/ui/menu';

/**
 * Place le focus dans un menu tout juste ouvert. `Popover` le fait déjà, mais à un moment
 * où le panneau est encore invisible (il attend sa position) : le navigateur refuse alors
 * le focus, et les flèches ne parcourraient pas le menu.
 */
export function focusOpenedMenu(className: string): void {
  // Après le rendu qui a positionné le panneau (et l'a donc rendu visible).
  setTimeout(() => {
    const menu = document.querySelector<HTMLElement>(`.${className}`);
    if (!menu || menu.contains(document.activeElement)) return;
    menu.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
  }, 0);
}

/** Identifiant DOM du bouton d'onglet d'un terminal (pour y ramener le focus). */
export function terminalTabDomID(id: string): string {
  return `term-tab-${id}`;
}

interface TerminalTabBarProps {
  tabs: readonly TabSnapshot[];
  activeID: string | null;
  /** Identifiant DOM de la zone d'affichage que commandent les onglets. */
  panelID: string;
  shells: readonly ShellChoice[];
  /** `focusTerminal` : l'utilisateur a cliqué ou validé, il veut écrire dans ce terminal. */
  onSelect: (id: string, focusTerminal: boolean) => void;
  onClose: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onCreate: (command: string | null) => void;
}

/** Barre compacte des terminaux du dossier : un onglet par terminal, puis « + » et le choix du shell. */
export function TerminalTabBar({ tabs, activeID, panelID, shells, onSelect, onClose, onRename, onCreate }: TerminalTabBarProps) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuAnchor = useRef<HTMLButtonElement>(null);
  /** Onglet où ramener le focus une fois le champ de renommage retiré. */
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (refocus.current === null || renaming !== null) return;
    const id = refocus.current;
    refocus.current = null;
    // Renommage validé en cliquant ailleurs : le focus est déjà là où l'utilisateur l'a mis,
    // le lui reprendre ferait partir sa frappe dans la barre d'onglets.
    const current = document.activeElement;
    if (current !== null && current !== document.body && current.isConnected) return;
    document.getElementById(terminalTabDomID(id))?.focus();
  }, [renaming]);

  const focusTab = (id: string): void => {
    document.getElementById(terminalTabDomID(id))?.focus();
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number, tab: TabSnapshot): void => {
    if (event.key === 'F2') {
      event.preventDefault();
      setRenaming(tab.id);
      return;
    }
    if (event.key === 'Delete') {
      event.preventDefault();
      onClose(tab.id);
      return;
    }
    const next = tabIndexForKey(event.key, index, tabs.length);
    const target = next === null ? undefined : tabs[next];
    if (!target) return;
    event.preventDefault();
    onSelect(target.id, false);
    focusTab(target.id);
  };

  const finishRename = (id: string, value: string | null): void => {
    // Le champ disparaît : sans cela, le focus tomberait sur la page.
    refocus.current = id;
    setRenaming(null);
    if (value !== null) onRename(id, value);
  };

  const shellItems: MenuEntry[] = [
    { type: 'heading', id: 'heading', label: 'Nouveau terminal avec' },
    ...shells.map(
      (shell): MenuEntry => ({
        id: shell.path,
        label: shell.label,
        hint: shell.hint,
        onSelect: () => onCreate(shell.path),
      }),
    ),
  ];

  return (
    <div className="term-bar">
      <div className="term-tabs" role="tablist" aria-label="Terminaux du projet">
        {tabs.map((tab, index) => {
          const active = tab.id === activeID;
          const status = phaseText(tab);
          return (
            <div key={tab.id} className="term-tab" data-active={active || undefined}>
              {renaming === tab.id ? (
                <RenameField title={tab.title} onDone={(value) => finishRename(tab.id, value)} />
              ) : (
                <button
                  id={terminalTabDomID(tab.id)}
                  type="button"
                  role="tab"
                  className="term-tab-main"
                  aria-selected={active}
                  aria-controls={panelID}
                  aria-keyshortcuts="F2 Delete"
                  tabIndex={active ? 0 : -1}
                  title={`${tab.title} · ${status}\nDouble-clic ou F2 pour renommer, Suppr pour fermer`}
                  onClick={() => onSelect(tab.id, true)}
                  onDoubleClick={() => setRenaming(tab.id)}
                  onKeyDown={(event) => onTabKeyDown(event, index, tab)}
                >
                  <span className="term-tab-dot" data-tone={phaseTone(tab.phase)} aria-hidden="true" />
                  <span className="term-tab-title truncate">{tab.title}</span>
                  <span className="sr-only">, {status}</span>
                </button>
              )}
              <button
                type="button"
                className="term-tab-close"
                tabIndex={-1}
                aria-label={`Fermer ${tab.title}`}
                title="Fermer (Suppr)"
                onClick={() => onClose(tab.id)}
              >
                <X aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
      <div className="term-bar-actions">
        <IconButton label="Nouveau terminal" size="sm" onClick={() => onCreate(null)}>
          <Plus />
        </IconButton>
        {shells.length > 1 ? (
          <>
            <IconButton
              ref={menuAnchor}
              label="Choisir le shell du nouveau terminal"
              size="sm"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => {
                if (!menuOpen) focusOpenedMenu('term-shell-menu');
                setMenuOpen(!menuOpen);
              }}
            >
              <ChevronDown />
            </IconButton>
            <Menu
              open={menuOpen}
              onClose={() => setMenuOpen(false)}
              anchor={menuAnchor}
              placement="bottom-end"
              items={shellItems}
              label="Shell du nouveau terminal"
              className="term-shell-menu"
            />
          </>
        ) : null}
      </div>
    </div>
  );
}

interface RenameFieldProps {
  title: string;
  /** `null` : renommage abandonné. */
  onDone: (value: string | null) => void;
}

function RenameField({ title, onDone }: RenameFieldProps) {
  const done = useRef(false);
  const finish = (value: string | null): void => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };

  return (
    <input
      className="term-tab-input mono"
      aria-label="Nouveau nom du terminal"
      defaultValue={title}
      maxLength={TITLE_MAX_LENGTH}
      spellCheck={false}
      autoComplete="off"
      ref={(element) => {
        if (element && !done.current && document.activeElement !== element) {
          element.focus();
          element.select();
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          finish(event.currentTarget.value);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          finish(null);
        }
      }}
      onBlur={(event) => finish(event.currentTarget.value)}
    />
  );
}
