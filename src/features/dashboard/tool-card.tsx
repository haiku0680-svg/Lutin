import { ChevronDown, ChevronUp } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import type { StatsTools } from '@/api/types';
import { DashboardCard } from '@/features/dashboard/dashboard-card';
import { formatShare } from '@/features/dashboard/dashboard-format';
import { toolReport, type ToolRow } from '@/features/dashboard/tool-usage';
import { formatDuration, formatInteger, plural } from '@/lib/format';
import { Button } from '@/ui/button';

interface ToolCardProps {
  tools: StatsTools;
}

/** Au-delà, la liste est repliée : les outils les plus appelés disent l'essentiel. */
const COLLAPSED_ROWS = 8;

/** Détail d'une ligne, en infobulle : ce que la petite barre ne peut pas chiffrer. */
function outcomeTitle(row: ToolRow): string {
  const parts = [plural(row.succeeded, 'réussite'), plural(row.failed, 'échec')];
  if (row.unfinished > 0) parts.push(plural(row.unfinished, 'inachevé'));
  return parts.join(', ');
}

/**
 * Carte « Outils » : les outils les plus appelés et leur fiabilité. La couleur d'erreur
 * n'apparaît que là où il y a eu des échecs.
 */
export function ToolCard({ tools }: ToolCardProps) {
  const tableID = useId();
  const report = useMemo(() => toolReport(tools), [tools]);
  const [expanded, setExpanded] = useState(false);

  const { rows, totals } = report;
  const collapsible = rows.length > COLLAPSED_ROWS + 1;
  const shown = collapsible && !expanded ? rows.slice(0, COLLAPSED_ROWS) : rows;
  const meta =
    totals.calls > 0 ? `${plural(totals.calls, 'appel')} · ${formatShare(report.successRate)} réussis` : undefined;

  return (
    <DashboardCard title="Outils" meta={meta}>
      {rows.length === 0 ? (
        <p className="dash-none">
          {totals.calls > 0
            ? 'Le serveur ne donne pas le détail par outil pour cette période'
            : 'Aucun outil appelé sur la période'}
        </p>
      ) : (
        <>
          <table id={tableID} className="dash-table dash-tools">
            <thead>
              <tr>
                <th scope="col">Outil</th>
                <th scope="col" className="dash-col-num">
                  Appels
                </th>
                <th scope="col">Réussite</th>
                <th scope="col" className="dash-col-num">
                  Échecs
                </th>
                <th scope="col" className="dash-col-num">
                  Durée médiane
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.name}>
                  <th scope="row">
                    <span className="dash-tool-name truncate" title={row.name}>
                      {row.name}
                    </span>
                  </th>
                  <td className="dash-col-num num">{formatInteger(row.calls)}</td>
                  <td title={outcomeTitle(row)}>
                    <span className="dash-rate">
                      <span className="dash-rate-bar" aria-hidden="true">
                        {row.succeeded > 0 ? <span data-outcome="succeeded" style={{ flexGrow: row.succeeded }} /> : null}
                        {row.failed > 0 ? <span data-outcome="failed" style={{ flexGrow: row.failed }} /> : null}
                        {row.unfinished > 0 ? (
                          <span data-outcome="unfinished" style={{ flexGrow: row.unfinished }} />
                        ) : null}
                      </span>
                      <span className="dash-rate-value num">{formatShare(row.successRate)}</span>
                    </span>
                  </td>
                  <td className="dash-col-num num" data-zero={row.failed === 0 || undefined} data-failed={row.failed > 0 || undefined}>
                    {formatInteger(row.failed)}
                  </td>
                  <td className="dash-col-num num" data-zero={row.durationP50 === null || undefined}>
                    {row.durationP50 === null ? '—' : formatDuration(row.durationP50)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {collapsible ? (
            <div className="dash-more">
              <Button
                variant="ghost"
                size="sm"
                icon={expanded ? <ChevronUp /> : <ChevronDown />}
                aria-expanded={expanded}
                aria-controls={tableID}
                onClick={() => setExpanded((value) => !value)}
              >
                {expanded ? 'Réduire la liste' : `Afficher les ${formatInteger(rows.length - shown.length)} autres`}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </DashboardCard>
  );
}
