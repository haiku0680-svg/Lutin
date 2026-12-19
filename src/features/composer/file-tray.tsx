import { File, Folder, X } from 'lucide-react';
import { formatSize, type AttachedFile } from '@/features/composer/file-attachments';

interface FileTrayProps {
  files: readonly AttachedFile[];
  onRemove: (file: AttachedFile) => void;
  disabled?: boolean;
}

const KIND_LABELS: Record<AttachedFile['kind'], string> = { image: 'Image', file: 'Fichier', directory: 'Dossier' };

/** Fichiers glissés, collés ou choisis : vignette pour une image, nom et taille sinon. */
export function FileTray({ files, onRemove, disabled = false }: FileTrayProps) {
  if (files.length === 0) return null;
  return (
    <ul className="composer-files" aria-label="Fichiers joints">
      {files.map((file) => {
        const size = file.size !== null ? formatSize(file.size) : '';
        // Le fichier ne voyagera pas dans le message : on le dit, pour que l'envoi ne surprenne pas.
        const detail = file.kind === 'directory' ? 'dossier' : file.byPath === true ? `${size} · par chemin` : size;
        return (
          <li key={file.uri} className="composer-file" data-kind={file.kind} title={file.path ?? file.name}>
            {file.preview !== null ? (
              <img className="composer-file-thumb" src={file.preview} alt="" draggable={false} />
            ) : (
              <span className="composer-file-icon" aria-hidden="true">
                {file.kind === 'directory' ? <Folder /> : <File />}
              </span>
            )}
            <span className="composer-file-text">
              <span className="sr-only">{KIND_LABELS[file.kind]} </span>
              <span className="composer-file-name">{file.name}</span>
              {detail ? <span className="composer-file-size">{detail}</span> : null}
            </span>
            <button
              type="button"
              className="composer-file-remove"
              aria-label={`Retirer ${file.name}`}
              title={`Retirer ${file.name}`}
              disabled={disabled}
              onClick={() => onRemove(file)}
            >
              <X aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
