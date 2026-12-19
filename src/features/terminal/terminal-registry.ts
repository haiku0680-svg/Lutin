/**
 * Les terminaux ouverts par le panneau, rangés par dossier.
 *
 * Un terminal appartient au dossier où il a été créé : quand l'app passe à un autre projet,
 * ceux du précédent restent vivants ici, prêts à réapparaître au retour. Seuls figurent les
 * terminaux que ce panneau a lui-même lancés ; ceux d'un autre client ne sont jamais touchés.
 *
 * Le registre ne connaît de ses terminaux que leur identifiant et leur résumé
 * (`TabSnapshot`) : il se teste sans xterm ni réseau.
 */
import { neighbourAfterClose } from '@/features/terminal/tab-order';
import { pathKey } from '@/features/terminal/terminal-titles';
import type { TabSnapshot } from '@/features/terminal/terminal-status';

export interface ManagedSession {
  readonly id: string;
  snapshot: () => TabSnapshot;
}

export interface DirectoryView {
  /** Le premier terminal du dossier a déjà été ouvert (on n'en recrée pas un tout seul). */
  started: boolean;
  tabs: readonly TabSnapshot[];
  activeID: string | null;
}

interface Group<S> {
  started: boolean;
  sessions: S[];
  activeID: string | null;
}

const EMPTY_VIEW: DirectoryView = { started: false, tabs: [], activeID: null };

export class TerminalRegistry<S extends ManagedSession> {
  private readonly groups = new Map<string, Group<S>>();
  /** Vues mémorisées : React compare les instantanés par identité. */
  private readonly views = new Map<string, DirectoryView>();
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  view(directory: string): DirectoryView {
    const key = pathKey(directory);
    const cached = this.views.get(key);
    if (cached) return cached;
    const group = this.groups.get(key);
    if (!group) return EMPTY_VIEW;
    const view: DirectoryView = {
      started: group.started,
      tabs: group.sessions.map((session) => session.snapshot()),
      activeID: group.activeID,
    };
    this.views.set(key, view);
    return view;
  }

  sessions(directory: string): readonly S[] {
    return this.groups.get(pathKey(directory))?.sessions ?? [];
  }

  all(): S[] {
    return Array.from(this.groups.values()).flatMap((group) => group.sessions);
  }

  find(id: string): S | undefined {
    for (const group of this.groups.values()) {
      const found = group.sessions.find((session) => session.id === id);
      if (found) return found;
    }
    return undefined;
  }

  active(directory: string): S | undefined {
    const group = this.groups.get(pathKey(directory));
    return group?.sessions.find((session) => session.id === group.activeID);
  }

  /** Ajoute un terminal au dossier et l'active. */
  add(directory: string, session: S): void {
    const group = this.group(directory);
    group.started = true;
    group.sessions.push(session);
    group.activeID = session.id;
    this.changed(directory);
  }

  /** Retire un terminal ; son voisin prend sa place. Renvoie le terminal retiré. */
  remove(id: string): S | undefined {
    for (const [key, group] of this.groups) {
      const index = group.sessions.findIndex((session) => session.id === id);
      if (index === -1) continue;
      if (group.activeID === id) {
        group.activeID = neighbourAfterClose(
          group.sessions.map((session) => session.id),
          id,
        );
      }
      const [removed] = group.sessions.splice(index, 1);
      this.changedKey(key);
      return removed;
    }
    return undefined;
  }

  activate(directory: string, id: string): void {
    const group = this.groups.get(pathKey(directory));
    if (!group || group.activeID === id || !group.sessions.some((session) => session.id === id)) return;
    group.activeID = id;
    this.changed(directory);
  }

  /** L'état d'un terminal a changé : la vue de son dossier est à refaire. */
  touch(id: string): void {
    for (const [key, group] of this.groups) {
      if (group.sessions.some((session) => session.id === id)) {
        this.changedKey(key);
        return;
      }
    }
  }

  /** Vide le registre et rend tous les terminaux, à libérer par l'appelant. */
  clear(): S[] {
    const sessions = this.all();
    this.groups.clear();
    this.views.clear();
    this.emit();
    return sessions;
  }

  private group(directory: string): Group<S> {
    const key = pathKey(directory);
    let group = this.groups.get(key);
    if (!group) {
      group = { started: false, sessions: [], activeID: null };
      this.groups.set(key, group);
    }
    return group;
  }

  private changed(directory: string): void {
    this.changedKey(pathKey(directory));
  }

  private changedKey(key: string): void {
    this.views.delete(key);
    this.emit();
  }

  private emit(): void {
    for (const listener of Array.from(this.listeners)) listener();
  }
}
