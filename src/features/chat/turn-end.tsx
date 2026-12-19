import { Check } from 'lucide-react';
import type { IdleMessage } from '@/api/types';
import { Callout, ErrorDetail } from '@/features/chat/callout';
import type { TurnSummary } from '@/features/chat/timeline';
import { turnDuration, turnFacts } from '@/features/chat/turn-facts';
import { SpeakButton } from '@/features/voice/voice-button';
import { formatDateTime, formatModelRef } from '@/lib/format';
import { CopyButton } from '@/ui/code-block';

interface FactsProps {
  /** Premier élément de la ligne, s'il y en a un : « Terminé en 42 s ». */
  lead?: string;
  summary: TurnSummary | null;
}

/** Chiffres du tour sur une ligne, séparés par des points médians. */
function Facts({ lead, summary }: FactsProps) {
  const facts = summary ? turnFacts(summary) : [];
  const model = summary?.model ? formatModelRef(summary.model) : null;
  if (lead === undefined && facts.length === 0 && model === null) return null;
  return (
    <ul className="thread-facts">
      {lead !== undefined ? <li className="thread-fact-lead">{lead}</li> : null}
      {facts.map((fact) => (
        <li key={fact} className="num">
          {fact}
        </li>
      ))}
      {model !== null ? (
        <li className="thread-fact-model truncate" title={summary?.agent ? `Agent ${summary.agent} · ${model}` : model}>
          {model}
        </li>
      ) : null}
    </ul>
  );
}

interface TurnEndProps {
  end: IdleMessage;
  /** Bilan du tour ; `null` quand aucune étape du modèle n'a eu lieu. */
  summary: TurnSummary | null;
  /** Texte de la réponse, pour le bouton de copie ; vide s'il n'y en a pas. */
  answer: string;
}

/**
 * Fin d'un tour. Réussi, c'est une ligne discrète avec le bilan ; échoué ou interrompu,
 * c'est dit en clair, parce que l'utilisateur doit savoir que la réponse est incomplète.
 */
export function TurnEnd({ end, summary, answer }: TurnEndProps) {
  const duration = turnDuration(summary);

  if (end.outcome === 'failed') {
    return (
      <Callout tone="err" title="Le tour a échoué" anchor={end.id}>
        <ErrorDetail error={end.error} />
        <Facts lead={duration === null ? undefined : `Après ${duration}`} summary={summary} />
      </Callout>
    );
  }

  if (end.outcome === 'interrupted') {
    return (
      <Callout tone="warn" icon="stop" title="Tour interrompu" anchor={end.id}>
        <p className="thread-callout-text">L’agent s’est arrêté avant la fin : sa réponse peut être incomplète.</p>
        <Facts lead={duration === null ? undefined : `Après ${duration}`} summary={summary} />
      </Callout>
    );
  }

  // Sans étape du modèle (une simple commande de terminal, par exemple), il n'y a rien à résumer.
  if (summary === null) return null;
  return (
    <footer className="thread-end" data-anchor={end.id} title={`Terminé le ${formatDateTime(end.time.created)}`}>
      <Check className="thread-end-icon" aria-hidden="true" />
      <Facts lead={duration === null ? 'Terminé' : `Terminé en ${duration}`} summary={summary} />
      {answer !== '' ? (
        <span className="thread-end-actions">
          <SpeakButton text={answer} readingKey={end.id} />
          <CopyButton text={answer} label="Copier la réponse" />
        </span>
      ) : null}
    </footer>
  );
}
