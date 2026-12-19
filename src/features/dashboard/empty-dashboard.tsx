import { SquarePen } from 'lucide-react';
import type { EmptyAdvice } from '@/features/dashboard/empty-advice';
import { startNewConversation } from '@/state/actions';
import { Button } from '@/ui/button';
import { EmptyState } from '@/ui/states';

interface EmptyDashboardProps {
  advice: EmptyAdvice;
  onWidenPeriod: () => void;
  onWidenScope: () => void;
}

/** Rien à compter : le lutin dort, et l'on propose de quoi le réveiller. */
export function EmptyDashboard({ advice, onWidenPeriod, onWidenScope }: EmptyDashboardProps) {
  return (
    <div className="dash-state grid-dots">
      <EmptyState
        mood="sleeping"
        title={advice.title}
        description={advice.description}
        action={
          <div className="dash-state-actions">
            <Button variant="primary" icon={<SquarePen />} onClick={startNewConversation}>
              Nouvelle conversation
            </Button>
            {advice.widen === 'period' ? <Button onClick={onWidenPeriod}>Voir tout l’historique</Button> : null}
            {advice.widen === 'scope' ? <Button onClick={onWidenScope}>Voir tous les projets</Button> : null}
          </div>
        }
      />
    </div>
  );
}
