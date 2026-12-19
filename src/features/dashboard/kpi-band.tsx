import { useId } from 'react';
import { pixelSpacing } from '@/features/dashboard/dashboard-format';
import type { Kpi } from '@/features/dashboard/kpi';

interface KpiBandProps {
  kpis: readonly Kpi[];
}

/** Les chiffres clés : une rangée de tuiles, le chiffre en grand, sa précision dessous. */
export function KpiBand({ kpis }: KpiBandProps) {
  const titleID = useId();
  return (
    <section aria-labelledby={titleID}>
      <h2 id={titleID} className="sr-only">
        Chiffres clés
      </h2>
      <dl className="dash-kpis">
        {kpis.map((kpi) => (
          <div key={kpi.id} className="dash-kpi" data-kpi={kpi.id} title={kpi.help}>
            <dt className="label">{kpi.label}</dt>
            <dd className="dash-kpi-value pixel num">{pixelSpacing(kpi.value)}</dd>
            <dd className="dash-kpi-hint">{kpi.hint}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
