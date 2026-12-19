import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type { SessionStats } from '@/api/types';
import { ActivityCard } from '@/features/dashboard/activity-card';
import { calendarStart, CALENDAR_WEEKS, streaks } from '@/features/dashboard/activity-grid';
import { formatPeriodRange } from '@/features/dashboard/dashboard-format';
import { DashboardHeader } from '@/features/dashboard/dashboard-header';
import { resolveScreen, screenAnnouncement } from '@/features/dashboard/dashboard-screen';
import { DashboardSkeleton } from '@/features/dashboard/dashboard-skeleton';
import { localDayKey, localMidnight } from '@/features/dashboard/day-key';
import { EmptyDashboard } from '@/features/dashboard/empty-dashboard';
import { buildKpis } from '@/features/dashboard/kpi';
import { KpiBand } from '@/features/dashboard/kpi-band';
import { ModelCard } from '@/features/dashboard/model-card';
import { DEFAULT_PERIOD, isPeriodID, PERIODS, periodStart, type PeriodID } from '@/features/dashboard/period';
import {
  DEFAULT_SCOPE,
  isScopeID,
  projectIDFromSessions,
  resolveProjectID,
  type ScopeID,
} from '@/features/dashboard/project-scope';
import { RefreshNotice } from '@/features/dashboard/refresh-notice';
import { TokenCard } from '@/features/dashboard/token-card';
import { ToolCard } from '@/features/dashboard/tool-card';
import { useStats } from '@/features/dashboard/use-stats';
import { plural } from '@/lib/format';
import { basename } from '@/lib/path';
import { loadPreference, savePreference } from '@/lib/storage';
import { useNow } from '@/lib/use-now';
import { useAppStore } from '@/state/app-store';
import { onServerEvent } from '@/state/event-bus';
import { useSessionStore } from '@/state/session-store';
import { ErrorState } from '@/ui/states';
import '@/features/dashboard/dashboard.css';

/** La fin d'un tour de l'agent change les chiffres : le tableau de bord se recompte. */
const TURN_ENDED = [
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
] as const;
/** Laisse au serveur le temps d'enregistrer le tour, et regroupe les fins de tour rapprochées. */
const REFRESH_DELAY_MS = 1200;
/** L'heure sert seulement à savoir quel jour on est : une lecture par minute suffit. */
const CLOCK_INTERVAL_MS = 60_000;

const PERIOD_PREFERENCE = 'dashboard.period';
const SCOPE_PREFERENCE = 'dashboard.scope';
const ALL_PROJECTS = 'Tous les projets';

/**
 * Tableau de bord : ce que l'agent a consommé et produit, sur une période et pour un
 * projet ou pour tous. Deux requêtes l'alimentent : les chiffres de la période choisie, et
 * l'activité de l'année écoulée pour le calendrier (qui ne dépend pas de la période).
 */
export function DashboardView() {
  const titleID = useId();
  const directory = useAppStore((state) => state.directory);
  const projects = useAppStore((state) => state.projects);
  const sessionProjectID = useSessionStore((state) => projectIDFromSessions(directory, state.sessions));
  const projectID = useMemo(
    () => resolveProjectID(directory, projects, sessionProjectID),
    [directory, projects, sessionProjectID],
  );

  const [period, setPeriod] = useState<PeriodID>(() => loadPreference(PERIOD_PREFERENCE, DEFAULT_PERIOD, isPeriodID));
  const [scopeChoice, setScopeChoice] = useState<ScopeID>(() =>
    loadPreference(SCOPE_PREFERENCE, DEFAULT_SCOPE, isScopeID),
  );
  // Sans dossier ouvert il n'y a pas de « ce projet » : seule la vue d'ensemble a un sens.
  const scope: ScopeID = directory ? scopeChoice : 'all';

  const today = localDayKey(useNow(CLOCK_INTERVAL_MS));
  const start = periodStart(period, today);
  const windowStart = calendarStart(today, CALENDAR_WEEKS);

  // Le serveur filtre par identifiant de projet. Si la liste des projets ne dit pas encore
  // à qui appartient le dossier, on la relit une fois avant de conclure qu'il est inconnu.
  const [lookedUp, setLookedUp] = useState<string | null>(null);
  const resolving = scope === 'project' && directory !== null && projectID === null && lookedUp !== directory;
  useEffect(() => {
    if (!resolving) return undefined;
    let cancelled = false;
    // `loadProjects` ne lève pas : en cas d'échec, la liste reste telle quelle et le
    // dossier est traité comme inconnu.
    void useAppStore
      .getState()
      .loadProjects()
      .finally(() => {
        if (!cancelled) setLookedUp(directory);
      });
    return () => {
      cancelled = true;
    };
  }, [resolving, directory]);

  // `null` : portée « ce projet » sans projet connu. Rien n'est alors demandé, car une
  // requête sans filtre renverrait les chiffres de tous les projets sous une fausse étiquette.
  const target = scope === 'all' ? 'all' : projectID === null ? null : `project:${projectID}`;
  const project = scope === 'project' && projectID !== null ? projectID : undefined;

  const stats = useStats(
    target === null
      ? null
      : {
          key: `period|${target}|${period}|${today}`,
          from: start === null ? undefined : localMidnight(start),
          project,
        },
  );
  const calendar = useStats(
    target === null ? null : { key: `calendar|${target}|${today}`, from: localMidnight(windowStart), project },
  );

  const reloadStats = stats.reload;
  const reloadCalendar = calendar.reload;
  const refresh = useCallback(() => {
    reloadStats();
    reloadCalendar();
  }, [reloadStats, reloadCalendar]);

  useEffect(() => {
    let timer: number | undefined;
    const unsubscribe = onServerEvent(TURN_ENDED, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, REFRESH_DELAY_MS);
    });
    return () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, [refresh]);

  const choosePeriod = (next: PeriodID): void => {
    setPeriod(next);
    savePreference(PERIOD_PREFERENCE, next);
  };
  const chooseScope = (next: ScopeID): void => {
    setScopeChoice(next);
    savePreference(SCOPE_PREFERENCE, next);
  };

  const screen = resolveScreen({ resolving, view: stats, period, scope });
  const data = screen.kind === 'ready' ? screen.stats : null;
  // Tant que l'une des deux réponses appartient à la demande précédente, tout le contenu
  // est signalé comme périmé : des chiffres frais à côté d'un calendrier d'un autre projet
  // se liraient comme un tout cohérent.
  const stale = screen.kind === 'ready' && (screen.stale || calendar.stale);

  const calendarActivity = calendar.stats?.activity ?? null;
  const currentStreaks = useMemo(
    () => (calendarActivity ? streaks(calendarActivity, today, windowStart) : null),
    [calendarActivity, today, windowStart],
  );
  const kpis = useMemo(
    () => (data ? buildKpis(data, { period, streaks: currentStreaks }) : []),
    [data, period, currentStreaks],
  );

  const scopeLabel = scope === 'project' && directory ? basename(directory) : ALL_PROJECTS;
  const rangeLabel = formatPeriodRange(start, today, data && !stale ? data.activity[0]?.date : undefined);
  const periodLabel = PERIODS.find((option) => option.value === period)?.label ?? '';
  const describe = (current: SessionStats): string =>
    `${periodLabel}, ${scopeLabel} : ${plural(current.sessions, 'conversation')}, ${plural(current.steps, 'étape')}`;

  // Une actualisation ratée alors que des chiffres restent affichés : on prévient sans les retirer.
  const refreshError = data ? (stats.error ?? (calendarActivity ? calendar.error : null)) : null;

  return (
    <section className="dash scroll-y" aria-labelledby={titleID}>
      <div className="dash-inner">
        <DashboardHeader
          titleID={titleID}
          scopeLabel={scopeLabel}
          scopeTitle={scope === 'project' && directory ? directory : undefined}
          rangeLabel={rangeLabel}
          period={period}
          onPeriodChange={choosePeriod}
          scope={directory ? scope : null}
          onScopeChange={chooseScope}
          refreshing={data !== null && (stats.refreshing || calendar.refreshing)}
          loadedAt={data !== null && !stale ? stats.loadedAt : null}
          onRefresh={refresh}
        />

        <p className="sr-only" role="status">
          {screenAnnouncement(screen, describe)}
        </p>

        {screen.kind === 'loading' ? <DashboardSkeleton /> : null}

        {screen.kind === 'error' ? (
          <div className="dash-state grid-dots">
            <ErrorState title="Impossible de charger les statistiques" message={screen.message} onRetry={refresh} />
          </div>
        ) : null}

        {screen.kind === 'empty' ? (
          <EmptyDashboard
            advice={screen.advice}
            onWidenPeriod={() => choosePeriod('all')}
            onWidenScope={() => chooseScope('all')}
          />
        ) : null}

        {data ? (
          <>
            {refreshError !== null ? <RefreshNotice message={refreshError} onRetry={refresh} /> : null}
            <div className="dash-content" data-stale={stale || undefined} aria-busy={stale || undefined}>
              <KpiBand kpis={kpis} />
              <ActivityCard
                activity={calendarActivity}
                error={calendar.error}
                onRetry={reloadCalendar}
                today={today}
                periodStart={start}
              />
              <TokenCard tokens={data.tokens} />
              <div className="dash-pair">
                <ModelCard models={data.models} />
                <ToolCard tools={data.tools} />
              </div>
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
