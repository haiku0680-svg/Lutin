import { ShieldQuestion } from 'lucide-react';
import { useId, useState, type KeyboardEvent } from 'react';
import type { PermissionReply, PermissionRequest } from '@/api/types';
import { PERMISSION_KEYS, permissionTitle, replyForKey } from '@/features/composer/permission-text';
import { RequestHeader } from '@/features/composer/request-header';
import { reportReplyFailure } from '@/features/composer/request-reply';
import { isEditableTarget } from '@/lib/hotkeys';
import { useSessionStore } from '@/state/session-store';
import { Kbd } from '@/ui/badge';
import { Button } from '@/ui/button';

interface PermissionCardProps {
  request: PermissionRequest;
  position: number;
  total: number;
}

/**
 * L'agent attend une autorisation avant d'agir : l'action, ce qu'elle vise, et trois
 * réponses. La carte ne prend jamais le focus d'elle-même : une lettre tapée dans le champ
 * au moment où elle apparaît ne doit pas valoir une autorisation.
 */
export function PermissionCard({ request, position, total }: PermissionCardProps) {
  const titleId = useId();
  const [replying, setReplying] = useState<PermissionReply | null>(null);
  const resources = request.resources.filter((resource) => resource.trim().length > 0);
  const patterns = (request.save ?? []).filter((pattern) => pattern.trim().length > 0);
  const message = request.message?.trim() ?? '';

  const reply = (decision: PermissionReply): void => {
    if (replying !== null) return;
    setReplying(decision);
    useSessionStore
      .getState()
      .replyPermission(request.sessionID, request.id, decision)
      .catch((error: unknown) => reportReplyFailure(request.sessionID, 'Réponse à la demande impossible', error))
      // Une réponse acceptée retire la carte ; refusée, elle redevient utilisable.
      .finally(() => setReplying(null));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return;
    if (isEditableTarget(event.target)) return;
    const decision = replyForKey(event.key);
    if (decision === null) return;
    event.preventDefault();
    reply(decision);
  };

  const button = (decision: PermissionReply, label: string, variant: 'primary' | 'secondary' | 'ghost') => (
    <Button
      variant={variant}
      busy={replying === decision}
      disabled={replying !== null}
      trailing={<Kbd keys={PERMISSION_KEYS[decision]} />}
      aria-keyshortcuts={PERMISSION_KEYS[decision]}
      onClick={() => reply(decision)}
    >
      {label}
    </Button>
  );

  return (
    <section
      className="composer-request"
      data-tone="warn"
      role="group"
      aria-labelledby={titleId}
      // Focusable pour que les raccourcis aient un endroit où s'exercer sans passer par un bouton.
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      <RequestHeader
        icon={<ShieldQuestion />}
        kicker="Autorisation demandée"
        titleId={titleId}
        title={permissionTitle(request.action)}
        position={position}
        total={total}
      />
      {resources.length > 0 ? (
        <ul className="composer-request-resources mono selectable scroll-y" aria-label="Ressources visées">
          {resources.map((resource, index) => (
            <li key={index}>{resource}</li>
          ))}
        </ul>
      ) : null}
      {message.length > 0 ? <p className="composer-request-message selectable">{message}</p> : null}
      <div className="composer-request-actions">
        {button('once', 'Autoriser une fois', 'primary')}
        {button('always', 'Toujours autoriser', 'secondary')}
        {button('reject', 'Refuser', 'ghost')}
      </div>
      {patterns.length > 0 ? (
        <p className="composer-request-note">
          {'«\u00a0Toujours autoriser\u00a0» enregistrera\u00a0: '}
          {patterns.map((pattern, index) => (
            <span key={index}>
              {index > 0 ? ', ' : null}
              <code className="mono selectable">{pattern}</code>
            </span>
          ))}
        </p>
      ) : null}
    </section>
  );
}
