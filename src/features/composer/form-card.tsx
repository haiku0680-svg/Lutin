import { MessageCircleQuestion } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import type { FormInfo } from '@/api/types';
import { FormFieldView } from '@/features/composer/form-field';
import {
  buildAnswer,
  displayedFields,
  initialInputs,
  validateForm,
  type FieldInput,
  type FormInputs,
} from '@/features/composer/form-logic';
import { RequestHeader } from '@/features/composer/request-header';
import { formTitle } from '@/features/composer/request-queue';
import { reportReplyFailure } from '@/features/composer/request-reply';
import { useSessionStore } from '@/state/session-store';
import { Button } from '@/ui/button';

interface FormCardProps {
  form: FormInfo;
  position: number;
  total: number;
}

/**
 * L'agent pose une question : un petit formulaire à remplir puis à renvoyer, ou à ignorer.
 * Les erreurs de saisie ne s'affichent qu'après une première tentative d'envoi, puis se
 * corrigent à la frappe.
 */
export function FormCard({ form, position, total }: FormCardProps) {
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const [inputs, setInputs] = useState<FormInputs>(() => initialInputs(form));
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState<'reply' | 'cancel' | null>(null);

  const fields = displayedFields(form, inputs);
  const errors = checked ? validateForm(form, inputs) : {};
  // L'identifiant d'un champ tient à sa place dans le formulaire, pas à sa clé (texte libre
  // venu du serveur, donc pas forcément un identifiant DOM valide).
  const controlId = (key: string): string => `${baseId}-field-${form.fields.findIndex((field) => field.key === key)}`;
  const change = (key: string, input: FieldInput): void => setInputs((previous) => ({ ...previous, [key]: input }));

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (busy !== null) return;
    const found = validateForm(form, inputs);
    const invalid = fields.find((field) => found[field.key] !== undefined);
    if (invalid) {
      // Les messages d'erreur doivent être à l'écran avant que le focus n'arrive sur le
      // premier champ à corriger : c'est à lui qu'ils sont rattachés, et lus avec lui.
      flushSync(() => setChecked(true));
      document.getElementById(controlId(invalid.key))?.focus();
      return;
    }
    setBusy('reply');
    useSessionStore
      .getState()
      .replyForm(form.sessionID, form.id, buildAnswer(form, inputs))
      .catch((error: unknown) => reportReplyFailure(form.sessionID, 'Envoi de la réponse impossible', error))
      .finally(() => setBusy(null));
  };

  const dismiss = (): void => {
    if (busy !== null) return;
    setBusy('cancel');
    useSessionStore
      .getState()
      .cancelForm(form.sessionID, form.id)
      .catch((error: unknown) => reportReplyFailure(form.sessionID, 'Impossible d’ignorer la question', error))
      .finally(() => setBusy(null));
  };

  return (
    <form className="composer-request" data-tone="info" aria-labelledby={titleId} noValidate onSubmit={submit}>
      <RequestHeader
        icon={<MessageCircleQuestion />}
        kicker="Question de l’agent"
        titleId={titleId}
        title={formTitle(form)}
        position={position}
        total={total}
      />
      {fields.length > 0 ? (
        <div className="composer-form-fields scroll-y">
          {fields.map((field) => (
            <FormFieldView
              key={field.key}
              field={field}
              input={inputs[field.key]}
              error={errors[field.key]}
              id={controlId(field.key)}
              disabled={busy !== null}
              onChange={change}
            />
          ))}
        </div>
      ) : null}
      <div className="composer-request-actions">
        <Button type="submit" variant="primary" busy={busy === 'reply'} disabled={busy !== null}>
          Répondre
        </Button>
        <Button variant="ghost" busy={busy === 'cancel'} disabled={busy !== null} onClick={dismiss}>
          Ignorer
        </Button>
      </div>
    </form>
  );
}
