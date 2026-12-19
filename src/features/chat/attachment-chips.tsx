import { Paperclip } from 'lucide-react';
import type { FileAttachment } from '@/api/types';
import { attachmentLabel } from '@/features/chat/attachment-label';
import { FileLink } from '@/features/chat/file-link';

interface AttachmentChipsProps {
  files: readonly FileAttachment[];
}

/**
 * Pièces jointes d'un message : un nom et un type chacune. Un fichier venu du disque
 * s'ouvre d'un clic ; le contenu lui-même n'est jamais montré ici.
 */
export function AttachmentChips({ files }: AttachmentChipsProps) {
  if (files.length === 0) return null;
  return (
    <ul className="thread-chips" aria-label="Pièces jointes">
      {files.map((file, index) => {
        const label = attachmentLabel(file);
        return (
          <li key={index} className="thread-chip" title={typeof file.description === 'string' ? file.description : undefined}>
            <Paperclip aria-hidden="true" />
            {label.path !== null ? (
              <FileLink path={label.path} label={label.name} />
            ) : (
              <span className="thread-chip-name">{label.name}</span>
            )}
            {label.kind !== null ? <span className="thread-chip-kind">{label.kind}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}
