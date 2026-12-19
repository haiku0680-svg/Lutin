import { Search, X } from 'lucide-react';
import type { InputHTMLAttributes, ReactNode, Ref } from 'react';
import { cx } from '@/lib/cx';
import '@/ui/ui.css';

interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Nom accessible quand aucun `<label>` visible n'est associé au champ. */
  label?: string;
  invalid?: boolean;
  ref?: Ref<HTMLInputElement>;
}

/** Champ de saisie d'une ligne. */
export function TextInput({ label, invalid = false, className, type = 'text', ...rest }: TextInputProps) {
  return (
    <input
      {...rest}
      type={type}
      className={cx('ui-input', className)}
      aria-label={label}
      aria-invalid={invalid || undefined}
      spellCheck={rest.spellCheck ?? false}
      autoComplete={rest.autoComplete ?? 'off'}
    />
  );
}

// `size` est retiré du champ natif (un nombre de caractères) : ici c'est la taille du contrôle.
interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'size'> {
  value: string;
  onChange: (value: string) => void;
  /** Nom accessible du champ (le texte indicatif ne suffit pas). */
  label: string;
  size?: 'sm' | 'md';
  ref?: Ref<HTMLInputElement>;
}

/** Champ de recherche : loupe à gauche, bouton d'effacement à droite quand il y a du texte. */
export function SearchInput({ value, onChange, label, size = 'md', className, onKeyDown, ...rest }: SearchInputProps) {
  return (
    <div className={cx('ui-search', className)} data-size={size}>
      <Search className="ui-search-icon" aria-hidden="true" />
      <input
        {...rest}
        type="text"
        role="searchbox"
        className="ui-input"
        aria-label={label}
        value={value}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          // Échap vide d'abord le champ ; une seconde pression remonte à l'appelant.
          if (event.key === 'Escape' && value.length > 0 && !event.defaultPrevented) {
            event.preventDefault();
            event.stopPropagation();
            onChange('');
          }
        }}
      />
      {value.length > 0 ? (
        <button type="button" className="ui-search-clear" aria-label="Effacer la recherche" onClick={() => onChange('')}>
          <X aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'checked'> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}

/** Case à cocher avec son libellé. */
export function Checkbox({ checked, onChange, children, className, ...rest }: CheckboxProps) {
  return (
    <label className={cx('ui-check', className)}>
      <input {...rest} type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Libellé visible, à gauche de l'interrupteur. */
  children: ReactNode;
  disabled?: boolean;
  className?: string;
}

/** Interrupteur marche/arrêt pour un réglage appliqué immédiatement. */
export function Switch({ checked, onChange, children, disabled = false, className }: SwitchProps) {
  return (
    <label className={cx('ui-switch', className)}>
      <span className="grow">{children}</span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="ui-switch-track" aria-hidden="true" />
    </label>
  );
}
