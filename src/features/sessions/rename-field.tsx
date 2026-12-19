import { useEffect, useRef, useState } from 'react';
import { UNTITLED } from '@/features/sessions/session-tree';
import { TextInput } from '@/ui/field';

interface RenameFieldProps {
  /** Titre actuel ; vide pour une conversation sans titre. */
  initial: string;
  /** `refocus` : la saisie s'est terminée au clavier, le focus doit revenir à la ligne. */
  onCommit: (title: string, refocus: boolean) => void;
  onCancel: (refocus: boolean) => void;
}

/**
 * Renommage sur place : le titre devient un champ présélectionné. Entrée valide, Échap
 * annule, quitter le champ valide aussi ; un titre vide ou inchangé ne change rien.
 */
export function RenameField({ initial, onCommit, onCancel }: RenameFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(initial);
  // La saisie ne se termine qu'une fois : retirer le champ après Entrée ou Échap peut encore
  // déclencher un `blur`, qui ne doit pas valider derrière.
  const settled = useRef(false);

  useEffect(() => {
    // Après le rendu, et non pendant : le menu qui vient de se fermer rend d'abord le focus
    // à la ligne, et le reprendre ici ne déclenche aucune validation par perte de focus.
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const finish = (refocus: boolean): void => {
    if (settled.current) return;
    settled.current = true;
    const title = value.trim();
    if (title.length === 0 || title === initial.trim()) onCancel(refocus);
    else onCommit(title, refocus);
  };

  const cancel = (): void => {
    if (settled.current) return;
    settled.current = true;
    onCancel(true);
  };

  return (
    <TextInput
      ref={inputRef}
      className="sessions-rename"
      label="Titre de la conversation"
      placeholder={UNTITLED}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        // Les touches de la saisie ne sont pas des commandes de la liste.
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          finish(true);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          cancel();
        }
      }}
      onBlur={() => finish(false)}
    />
  );
}
