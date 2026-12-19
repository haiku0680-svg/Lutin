import type { ReactNode } from 'react';
import { cx } from '@/lib/cx';
import { PanelHeader } from '@/ui/states';

interface DashboardCardProps {
  title: string;
  /** Précision après le titre : le total ou l'étendue de ce que montre la carte. */
  meta?: ReactNode;
  /** Réglages de la carte, alignés à droite de l'en-tête. */
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** Une carte du tableau de bord : surface bordée, en-tête de panneau, contenu. */
export function DashboardCard({ title, meta, actions, className, children }: DashboardCardProps) {
  return (
    <section className={cx('dash-card', className)} aria-label={title}>
      <PanelHeader title={title} meta={meta} actions={actions} />
      {children}
    </section>
  );
}
