import { FileIcon } from '@/features/files/file-icon';
import { describeFileType } from '@/features/files/file-kind';
import { MAX_IMAGE_BYTES } from '@/features/files/load-preview';
import { formatBytes, formatInteger } from '@/lib/format';
import { basename } from '@/lib/path';

interface FileInfoProps {
  path: string;
  /** Pourquoi le contenu n'est pas montré. */
  reason: 'binary' | 'too-large';
  /** Taille en octets ; `null` si le serveur ne l'a pas donnée. */
  size: number | null;
}

/** Taille lisible, suivie du compte exact quand il apporte quelque chose : « 2,3 Mo (2 411 724 octets) ». */
function describeSize(size: number | null): string {
  if (size === null) return 'Inconnue';
  return size < 1024 ? formatBytes(size) : `${formatBytes(size)} (${formatInteger(size)} octets)`;
}

/** Fiche d'un fichier dont le contenu ne peut pas être montré : ce qu'il est, ce qu'il pèse. */
export function FileInfo({ path, reason, size }: FileInfoProps) {
  return (
    <div className="files-info-wrap scroll-y">
      <section className="files-info notch" aria-label="Informations sur le fichier">
        <header className="files-info-head">
          <FileIcon path={path} type="file" />
          <h3 className="files-info-name truncate">{basename(path)}</h3>
        </header>
        <p className="files-info-reason">
          {reason === 'binary'
            ? 'Fichier binaire : son contenu ne peut pas être affiché ici'
            : `Image de plus de ${formatBytes(MAX_IMAGE_BYTES)} : trop lourde pour l’aperçu`}
        </p>
        <dl className="files-info-list">
          <div>
            <dt className="label">Type</dt>
            <dd>{describeFileType(path)}</dd>
          </div>
          <div>
            <dt className="label">Taille</dt>
            <dd className="num">{describeSize(size)}</dd>
          </div>
          <div>
            <dt className="label">Chemin</dt>
            <dd className="files-info-path selectable">{path}</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
