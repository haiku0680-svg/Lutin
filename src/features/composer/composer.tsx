import { FolderOpen } from 'lucide-react';
import '@/features/composer/composer.css';
import { ComposerEditor } from '@/features/composer/composer-editor';
import { RequestPanel } from '@/features/composer/request-panel';
import { openProjectFolder } from '@/state/actions';
import { useAppStore } from '@/state/app-store';
import { Button } from '@/ui/button';

export interface ComposerProps {
  /** `null` : pas encore de conversation, le premier envoi en crée une. */
  sessionID: string | null;
}

/** Sans projet il n'y a nulle part où créer une conversation : on invite à en ouvrir un. */
function NoProject() {
  return (
    <div className="composer-box composer-noproject">
      <p>Ouvrez le dossier d’un projet pour écrire à l’agent</p>
      <Button
        size="sm"
        icon={<FolderOpen aria-hidden="true" />}
        onClick={() => {
          openProjectFolder().catch((error: unknown) =>
            useAppStore.getState().reportError('Impossible d’ouvrir le dossier', error),
          );
        }}
      >
        Ouvrir un dossier
      </Button>
    </div>
  );
}

/**
 * Compositeur : les demandes de l'agent (permissions, questions) au-dessus, puis le champ
 * où l'on écrit, avec ses complétions, ses pièces jointes et ses sélecteurs.
 */
export function Composer({ sessionID }: ComposerProps) {
  const directory = useAppStore((state) => state.directory);
  return (
    <div className="composer">
      {sessionID !== null ? <RequestPanel sessionID={sessionID} /> : null}
      {sessionID === null && directory === null ? (
        <NoProject />
      ) : (
        <ComposerEditor sessionID={sessionID} directory={directory} />
      )}
    </div>
  );
}
