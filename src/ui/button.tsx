import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { cx } from '@/lib/cx';
import { shortcutLabel } from '@/lib/hotkeys';
import '@/ui/ui.css';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ControlSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary` : l'action principale de la vue, une seule à la fois. */
  variant?: ButtonVariant;
  size?: ControlSize;
  /** Icône placée avant le libellé (16 px, typiquement de `lucide-react`). */
  icon?: ReactNode;
  /** Contenu placé après le libellé (chevron, raccourci…). */
  trailing?: ReactNode;
  /** Action en cours : le bouton est désactivé et l'icône remplacée par un indicateur. */
  busy?: boolean;
  /** Occupe toute la largeur disponible. */
  block?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  trailing,
  busy = false,
  block = false,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={cx('ui-btn', className)}
      data-variant={variant}
      data-size={size}
      data-block={block || undefined}
      disabled={disabled === true || busy}
      aria-busy={busy || undefined}
    >
      {busy ? <span className="ui-loader" aria-hidden="true" /> : icon}
      {children !== undefined && children !== null && children !== false ? (
        <span className="ui-btn-label">{children}</span>
      ) : null}
      {trailing}
    </button>
  );
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'title'> {
  /** Nom accessible, aussi affiché en infobulle. Obligatoire : le bouton n'a pas de texte. */
  label: string;
  /** Raccourci clavier rappelé dans l'infobulle (format `Mod+K`). */
  shortcut?: string;
  size?: ControlSize;
  /** Bouton à bascule : `true`/`false` pose `aria-pressed`. */
  active?: boolean;
  tone?: 'default' | 'accent' | 'danger';
  ref?: Ref<HTMLButtonElement>;
  children: ReactNode;
}

/** Bouton carré ne contenant qu'une icône. */
export function IconButton({
  label,
  shortcut,
  size = 'md',
  active,
  tone = 'default',
  className,
  children,
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={cx('ui-icon-btn', className)}
      data-size={size}
      data-tone={tone}
      aria-label={label}
      aria-pressed={active}
      title={shortcut ? `${label} (${shortcutLabel(shortcut)})` : label}
    >
      {children}
    </button>
  );
}
