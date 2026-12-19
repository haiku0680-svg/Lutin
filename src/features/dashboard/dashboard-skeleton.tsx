const KPI_TILES = ['cost', 'tokens', 'sessions', 'prompts', 'steps', 'activeDays', 'streak'] as const;
const TABLE_ROWS = [0, 1, 2, 3, 4] as const;

function SkeletonTable() {
  return (
    <div className="dash-card">
      <div className="dash-skel-header">
        <span className="dash-bone" data-bone="label" />
      </div>
      <div className="dash-skel-rows">
        {TABLE_ROWS.map((row) => (
          <span key={row} className="dash-bone" data-bone="row" />
        ))}
      </div>
    </div>
  );
}

/**
 * Squelette du tableau de bord pendant le premier chargement : la mise en page finale,
 * dessinée en blocs de pixels. Décoratif : l'attente est annoncée par la région d'état de la vue.
 */
export function DashboardSkeleton() {
  return (
    <div className="dash-content dash-skeleton" aria-hidden="true">
      <div className="dash-kpis">
        {KPI_TILES.map((tile) => (
          <div key={tile} className="dash-kpi" data-kpi={tile}>
            <span className="dash-bone" data-bone="label" />
            <span className="dash-bone" data-bone="value" />
            <span className="dash-bone" data-bone="hint" />
          </div>
        ))}
      </div>

      <div className="dash-card">
        <div className="dash-skel-header">
          <span className="dash-bone" data-bone="label" />
        </div>
        <div className="dash-card-body">
          <div className="dash-cal-skeleton" />
        </div>
      </div>

      <div className="dash-card">
        <div className="dash-skel-header">
          <span className="dash-bone" data-bone="label" />
        </div>
        <div className="dash-card-body">
          <span className="dash-bone" data-bone="bar" />
        </div>
      </div>

      <div className="dash-pair">
        <SkeletonTable />
        <SkeletonTable />
      </div>
    </div>
  );
}
