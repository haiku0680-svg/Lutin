import { ExternalLink } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import type { FormExternalField, FormField } from '@/api/types';
import { externalLink, fieldConstraint, fieldTitle, type FieldInput } from '@/features/composer/form-logic';
import { openExternal } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import { Button } from '@/ui/button';
import { TextInput } from '@/ui/field';

interface FormFieldViewProps {
  field: FormField;
  input: FieldInput | undefined;
  /** Message à afficher sous le champ ; absent tant que la saisie est recevable. */
  error: string | undefined;
  /** Identifiant DOM du premier contrôle du champ : c'est lui qui reçoit le focus en cas d'erreur. */
  id: string;
  disabled: boolean;
  onChange: (key: string, input: FieldInput) => void;
}

interface OptionRowProps {
  type: 'radio' | 'checkbox';
  id?: string;
  name?: string;
  checked: boolean;
  disabled: boolean;
  label: string;
  description?: string;
  onChange: (checked: boolean) => void;
}

/** Une ligne d'option : la case, son libellé, et sa description quand il y en a une. */
function OptionRow({ type, id, name, checked, disabled, label, description, onChange }: OptionRowProps) {
  const text = description?.trim() ?? '';
  return (
    <label className="composer-option">
      <input
        type={type}
        id={id}
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="composer-option-text">
        <span className="composer-option-label">{label}</span>
        {text.length > 0 ? <span className="composer-option-description">{text}</span> : null}
      </span>
    </label>
  );
}

function ExternalStep({ field }: { field: FormExternalField }) {
  const link = externalLink(field.url);
  const description = field.description?.trim() ?? '';
  return (
    <div className="composer-field" data-kind="external">
      <p className="composer-field-label">{fieldTitle(field)}</p>
      {description.length > 0 ? <p className="composer-field-help">{description}</p> : null}
      <div className="composer-external">
        <Button
          size="sm"
          icon={<ExternalLink aria-hidden="true" />}
          disabled={link === null}
          onClick={() => {
            if (link === null) return;
            openExternal(link.href).catch((error: unknown) =>
              useAppStore.getState().reportError('Impossible d’ouvrir le lien', error),
            );
          }}
        >
          Ouvrir le lien
        </Button>
        {/* La destination réelle reste visible : on sait où l'on va avant de cliquer. */}
        <span className="composer-external-url mono truncate selectable" title={field.url}>
          {link?.label ?? field.url}
        </span>
      </div>
      {link === null ? <p className="composer-field-error">Ce lien ne peut pas être ouvert depuis l’app</p> : null}
    </div>
  );
}

/** Un champ d'une question de l'agent, selon son type. Tout l'état vit chez le formulaire. */
export function FormFieldView({ field, input, error, id, disabled, onChange }: FormFieldViewProps) {
  const otherRef = useRef<HTMLInputElement>(null);
  if (field.type === 'external') return <ExternalStep field={field} />;
  if (!input) return null;

  const title = fieldTitle(field);
  const description = field.description?.trim() ?? '';
  // Sans borne annoncée, on dit au moins qu'il s'agit d'un choix multiple : les cases seules
  // ne le montrent pas assez.
  const constraint = fieldConstraint(field) ?? (field.type === 'multiselect' ? 'Plusieurs réponses possibles' : null);
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const hasHelp = description.length > 0 || constraint !== null;
  const describedBy = [hasHelp ? helpId : null, error ? errorId : null].filter((part) => part !== null).join(' ') || undefined;
  const required = field.required === true;

  const heading: ReactNode = (
    <>
      {title}
      {required ? <span className="composer-field-flag label">obligatoire</span> : null}
    </>
  );
  const help = hasHelp ? (
    <p id={helpId} className="composer-field-help">
      {description.length > 0 ? <span>{description}</span> : null}
      {constraint !== null ? <span className="composer-field-constraint">{constraint}</span> : null}
    </p>
  ) : null;
  const errorLine = error ? (
    <p id={errorId} className="composer-field-error">
      {error}
    </p>
  ) : null;

  if (input.kind === 'text') {
    const numeric = field.type === 'number' || field.type === 'integer';
    const format = field.type === 'string' ? field.format : undefined;
    const type = format === 'date' ? 'date' : format === 'date-time' ? 'datetime-local' : 'text';
    const inputMode = numeric
      ? field.type === 'integer'
        ? 'numeric'
        : 'decimal'
      : format === 'email'
        ? 'email'
        : format === 'uri'
          ? 'url'
          : undefined;
    return (
      <div className="composer-field" data-kind={numeric ? 'number' : (format ?? 'text')}>
        <label className="composer-field-label" htmlFor={id}>
          {heading}
        </label>
        {help}
        <TextInput
          id={id}
          type={type}
          inputMode={inputMode}
          value={input.value}
          placeholder={field.type === 'string' ? field.placeholder : undefined}
          invalid={error !== undefined}
          aria-required={required || undefined}
          aria-describedby={describedBy}
          disabled={disabled}
          onChange={(event) => onChange(field.key, { kind: 'text', value: event.target.value })}
        />
        {errorLine}
      </div>
    );
  }

  if (input.kind === 'toggle') {
    return (
      <fieldset
        className="composer-field"
        role="radiogroup"
        aria-required={required || undefined}
        aria-invalid={error !== undefined || undefined}
        aria-describedby={describedBy}
      >
        <legend className="composer-field-label">{heading}</legend>
        {help}
        <div className="composer-options" data-inline="">
          <OptionRow
            type="radio"
            id={id}
            name={id}
            label="Oui"
            checked={input.value === true}
            disabled={disabled}
            onChange={() => onChange(field.key, { kind: 'toggle', value: true })}
          />
          <OptionRow
            type="radio"
            name={id}
            label="Non"
            checked={input.value === false}
            disabled={disabled}
            onChange={() => onChange(field.key, { kind: 'toggle', value: false })}
          />
        </div>
        {errorLine}
      </fieldset>
    );
  }

  if (input.kind === 'choice' && field.type === 'string') {
    const options = field.options ?? [];
    return (
      <fieldset
        className="composer-field"
        role="radiogroup"
        aria-required={required || undefined}
        aria-invalid={error !== undefined || undefined}
        aria-describedby={describedBy}
      >
        <legend className="composer-field-label">{heading}</legend>
        {help}
        <div className="composer-options">
          {options.map((option, index) => (
            <OptionRow
              key={option.value}
              type="radio"
              id={index === 0 ? id : undefined}
              name={id}
              label={option.label}
              description={option.description}
              checked={!input.custom && input.selected === option.value}
              disabled={disabled}
              onChange={() => onChange(field.key, { ...input, selected: option.value, custom: false })}
            />
          ))}
          {field.custom === true ? (
            <div className="composer-option-other">
              <OptionRow
                type="radio"
                name={id}
                label="Autre"
                checked={input.custom}
                disabled={disabled}
                onChange={() => {
                  onChange(field.key, { ...input, custom: true });
                  otherRef.current?.focus();
                }}
              />
              <TextInput
                ref={otherRef}
                label={`${title} : autre réponse`}
                value={input.other}
                placeholder={field.placeholder ?? 'Votre réponse'}
                invalid={error !== undefined && input.custom}
                aria-describedby={describedBy}
                disabled={disabled}
                // Écrire une réponse libre, c'est la choisir.
                onChange={(event) => onChange(field.key, { ...input, custom: true, other: event.target.value })}
              />
            </div>
          ) : null}
        </div>
        {errorLine}
      </fieldset>
    );
  }

  if (input.kind === 'multi' && field.type === 'multiselect') {
    const toggle = (value: string, checked: boolean): void => {
      const selected = checked ? [...input.selected, value] : input.selected.filter((item) => item !== value);
      onChange(field.key, { ...input, selected });
    };
    return (
      <fieldset className="composer-field" aria-describedby={describedBy}>
        <legend className="composer-field-label">{heading}</legend>
        {help}
        <div className="composer-options">
          {field.options.map((option, index) => (
            <OptionRow
              key={option.value}
              type="checkbox"
              id={index === 0 ? id : undefined}
              label={option.label}
              description={option.description}
              checked={input.selected.includes(option.value)}
              disabled={disabled}
              onChange={(checked) => toggle(option.value, checked)}
            />
          ))}
          {field.custom === true ? (
            <div className="composer-option-other">
              <label className="composer-option-label" htmlFor={`${id}-other`}>
                Autre
              </label>
              <TextInput
                id={`${id}-other`}
                value={input.other}
                placeholder="Votre réponse"
                disabled={disabled}
                onChange={(event) => onChange(field.key, { ...input, other: event.target.value })}
              />
            </div>
          ) : null}
        </div>
        {errorLine}
      </fieldset>
    );
  }

  return null;
}
