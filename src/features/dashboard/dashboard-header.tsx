import { RotateCw } from 'lucide-react';
import { PERIODS, type PeriodID } from '@/features/dashboard/period';
import { SCOPES, type ScopeID } from '@/features/dashboard/project-scope';
import { Scanner } from '@/features/lutin/scanner';
import { formatTime } from '@/lib/format';
import { IconButton } from '@/ui/button';
import { Segmented } from '@/ui/tabs';

interface DashboardHeaderProps {
  /** Identifiant du titre, pour nommer la région du tableau de bord. */
  titleID: string;
  /** Ce que couvrent les chiffres : « fournil » ou « Tous les projets ». */
  scopeLabel: string;
  /** Chemin complet du projet, en infobulle. */
  scopeTitle?: string;
  /** Étendue dans le temps : « du 4 nov. au 3 déc. 2026 ». */
  rangeLabel: string;
  period: PeriodID;
  onPeriodChange: (period: PeriodID) => void;
  /** `null` : aucun dossier n'est ouvert, il n'y a pas de portée à choisir. */
  scope: ScopeID | null;
  onScopeChange: (scope: ScopeID) => void;
  /** Une requête est en cours alors que des chiffres sont déjà affichés. */
  refreshing: boolean;
  /** Heure de réception des chiffres affichés. */
  loadedAt: number | null;
  onRefresh: () => void;
}

/** En-tête du tableau de bord : ce qu'on regarde, sur quelle période, et de quand datent les chiffres. */
export function DashboardHeader({
  titleID,
  scopeLabel,
  scopeTitle,
  rangeLabel,
  period,
  onPeriodChange,
  scope,
  onScopeChange,
  refreshing,
  loadedAt,
  onRefresh,
}: DashboardHeaderProps) {
  return (
    <header className="dash-header">
      <div className="dash-heading">
        <h1 id={titleID} className="dash-title">
          Tableau de bord
        </h1>
        <p className="dash-subtitle">
          <span className="dash-subtitle-scope truncate" title={scopeTitle}>
            {scopeLabel}
          </span>
          <span className="dash-subtitle-range">{rangeLabel}</span>
        </p>
      </div>

      <div className="dash-controls">
        <Segmented options={PERIODS} value={period} onChange={onPeriodChange} label="Période" />
        {scope ? <Segmented options={SCOPES} value={scope} onChange={onScopeChange} label="Portée" /> : null}
        <div className="dash-refresh">
          {refreshing ? (
            <Scanner size="sm" />
          ) : loadedAt !== null ? (
            <span className="dash-updated num">Actualisé à {formatTime(loadedAt)}</span>
          ) : null}
          <IconButton label="Actualiser" onClick={onRefresh}>
            <RotateCw />
          </IconButton>
        </div>
      </div>
    </header>
  );
}
