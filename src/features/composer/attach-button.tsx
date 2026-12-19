import { Paperclip } from 'lucide-react';
import { useRef, type ChangeEvent } from 'react';
import { isDesktop, pickFiles } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import { IconButton } from '@/ui/button';

interface AttachButtonProps {
  disabled: boolean;
  onPaths: (paths: string[]) => void;
  onBlobs: (files: File[]) => void;
}

const LABEL = 'Joindre des fichiers';

/**
 * Le trombone : sélecteur natif sur le bureau (il donne des chemins, le serveur lira les
 * fichiers lui-même), `<input type="file">` dans un navigateur (il donne des contenus).
 */
export function AttachButton({ disabled, onPaths, onBlobs }: AttachButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const open = (): void => {
    if (!isDesktop()) {
      inputRef.current?.click();
      return;
    }
    pickFiles(LABEL)
      .then((paths) => {
        if (paths !== null && paths.length > 0) onPaths(paths);
      })
      .catch((error: unknown) => useAppStore.getState().reportError('Impossible d’ouvrir le sélecteur de fichiers', error));
  };

  const onChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = [...(event.currentTarget.files ?? [])];
    // Remis à zéro : choisir deux fois le même fichier doit redéclencher `change`.
    event.currentTarget.value = '';
    if (files.length > 0) onBlobs(files);
  };

  return (
    <>
      <IconButton label={LABEL} size="sm" className="composer-attach" disabled={disabled} onClick={open}>
        <Paperclip aria-hidden="true" />
      </IconButton>
      {isDesktop() ? null : (
        <input ref={inputRef} type="file" multiple hidden tabIndex={-1} aria-hidden="true" onChange={onChange} />
      )}
    </>
  );
}
