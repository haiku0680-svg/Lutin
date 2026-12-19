import { useEffect, useMemo, useRef } from 'react';
import type { SessionID } from '@/api/types';
import { FormCard } from '@/features/composer/form-card';
import { PermissionCard } from '@/features/composer/permission-card';
import { pendingRequests, requestAnnouncement } from '@/features/composer/request-queue';
import { useSessionStore } from '@/state/session-store';

interface RequestPanelProps {
  sessionID: SessionID;
}

/**
 * Ce que l'agent attend de l'utilisateur, au-dessus du champ : une demande à la fois, la
 * suivante prenant sa place dès qu'on a répondu.
 */
export function RequestPanel({ sessionID }: RequestPanelProps) {
  const permissions = useSessionStore((state) => state.permissions[sessionID]);
  const forms = useSessionStore((state) => state.forms[sessionID]);
  const queue = useMemo(() => pendingRequests(permissions, forms), [permissions, forms]);
  const current = queue[0];
  const currentKey = current ? `${current.kind}:${current.kind === 'permission' ? current.request.id : current.form.id}` : null;

  // Une carte à laquelle on vient de répondre quitte l'écran avec le focus qu'elle tenait,
  // qui retomberait sur la page entière. On le rend au champ de saisie plutôt qu'à la carte
  // suivante : une touche pressée deux fois ne doit pas répondre à une demande pas encore lue.
  const rootRef = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);
  useEffect(() => {
    if (!hadFocus.current) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) return;
    hadFocus.current = false;
    rootRef.current?.closest('.composer')?.querySelector<HTMLTextAreaElement>('.composer-input')?.focus();
  }, [currentKey]);

  return (
    <div
      ref={rootRef}
      className="composer-requests"
      onFocus={() => {
        hadFocus.current = true;
      }}
      // Sans destination connue (la carte disparaît avec son bouton), le focus reste « à nous ».
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && !event.currentTarget.contains(next)) hadFocus.current = false;
      }}
    >
      {/* La clé est la demande : chaque carte repart d'un état neuf (saisies, envoi en cours). */}
      {current?.kind === 'permission' ? (
        <PermissionCard key={current.request.id} request={current.request} position={1} total={queue.length} />
      ) : null}
      {current?.kind === 'form' ? (
        <FormCard key={current.form.id} form={current.form} position={1} total={queue.length} />
      ) : null}
      {/* Annonce brève plutôt qu'une carte entière en zone vivante, qui serait lue de bout en bout. */}
      <p className="sr-only" role="status">
        {requestAnnouncement(current, queue.length)}
      </p>
    </div>
  );
}
