import type { ToolInput, ToolPart } from '@/api/types';
import type { ToolSummary } from '@/features/chat/tool-model';

/** Ce que reçoit le détail d'une carte d'outil, quel que soit l'outil. */
export interface ToolBodyProps {
  part: ToolPart;
  /** Résumé déjà calculé pour l'en-tête (famille, état, chemin, chiffres). */
  summary: ToolSummary;
  /** Arguments de l'appel, partiels tant que le modèle les écrit. */
  input: ToolInput;
  metadata: Record<string, unknown>;
  /** Texte du résultat ; vide tant que l'outil n'a pas répondu. */
  output: string;
  /** Dossier de la conversation, pour afficher des chemins relatifs. */
  directory: string | null;
}
