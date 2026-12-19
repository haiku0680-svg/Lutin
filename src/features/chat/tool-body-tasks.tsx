import { ArrowUpRight, Check, CircleDot, Minus, Square, SquareCheck, type LucideIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { LongText } from '@/features/chat/long-text';
import { ShowMore } from '@/features/chat/show-more';
import { clampText } from '@/features/chat/text-clamp';
import type { ToolBodyProps } from '@/features/chat/tool-body-props';
import { textField } from '@/features/chat/tool-fields';
import { parseQuestions, parseTodos, subagentSessionID, type TodoStatus } from '@/features/chat/tool-output';
import { ToolParams } from '@/features/chat/tool-params';
import { useSessionStore } from '@/state/session-store';
import { Button } from '@/ui/button';
import { Markdown } from '@/ui/markdown';

const TODO_ICONS: Record<TodoStatus, LucideIcon> = {
  pending: Square,
  in_progress: CircleDot,
  completed: SquareCheck,
  cancelled: Minus,
};

const TODO_LABELS: Record<TodoStatus, string> = {
  pending: 'à faire',
  in_progress: 'en cours',
  completed: 'fait',
  cancelled: 'abandonné',
};

/** Liste de tâches de l'agent, telle qu'il vient de la mettre à jour. */
export function TodoBody({ input, metadata, output }: ToolBodyProps) {
  const todos = useMemo(() => {
    const published = parseTodos(metadata);
    return published.length > 0 ? published : parseTodos(input);
  }, [input, metadata]);

  if (todos.length === 0) return output !== '' ? <LongText text={output} /> : <p className="thread-quiet">La liste est vide</p>;
  return (
    <ul className="thread-todos">
      {todos.map((todo, index) => {
        const Icon = TODO_ICONS[todo.status];
        return (
          <li key={index} className="thread-todo" data-status={todo.status}>
            <Icon aria-hidden="true" />
            <span className="thread-todo-text selectable">{todo.content}</span>
            <span className="thread-todo-status">{TODO_LABELS[todo.status]}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Texte Markdown coupé au-delà de quelques lignes, avec « Afficher tout ». */
function ClampedMarkdown({ text, maxLines }: { text: string; maxLines: number }) {
  const [expanded, setExpanded] = useState(false);
  const clamped = useMemo(() => clampText(text, maxLines), [text, maxLines]);
  return (
    <div className="thread-long">
      <Markdown text={expanded ? text : clamped.text} className="thread-prose" />
      {clamped.clamped ? (
        <ShowMore expanded={expanded} hidden={clamped.hiddenLines} onToggle={() => setExpanded((value) => !value)} />
      ) : null}
    </div>
  );
}

/** Délégation à un sous-agent : la consigne donnée, sa réponse, et un accès à la sous-conversation. */
export function SubagentBody({ input, metadata, output }: ToolBodyProps) {
  const sessionID = subagentSessionID(input, metadata, output);
  const prompt = textField(input, 'prompt');
  // La réponse se termine par un rappel technique de l'identifiant, inutile à lire.
  const answer = output.replace(/\n*\(sessionID: [\w-]+\)\s*$/, '').trim();

  return (
    <>
      <ToolParams
        items={[
          ['agent', textField(input, 'agent')],
          ['modèle', textField(input, 'model')],
        ]}
      />
      {sessionID ? (
        <div className="thread-body-line">
          <Button size="sm" icon={<ArrowUpRight />} onClick={() => useSessionStore.getState().select(sessionID)}>
            Ouvrir la sous-conversation
          </Button>
        </div>
      ) : null}
      {prompt ? (
        <section className="thread-part" aria-label="Consigne donnée au sous-agent">
          <h4 className="label">Consigne</h4>
          <LongText text={prompt} maxLines={6} />
        </section>
      ) : null}
      {answer !== '' ? (
        <section className="thread-part" aria-label="Réponse du sous-agent">
          <h4 className="label">Réponse</h4>
          <ClampedMarkdown text={answer} maxLines={14} />
        </section>
      ) : null}
    </>
  );
}

/** Question posée à l'utilisateur : ses choix, et celui ou ceux qu'il a retenus. */
export function QuestionBody({ summary, input, metadata, output }: ToolBodyProps) {
  const questions = useMemo(() => parseQuestions(input, metadata), [input, metadata]);
  if (questions.length === 0) return output !== '' ? <LongText text={output} /> : null;

  return (
    <>
      {questions.map((question, index) => {
        // Une réponse libre ne figure pas parmi les choix proposés : on la montre à part.
        const free = question.answers.filter((answer) => !question.options.some((option) => option.label === answer));
        return (
          <section key={index} className="thread-part" aria-label={question.header ?? `Question ${index + 1}`}>
            {question.header ? <h4 className="label">{question.header}</h4> : null}
            <p className="thread-question selectable">{question.question}</p>
            {question.options.length > 0 ? (
              <ul className="thread-options">
                {question.options.map((option) => {
                  const chosen = question.answers.includes(option.label);
                  return (
                    <li key={option.label} className="thread-option" data-chosen={chosen || undefined}>
                      {chosen ? <Check aria-hidden="true" /> : <span className="thread-option-mark" aria-hidden="true" />}
                      <span className="thread-option-label">
                        {option.label}
                        {chosen ? <span className="sr-only"> (choisi)</span> : null}
                      </span>
                      {option.description ? <span className="thread-option-detail">{option.description}</span> : null}
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {free.length > 0 ? <p className="thread-answer selectable">{free.join(', ')}</p> : null}
            {question.answers.length === 0 && summary.status === 'running' ? (
              <p className="thread-quiet">En attente de votre réponse…</p>
            ) : null}
          </section>
        );
      })}
    </>
  );
}

/** Compétence chargée : son nom et les instructions qu'elle a ajoutées au contexte. */
export function SkillBody({ input, metadata, output }: ToolBodyProps) {
  return (
    <>
      <ToolParams
        items={[
          ['compétence', textField(metadata, 'name') ?? textField(input, 'id')],
          ['dossier', textField(metadata, 'directory')],
        ]}
      />
      {output !== '' ? <LongText text={output} maxLines={10} /> : null}
    </>
  );
}
