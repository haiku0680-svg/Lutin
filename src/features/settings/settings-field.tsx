import type { ReactNode, Ref, TextareaHTMLAttributes } from 'react';
import { cx } from '@/lib/cx';

/** Ce qu'un champ reçoit pour être relié à son libellé, son aide et son erreur. */
export interface FieldControl {
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
}

interface SettingsFieldProps {
  /** Identifiant du contrôle ; l'aide et l'erreur en dérivent le leur. */
  id: string;
  label: string;
  /** Mention « facultatif » après le libellé. */
  optional?: boolean;
  help?: ReactNode;
  /** Message d'erreur, affiché sous le champ et lu avec lui. */
  error?: string;
  children: (control: FieldControl) => ReactNode;
}

/** Un champ de formulaire des réglages : libellé, contrôle, aide, erreur. */
export function SettingsField({ id, label, optional = false, help, error, children }: SettingsFieldProps) {
  const helpID = help ? `${id}-help` : undefined;
  const errorID = error ? `${id}-error` : undefined;
  const describedBy = [errorID, helpID].filter(Boolean).join(' ') || undefined;
  return (
    <div className="settings-field">
      <label className="settings-field-label" htmlFor={id}>
        {label}
        {optional ? <span className="settings-field-optional">facultatif</span> : null}
      </label>
      {children({ id, describedBy, invalid: error !== undefined })}
      {help ? (
        <p id={helpID} className="settings-field-help">
          {help}
        </p>
      ) : null}
      {error ? (
        <p id={errorID} className="settings-field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface TextAreaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> {
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  ref?: Ref<HTMLTextAreaElement>;
}

/** Zone de saisie d'une liste, une entrée par ligne, en chasse fixe. */
export function TextArea({ value, onChange, invalid = false, className, rows = 3, ...rest }: TextAreaProps) {
  return (
    <textarea
      {...rest}
      rows={rows}
      className={cx('ui-input settings-textarea', className)}
      value={value}
      aria-invalid={invalid || undefined}
      spellCheck={false}
      autoComplete="off"
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
