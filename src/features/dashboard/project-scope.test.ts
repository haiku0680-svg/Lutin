import { describe, expect, it } from 'vitest';
import type { Project, SessionInfo } from '@/api/types';
import {
  DEFAULT_SCOPE,
  isScopeID,
  projectIDFromSessions,
  resolveProjectID,
  SCOPES,
} from '@/features/dashboard/project-scope';

function project(id: string, canonical: string, extra: Partial<Project> = {}): Project {
  return { id, canonical, time: { created: 0, updated: 0, active: 0 }, sandboxes: [], ...extra };
}

/** Une conversation réduite à ce que lit le tableau de bord : son projet et son dossier. */
function session(id: string, projectID: string, directory: string): SessionInfo {
  return { id, projectID, location: { directory } } as unknown as SessionInfo;
}

const FOURNIL = project('fournil', 'C:\\travail\\fournil', { vcs: 'git' });
const HOME = project('maison', 'C:\\Users\\moi');
const ATELIER = project('atelier', '/srv/atelier', { vcs: 'git', sandboxes: ['/tmp/bac-atelier'] });
const PROJECTS = [HOME, FOURNIL, ATELIER];

describe('resolveProjectID', () => {
  it('reconnaît le dossier exact d’un projet, sans tenir compte de la casse ni des séparateurs', () => {
    expect(resolveProjectID('C:\\travail\\fournil', PROJECTS)).toBe('fournil');
    expect(resolveProjectID('c:/Travail/Fournil/', PROJECTS)).toBe('fournil');
    expect(resolveProjectID('/srv/atelier', PROJECTS)).toBe('atelier');
  });

  it('reconnaît un bac à sable du projet', () => {
    expect(resolveProjectID('/tmp/bac-atelier', PROJECTS)).toBe('atelier');
  });

  it('rattache un sous-dossier au dépôt qui le contient', () => {
    expect(resolveProjectID('C:\\travail\\fournil\\src\\ui', PROJECTS)).toBe('fournil');
    expect(resolveProjectID('/srv/atelier/docs', PROJECTS)).toBe('atelier');
  });

  it('ne rattache pas un dossier au projet non versionné qui se trouve au-dessus de lui', () => {
    expect(resolveProjectID('C:\\Users\\moi\\brouillons', PROJECTS)).toBeNull();
  });

  it('reconnaît pourtant ce projet non versionné quand c’est exactement son dossier', () => {
    expect(resolveProjectID('C:\\Users\\moi', PROJECTS)).toBe('maison');
  });

  it('ne prend pas un dossier voisin au nom plus long pour un sous-dossier', () => {
    expect(resolveProjectID('C:\\travail\\fournil-bis', PROJECTS)).toBeNull();
  });

  it('choisit le dépôt le plus proche quand plusieurs s’emboîtent', () => {
    const nested = [...PROJECTS, project('ui', 'C:\\travail\\fournil\\paquets\\ui', { vcs: 'git' })];
    expect(resolveProjectID('C:\\travail\\fournil\\paquets\\ui\\src', nested)).toBe('ui');
    expect(resolveProjectID('C:\\travail\\fournil\\paquets\\api', nested)).toBe('fournil');
  });

  it('fait confiance à une conversation du dossier avant de remonter vers un dépôt', () => {
    expect(resolveProjectID('C:\\travail\\fournil\\src', PROJECTS, 'projet-de-la-conversation')).toBe(
      'projet-de-la-conversation',
    );
  });

  it('préfère le dossier exact du projet à ce que dit une conversation', () => {
    expect(resolveProjectID('C:\\travail\\fournil', PROJECTS, 'autre')).toBe('fournil');
  });

  it('se rabat sur la conversation pour un dossier que la liste ne connaît pas', () => {
    expect(resolveProjectID('D:\\ailleurs', PROJECTS, 'vu-en-conversation')).toBe('vu-en-conversation');
    expect(resolveProjectID('D:\\ailleurs', [], 'vu-en-conversation')).toBe('vu-en-conversation');
  });

  it('ne connaît pas un dossier où rien ne s’est encore passé', () => {
    expect(resolveProjectID('D:\\ailleurs', PROJECTS)).toBeNull();
    expect(resolveProjectID('D:\\ailleurs', [])).toBeNull();
  });

  it('n’a pas de projet sans dossier ouvert', () => {
    expect(resolveProjectID(null, PROJECTS, 'peu-importe')).toBeNull();
  });

  it('tolère un projet mal formé venu du serveur', () => {
    const broken = [
      { id: 'sans-bacs', canonical: 'C:\\travail\\ancien', vcs: 'git' },
      { id: 'sans-chemin', vcs: 'git', sandboxes: [42] },
    ] as unknown as Project[];
    expect(resolveProjectID('C:\\travail\\ancien\\src', broken)).toBe('sans-bacs');
    expect(resolveProjectID('C:\\travail\\nouveau', broken)).toBeNull();
  });
});

describe('projectIDFromSessions', () => {
  const sessions = {
    a: session('a', 'fournil', 'C:\\travail\\fournil'),
    b: session('b', 'atelier', '/srv/atelier'),
  };

  it('retrouve le projet d’une conversation tenue dans le dossier', () => {
    expect(projectIDFromSessions('c:/travail/fournil', sessions)).toBe('fournil');
    expect(projectIDFromSessions('/srv/atelier', sessions)).toBe('atelier');
  });

  it('ne trouve rien pour un autre dossier, ni sans dossier', () => {
    expect(projectIDFromSessions('D:\\ailleurs', sessions)).toBeNull();
    expect(projectIDFromSessions(null, sessions)).toBeNull();
    expect(projectIDFromSessions('C:\\travail\\fournil', {})).toBeNull();
  });

  it('ignore une conversation sans dossier ou sans projet', () => {
    const partial = {
      a: { id: 'a', projectID: 'fournil' },
      b: { id: 'b', location: { directory: 'C:\\travail\\fournil' } },
    } as unknown as Record<string, SessionInfo>;
    expect(projectIDFromSessions('C:\\travail\\fournil', partial)).toBeNull();
  });
});

describe('SCOPES et isScopeID', () => {
  it('propose le projet courant, puis tous les projets', () => {
    expect(SCOPES.map((scope) => scope.value)).toEqual(['project', 'all']);
    expect(SCOPES.map((scope) => scope.label)).toEqual(['Ce projet', 'Tous les projets']);
    expect(DEFAULT_SCOPE).toBe('project');
  });

  it('refuse une portée inconnue', () => {
    expect(isScopeID('project')).toBe(true);
    expect(isScopeID('all')).toBe(true);
    expect(isScopeID('workspace')).toBe(false);
    expect(isScopeID(null)).toBe(false);
  });
});
