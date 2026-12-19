import { RotateCw } from 'lucide-react';
import type { RetryBlock } from '@/features/chat/timeline';
import { textField } from '@/features/chat/tool-fields';
import { Scanner } from '@/features/lutin/scanner';
import { formatDuration, formatInteger } from '@/lib/format';
import { useNow } from '@/lib/use-now';

interface RetryNoticeProps {
  block: RetryBlock;
}

/**
 * Nouvel essai après une erreur passagère du fournisseur (surcharge, limite de débit) :
 * « Nouvel essai n° 2 dans 8 s », avec la raison en dessous. Ce n'est pas un échec, l'agent
 * s'en occupe : le ton est celui d'un avertissement, pas d'une erreur.
 */
export function RetryNotice({ block }: RetryNoticeProps) {
  const now = useNow(1000, block.live);
  const remaining = Math.max(0, block.at - now);
  const attempt = `Nouvel essai n°\u00a0${formatInteger(block.attempt)}`;
  // Arrondi à la seconde supérieure : « dans 0 s » alors qu'il reste une demi-seconde serait faux.
  const title = !block.live
    ? `${attempt} abandonné`
    : remaining > 0
      ? `${attempt} dans ${formatDuration(Math.ceil(remaining / 1000) * 1000)}`
      : `${attempt} en cours…`;
  const reason = textField(block.error, 'message')?.trim();

  return (
    <div className="thread-retry" data-anchor={block.key} data-live={block.live || undefined}>
      <RotateCw className="thread-retry-icon" aria-hidden="true" />
      <div className="thread-retry-main">
        <p className="thread-retry-title num">{title}</p>
        {reason ? <p className="thread-retry-reason selectable">{reason}</p> : null}
      </div>
      {block.live ? <Scanner size="sm" mode="pulse" tone="warn" /> : null}
    </div>
  );
}
