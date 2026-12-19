import { Bot, File, X } from 'lucide-react';
import { attachmentKey, type Attachment } from '@/features/composer/mentions';
import { basename, dirname } from '@/lib/path';

interface AttachmentChipsProps {
  /** Pièces jointes dont la mention figure dans le texte, dans l'ordre du texte. */
  attachments: readonly Attachment[];
  /** Retirer une pièce jointe, c'est retirer sa mention du message. */
  onRemove: (attachment: Attachment) => void;
  disabled?: boolean;
}

/** Ce qui partira avec le message : les fichiers et sous-agents mentionnés, un par pastille. */
export function AttachmentChips({ attachments, onRemove, disabled = false }: AttachmentChipsProps) {
  if (attachments.length === 0) return null;
  return (
    <ul className="composer-chips" aria-label="Pièces jointes">
      {attachments.map((attachment) => {
        const isFile = attachment.kind === 'file';
        const full = isFile ? attachment.path : attachment.agent;
        const folder = isFile ? dirname(attachment.path) : '';
        const name = isFile ? basename(attachment.path) : attachment.agent;
        return (
          <li key={attachmentKey(attachment)} className="composer-chip" data-kind={attachment.kind} title={full}>
            <span className="composer-chip-icon" aria-hidden="true">
              {isFile ? <File /> : <Bot />}
            </span>
            {isFile ? null : <span className="sr-only">Agent </span>}
            {/* Le dossier cède la place en premier : c'est le nom du fichier qu'on doit pouvoir lire. */}
            {folder ? <span className="composer-chip-folder">{folder}</span> : null}
            <span className="composer-chip-name">{folder ? `/${name}` : name}</span>
            <button
              type="button"
              className="composer-chip-remove"
              aria-label={`Retirer ${full}`}
              disabled={disabled}
              onClick={() => onRemove(attachment)}
            >
              <X aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
