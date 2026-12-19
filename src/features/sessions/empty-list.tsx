import { SearchX, SquarePen } from 'lucide-react';
import { startNewConversation } from '@/state/actions';
import { Button } from '@/ui/button';
import { EmptyState } from '@/ui/states';

/**
 * Pourquoi la liste est vide : aucune conversation nulle part, aucune dans le projet
 * courant (il y en a ailleurs), ou aucune qui corresponde à la recherche.
 */
export type EmptyKind = 'none' | 'none-in-project' | 'no-match';

interface EmptyListProps {
  kind: EmptyKind;
  query: string;
  /** La liste est limitée au projet courant : on peut proposer de l'élargir. */
  scoped: boolean;
  /** Des conversations plus anciennes restent à charger. */
  hasMore: boolean;
  onClearSearch: () => void;
  onShowAll: () => void;
}

/** Ce qui remplace la liste quand elle n'a rien à montrer, avec de quoi en sortir. */
export function EmptyList({ kind, query, scoped, hasMore, onClearSearch, onShowAll }: EmptyListProps) {
  if (kind === 'no-match') {
    return (
      <EmptyState
        compact
        icon={<SearchX />}
        title="Aucun résultat"
        description={
          <>
            Aucun titre ne contient «&nbsp;{query.trim()}&nbsp;».
            {hasMore ? ' Les conversations plus anciennes ne sont pas encore chargées.' : null}
          </>
        }
        action={
          <div className="sessions-empty-actions">
            <Button size="sm" onClick={onClearSearch}>
              Effacer la recherche
            </Button>
            {scoped ? (
              <Button size="sm" variant="ghost" onClick={onShowAll}>
                Chercher dans tous les projets
              </Button>
            ) : null}
          </div>
        }
      />
    );
  }

  const newConversation = (
    <Button size="sm" icon={<SquarePen aria-hidden="true" />} onClick={startNewConversation}>
      Nouvelle conversation
    </Button>
  );

  if (kind === 'none-in-project') {
    return (
      <EmptyState
        compact
        mood="idle"
        title="Aucune conversation dans ce projet"
        description="Le lutin n’a encore rien fait ici."
        action={
          <div className="sessions-empty-actions">
            {newConversation}
            <Button size="sm" variant="ghost" onClick={onShowAll}>
              Voir tous les projets
            </Button>
          </div>
        }
      />
    );
  }

  return (
    <EmptyState
      compact
      mood="idle"
      title="Aucune conversation"
      description="Écrivez au lutin : votre première conversation apparaîtra ici."
      action={newConversation}
    />
  );
}
