import { File as FileIcon, FolderOpen, MessagesSquare } from 'lucide-react';
import type { PaletteMode } from '@/features/palette/query';
import type { SourceFailure } from '@/features/palette/use-palette-sources';
import { Button } from '@/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/ui/states';

interface PaletteEmptyProps {
  mode: PaletteMode;
  /** Texte cherché, sans le préfixe de mode. */
  text: string;
  /** Le serveur n'a pas encore répondu : il est trop tôt pour conclure qu'il n'y a rien. */
  pending: boolean;
  failure: SourceFailure | undefined;
  hasDirectory: boolean;
  /** Présent : propose d'ouvrir un dossier quand il en faut un pour chercher. */
  onOpenProject: (() => void) | undefined;
}

/** Au-delà, la saisie rappelée dans le message est coupée : elle est déjà lisible dans le champ. */
const ECHO_MAX = 48;

const NOT_FOUND: Readonly<Record<PaletteMode, string>> = {
  all: 'Aucun résultat pour',
  actions: 'Aucune action ne correspond à',
  sessions: 'Aucune conversation ne correspond à',
  files: 'Aucun fichier ne correspond à',
  themes: 'Aucun thème ne correspond à',
};

function echo(text: string): string {
  const shown = text.length > ECHO_MAX ? `${text.slice(0, ECHO_MAX)}…` : text;
  return `«\u00a0${shown}\u00a0»`;
}

/** Ce que la palette montre à la place de la liste quand elle n'a aucun résultat. */
export function PaletteEmpty({ mode, text, pending, failure, hasDirectory, onOpenProject }: PaletteEmptyProps) {
  if (failure) return <ErrorState compact title={failure.title} message={failure.message} onRetry={failure.retry} />;
  if (pending) return <LoadingState label="Recherche…" />;

  if (mode === 'files' && !hasDirectory) {
    return (
      <EmptyState
        icon={<FolderOpen />}
        title="Aucun projet ouvert"
        description="Ouvrez un dossier pour chercher dans ses fichiers"
        action={
          onOpenProject ? (
            <Button size="sm" icon={<FolderOpen />} onClick={onOpenProject}>
              Ouvrir un dossier…
            </Button>
          ) : undefined
        }
      />
    );
  }
  if (text.length === 0 && mode === 'files') {
    return (
      <EmptyState
        icon={<FileIcon />}
        title="Aucun fichier modifié"
        description="Tapez un nom pour chercher dans tout le projet"
      />
    );
  }
  if (text.length === 0 && mode === 'sessions') {
    return (
      <EmptyState
        icon={<MessagesSquare />}
        title="Aucune conversation"
        description="Celles que vous démarrerez se retrouveront ici"
      />
    );
  }
  return (
    <EmptyState
      mood="waiting"
      title="Rien trouvé"
      description={text.length > 0 ? `${NOT_FOUND[mode]} ${echo(text)}` : undefined}
    />
  );
}
