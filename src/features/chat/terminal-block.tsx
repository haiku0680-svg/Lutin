import { LongText } from '@/features/chat/long-text';

interface TerminalBlockProps {
  /** Commande lancée ; affichée telle quelle, sur plusieurs lignes s'il le faut. */
  command?: string;
  /** Sortie déjà nettoyée de ses séquences de terminal. */
  output: string;
  /** La commande tourne encore : l'absence de sortie n'est pas (encore) un résultat. */
  running?: boolean;
  /** Lignes de sortie montrées avant « Afficher tout ». */
  maxLines?: number;
}

/** Commande et sortie façon terminal : chasse fixe, invite `$`, retours à la ligne conservés. */
export function TerminalBlock({ command, output, running = false, maxLines = 14 }: TerminalBlockProps) {
  return (
    <div className="thread-term">
      {command ? (
        <pre className="thread-term-command selectable">
          <span className="thread-term-prompt" aria-hidden="true">
            ${' '}
          </span>
          {command}
        </pre>
      ) : null}
      {output !== '' ? (
        <LongText text={output} maxLines={maxLines} className="thread-term-output" />
      ) : running ? null : (
        <p className="thread-quiet">Aucune sortie</p>
      )}
    </div>
  );
}
