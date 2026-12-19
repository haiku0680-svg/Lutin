import { CircleSlash, CircleX, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import type { StructuredError } from '@/api/types';
import { numberField, textField } from '@/features/chat/tool-fields';

interface CalloutProps {
  tone: 'err' | 'warn';
  /** Ce qui s'est passé, en quelques mots. */
  title: string;
  /** `stop` : arrêt demandé (interruption) plutôt qu'incident. */
  icon?: 'alert' | 'stop';
  /** Repère de défilement (identifiant stable du bloc). */
  anchor?: string;
  children?: ReactNode;
}

/** Carte d'incident dans le fil : une erreur ou un arrêt, dit clairement, sans dramatiser. */
export function Callout({ tone, title, icon = 'alert', anchor, children }: CalloutProps) {
  const Icon = icon === 'stop' ? CircleSlash : tone === 'err' ? CircleX : TriangleAlert;
  return (
    <div className="thread-callout" data-tone={tone} data-anchor={anchor}>
      <Icon className="thread-callout-icon" aria-hidden="true" />
      <div className="thread-callout-main">
        <p className="thread-callout-title">{title}</p>
        {children}
      </div>
    </div>
  );
}

interface ErrorDetailProps {
  /** Erreur telle que le serveur l'a livrée ; relue champ par champ, elle peut être incomplète. */
  error: StructuredError | undefined;
}

/** Message d'une erreur du serveur, sélectionnable, suivi de sa nature technique (type, code HTTP). */
export function ErrorDetail({ error }: ErrorDetailProps) {
  const message = textField(error, 'message')?.trim() || 'Erreur sans message';
  const status = numberField(error, 'status');
  const kind = [textField(error, 'type'), status === undefined ? undefined : `HTTP ${status}`]
    .filter((part) => part !== undefined)
    .join(' · ');
  return (
    <>
      <p className="thread-callout-text selectable">{message}</p>
      {kind ? <p className="thread-callout-kind">{kind}</p> : null}
    </>
  );
}
