import { RotateCw, TriangleAlert } from 'lucide-react';
import { Button } from '@/ui/button';

interface RefreshNoticeProps {
  /** Message technique de l'échec. */
  message: string;
  onRetry: () => void;
}

/**
 * Bandeau affiché quand une actualisation échoue alors que des chiffres sont à l'écran :
 * on les garde (ils restent justes à leur heure), on prévient, on propose de réessayer.
 */
export function RefreshNotice({ message, onRetry }: RefreshNoticeProps) {
  return (
    <div className="dash-notice" role="alert">
      <TriangleAlert aria-hidden="true" />
      <p className="dash-notice-text">
        <strong>Actualisation impossible</strong>
        <span className="dash-notice-detail selectable">{message}</span>
      </p>
      <Button size="sm" icon={<RotateCw />} onClick={onRetry}>
        Réessayer
      </Button>
    </div>
  );
}
