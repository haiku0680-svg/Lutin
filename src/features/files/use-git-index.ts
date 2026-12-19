import { useMemo, useRef } from 'react';
import { api } from '@/api/endpoints';
import { buildGitIndex, EMPTY_GIT_INDEX, type GitIndex } from '@/features/files/git-index';
import { useResource } from '@/lib/use-resource';

export interface GitMarks {
  index: GitIndex;
  /** Message de l'erreur quand les marques n'ont pas pu être lues. */
  error: string | undefined;
  reload: () => void;
}

/**
 * Marques git du projet (fichiers modifiés non validés). L'index garde la même identité
 * tant que son contenu ne change pas : une relecture sans nouveauté ne redessine rien.
 */
export function useGitIndex(directory: string): GitMarks {
  const resource = useResource(`fichiers-git|${directory}`, (signal) => api.vcs.status(directory, signal));
  const cache = useRef<{ signature: string; index: GitIndex }>({ signature: '', index: EMPTY_GIT_INDEX });

  const index = useMemo(() => {
    const built = resource.data ? buildGitIndex(resource.data) : EMPTY_GIT_INDEX;
    const signature = [...built.files]
      .map(([path, file]) => `${path}|${file.status}|${file.additions}|${file.deletions}`)
      .concat(built.addedDirectories)
      .join('\n');
    if (cache.current.signature !== signature) cache.current = { signature, index: built };
    return cache.current.index;
  }, [resource.data]);

  const error = resource.status === 'error' ? resource.error : undefined;
  const reload = resource.reload;
  return useMemo(() => ({ index, error, reload }), [index, error, reload]);
}
