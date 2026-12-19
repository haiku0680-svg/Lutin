import { pathSegments } from '@/features/files/file-paths';

interface PathCrumbsProps {
  /** Chemin du fichier, relatif au projet. */
  path: string;
  /** Montre un dossier parent dans l'arbre. */
  onRevealDirectory: (path: string) => void;
}

/**
 * Fil d'Ariane du fichier ouvert. Quand la place manque, les dossiers se réduisent d'abord
 * et le nom du fichier reste lisible le plus longtemps possible.
 */
export function PathCrumbs({ path, onRevealDirectory }: PathCrumbsProps) {
  const segments = pathSegments(path);
  return (
    <nav className="files-crumbs" aria-label="Chemin du fichier">
      <ol>
        {segments.map((segment, index) => {
          const last = index === segments.length - 1;
          return (
            <li key={segment.path} className="files-crumb" data-current={last || undefined}>
              {index > 0 ? (
                <span className="files-crumb-sep" aria-hidden="true">
                  /
                </span>
              ) : null}
              {last ? (
                <span className="files-crumb-name" aria-current="page" title={path}>
                  {segment.name}
                </span>
              ) : (
                <button
                  type="button"
                  className="files-crumb-link"
                  title={`Montrer « ${segment.path} » dans l’arbre`}
                  onClick={() => onRevealDirectory(segment.path)}
                >
                  {segment.name}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
