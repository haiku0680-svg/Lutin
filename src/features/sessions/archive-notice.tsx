import { Undo2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, IconButton } from '@/ui/button';

/** Temps laissé pour se raviser, tant que l'avis n'est ni survolé ni atteint au clavier. */
const VISIBLE_MS = 12_000;

interface ArchiveNoticeProps {
  /** Titre de la conversation qui vient d'être archivée. */
  title: string;
  /** Le rétablissement est en cours. */
  restoring: boolean;
  onRestore: () => void;
  onDismiss: () => void;
}

/**
 * Avis affiché au pied de la liste après un archivage, avec de quoi l'annuler : rien
 * d'autre dans l'app ne permet de retrouver une conversation archivée.
 */
export function ArchiveNotice({ title, restoring, onRestore, onDismiss }: ArchiveNoticeProps) {
  // L'avis ne disparaît pas sous le pointeur, ni pendant qu'on s'y trouve au clavier.
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const held = hovered || focused || restoring;

  useEffect(() => {
    if (held) return undefined;
    const timer = setTimeout(onDismiss, VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [held, onDismiss]);

  return (
    <div
      className="sessions-notice"
      role="status"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <p className="sessions-notice-text">
        <span className="sessions-notice-lead">Conversation archivée</span>
        <span className="sessions-notice-title truncate">{title}</span>
      </p>
      <Button size="sm" icon={<Undo2 aria-hidden="true" />} busy={restoring} onClick={onRestore}>
        Annuler
      </Button>
      <IconButton label="Fermer" size="sm" disabled={restoring} onClick={onDismiss}>
        <X />
      </IconButton>
    </div>
  );
}
