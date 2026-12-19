import { describe, expect, it } from 'vitest';
import type { Project, SessionInfo } from '@/api/types';
import {
  activityTimeLabel,
  busyIndicator,
  deletionWarning,
  projectLabel,
  quotedTitle,
  rowState,
} from '@/features/sessions/session-labels';
import { formatRelativeDay, formatTime } from '@/lib/format';
import type { Activity } from '@/state/session-reducer';

// Dates locales : le découpage en jours suit le fuseau de la machine.
const NOW = new Date(2026, 11, 3, 15, 0).getTime();
const THIS_MORNING = new Date(2026, 11, 3, 9, 5).getTime();
const LAST_NIGHT = new Date(2026, 11, 2, 22, 40).getTime();
const MONDAY = new Date(2026, 10, 30, 11, 0).getTime();
const SEPTEMBER = new Date(2026, 8, 14, 8, 0).getTime();
const TWO_YEARS_AGO = new Date(2024, 8, 24, 8, 0).getTime();

function session(directory: string, projectID = 'prj_fournil'): SessionInfo {
  return {
    id: 'ses_1',
    projectID,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
    location: { directory },
  };
}

function project(id: string, name?: string): Project {
  return { id, canonical: `C:/projets/${id}`, name, time: { created: 0, updated: 0, active: 0 }, sandboxes: [] };
}

const activity = (mood: Activity['mood'], label: string): Activity => ({ mood, label, since: 1 });

describe('moment de la dernière activité', () => {
  it('donne l’heure pour une conversation du jour', () => {
    expect(activityTimeLabel(THIS_MORNING, 'today', NOW)).toBe(formatTime(THIS_MORNING));
  });

  it('donne l’heure, et non « hier », sous l’intitulé « Hier »', () => {
    expect(activityTimeLabel(LAST_NIGHT, 'yesterday', NOW)).toBe(formatTime(LAST_NIGHT));
  });

  it('garde « hier » pour une sous-conversation d’hier rangée sous une racine d’aujourd’hui', () => {
    expect(activityTimeLabel(LAST_NIGHT, 'today', NOW)).toBe('hier');
  });

  it('donne le jour de la semaine, puis la date, pour les plus anciennes', () => {
    expect(activityTimeLabel(MONDAY, 'week', NOW)).toBe('lundi');
    expect(activityTimeLabel(SEPTEMBER, 'older', NOW)).toBe(formatRelativeDay(SEPTEMBER, NOW));
    expect(activityTimeLabel(SEPTEMBER, 'older', NOW)).toMatch(/^14 sept/);
  });

  it('précise l’année d’une date qui n’est pas de cette année', () => {
    expect(activityTimeLabel(SEPTEMBER, 'older', NOW)).not.toContain('2026');
    expect(activityTimeLabel(TWO_YEARS_AGO, 'older', NOW)).toBe(`${formatRelativeDay(TWO_YEARS_AGO, NOW)} 2024`);
    expect(activityTimeLabel(TWO_YEARS_AGO, 'older', NOW)).toMatch(/^24 sept\. 2024$/);
  });

  it('ne précise pas l’année pour un jour de la semaine écoulée, même à cheval sur deux années', () => {
    const newYear = new Date(2027, 0, 2, 10, 0).getTime();
    const lastDays = new Date(2026, 11, 30, 18, 0).getTime();
    expect(activityTimeLabel(lastDays, 'week', newYear)).toBe('mercredi');
  });
});

describe('nom du projet', () => {
  it('prend le nom donné au projet quand il y en a un', () => {
    expect(projectLabel(session('C:\\projets\\fournil'), [project('prj_moulin', 'Moulin'), project('prj_fournil', 'Le Fournil')])).toBe('Le Fournil');
  });

  it('se rabat sur le nom du dossier de la conversation', () => {
    expect(projectLabel(session('C:\\projets\\fournil'), [project('prj_fournil')])).toBe('fournil');
    expect(projectLabel(session('/home/moi/projets/moulin/'), [])).toBe('moulin');
    expect(projectLabel(session('C:\\projets\\fournil'), [project('prj_fournil', '   ')])).toBe('fournil');
  });
});

describe('indicateur d’une conversation occupée', () => {
  it('reprend le verbe et l’allure de l’activité en cours', () => {
    expect(busyIndicator(activity('thinking', 'réfléchit'))).toEqual({ mode: 'scan', tone: 'think', label: 'réfléchit' });
    expect(busyIndicator(activity('writing', 'écrit'))).toEqual({ mode: 'scan', tone: 'accent', label: 'écrit' });
    expect(busyIndicator(activity('working', 'lit un fichier'))).toEqual({ mode: 'scan', tone: 'info', label: 'lit un fichier' });
  });

  it('signale une nouvelle tentative sur le ton de l’attente', () => {
    expect(busyIndicator(activity('waiting', 'nouvelle tentative'))).toEqual({ mode: 'pulse', tone: 'warn', label: 'nouvelle tentative' });
  });

  it('reste en mouvement, avec un verbe neutre, quand l’activité connue n’en est pas une', () => {
    const neutral = { mode: 'scan', tone: 'accent', label: 'travaille' };
    expect(busyIndicator(activity('idle', ''))).toEqual(neutral);
    expect(busyIndicator(activity('done', 'a terminé'))).toEqual(neutral);
    expect(busyIndicator(activity('error', 'a rencontré une erreur'))).toEqual(neutral);
    expect(busyIndicator(activity('sleeping', ''))).toEqual(neutral);
  });
});

describe('titre cité dans une phrase', () => {
  it('met le titre entre guillemets, avec des espaces insécables', () => {
    expect(quotedTitle('Refonte des remises')).toBe('«\u00a0Refonte des remises\u00a0»');
  });

  it('abrège un titre très long', () => {
    const quoted = quotedTitle('comparer trois stratégies '.repeat(10));
    expect(quoted.endsWith('…\u00a0»')).toBe(true);
    expect([...quoted].length).toBeLessThanOrEqual(84);
    expect(quoted).not.toContain(' …');
  });

  it('ne coupe pas un caractère en deux', () => {
    const quoted = quotedTitle('\u{1f950}'.repeat(100));
    expect(quoted).toBe(`«\u00a0${'\u{1f950}'.repeat(79)}…\u00a0»`);
  });
});

describe('avertissement de suppression', () => {
  it('nomme la conversation et dit que c’est définitif', () => {
    expect(deletionWarning('Export CSV', 0)).toBe(
      '«\u00a0Export CSV\u00a0» sera supprimée définitivement. Cette action est irréversible.',
    );
  });

  it('annonce les sous-conversations emportées, au singulier comme au pluriel', () => {
    expect(deletionWarning('Export CSV', 1)).toContain('définitivement, avec sa sous-conversation.');
    expect(deletionWarning('Export CSV', 3)).toContain('définitivement, avec ses 3 sous-conversations.');
  });
});

describe('état affiché d’une ligne', () => {
  it('fait passer la question en suspens avant tout', () => {
    expect(rowState({ waiting: true, busy: true, unread: true })).toBe('waiting');
  });

  it('fait passer le travail en cours avant la nouveauté', () => {
    expect(rowState({ waiting: false, busy: true, unread: true })).toBe('busy');
  });

  it('signale la nouveauté quand rien ne se passe', () => {
    expect(rowState({ waiting: false, busy: false, unread: true })).toBe('unread');
    expect(rowState({ waiting: false, busy: false, unread: false })).toBe('idle');
  });
});
