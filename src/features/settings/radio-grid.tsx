import type { KeyboardEvent, ReactNode } from 'react';
import { countColumns, gridTarget } from '@/features/settings/grid-keys';

interface RadioGridProps<T extends string> {
  /** Nom accessible du groupe. */
  label: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  /** Nom accessible d'une case (son contenu est souvent une image). */
  optionLabel: (option: T) => string;
  /** Identifiant d'un élément qui décrit la case, s'il y en a un. */
  optionDescribedBy?: (option: T) => string | undefined;
  /** Classe de la grille : c'est elle qui fixe le nombre de colonnes. */
  className: string;
  optionClassName: string;
  children: (option: T, checked: boolean) => ReactNode;
}

/**
 * Groupe de boutons radio disposés en grille (galerie de thèmes, humeurs du lutin).
 * Une seule case est dans l'ordre de tabulation ; les flèches déplacent le focus et
 * sélectionnent, dans les deux dimensions, d'après la disposition réellement affichée.
 */
export function RadioGrid<T extends string>({
  label,
  options,
  value,
  onChange,
  optionLabel,
  optionDescribedBy,
  className,
  optionClassName,
  children,
}: RadioGridProps<T>) {
  // Si la valeur courante n'est pas proposée, le groupe doit rester atteignable au clavier.
  const tabbable = options.includes(value) ? value : options[0];

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const radios = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    const index = radios.findIndex((radio) => radio === document.activeElement);
    const columns = countColumns(radios.map((radio) => radio.offsetTop));
    const target = gridTarget(event.key, index, radios.length, columns);
    if (target === null) return;
    event.preventDefault();
    const option = options[target];
    if (option === undefined) return;
    radios[target]?.focus();
    if (option !== value) onChange(option);
  };

  return (
    <div className={className} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((option) => {
        const checked = option === value;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            className={optionClassName}
            aria-checked={checked}
            aria-label={optionLabel(option)}
            aria-describedby={optionDescribedBy?.(option)}
            tabIndex={option === tabbable ? 0 : -1}
            onClick={() => onChange(option)}
          >
            {children(option, checked)}
          </button>
        );
      })}
    </div>
  );
}
