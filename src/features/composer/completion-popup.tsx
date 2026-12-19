import { Bot, File, Folder, RotateCw } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import type { Completion, Suggestion } from '@/features/composer/use-completion';
import { basename, dirname } from '@/lib/path';
import { Popover } from '@/ui/popover';

interface CompletionPopupProps {
  completion: Completion;
  /** Le cadre du compositeur : le menu s'ouvre au-dessus, sur toute sa largeur. */
  anchor: RefObject<HTMLElement | null>;
  /** Identifiant de la liste, référencé par `aria-controls` sur le champ. */
  listId: string;
  optionId: (index: number) => string;
  onAccept: (suggestion: Suggestion) => void;
}

/**
 * Menu des complétions, au-dessus du champ. Le focus reste dans le champ : c'est lui qui
 * reçoit les flèches, Entrée et Tab, et qui désigne la proposition active
 * (`aria-activedescendant`).
 */
export function CompletionPopup({ completion, anchor, listId, optionId, onAccept }: CompletionPopupProps) {
  return (
    <Popover
      open={completion.open}
      onClose={completion.dismiss}
      anchor={anchor}
      placement="top-start"
      offset={6}
      matchWidth
      role="listbox"
      label={completion.trigger?.kind === 'command' ? 'Commandes' : 'Agents et fichiers'}
      autoFocus={false}
      className="composer-suggest"
    >
      <SuggestionList completion={completion} listId={listId} optionId={optionId} onAccept={onAccept} />
    </Popover>
  );
}

interface Row {
  suggestion: Suggestion;
  index: number;
}

function describe(suggestion: Suggestion): { icon?: ReactNode; name: string; detail?: string } {
  switch (suggestion.kind) {
    case 'command':
      return { name: `/${suggestion.command.name}`, detail: suggestion.command.description };
    case 'agent': {
      const { id, name, description } = suggestion.agent;
      return { icon: <Bot />, name: `@${id}`, detail: description ?? (name !== id ? name : undefined) };
    }
    case 'file':
      return { icon: <File />, name: basename(suggestion.path), detail: dirname(suggestion.path) };
    case 'directory':
      return { icon: <Folder />, name: `${basename(suggestion.path)}/`, detail: dirname(suggestion.path) };
    case 'retry':
      return { icon: <RotateCw />, name: 'Réessayer' };
  }
}

function SuggestionList({ completion, listId, optionId, onAccept }: Omit<CompletionPopupProps, 'anchor'>) {
  const rootRef = useRef<HTMLDivElement>(null);
  const { suggestions, activeIndex, trigger, files } = completion;

  // `Popover` ne sait pas donner d'identifiant à son panneau, or c'est lui la liste que le
  // champ doit désigner par `aria-controls` : on le pose ici.
  useLayoutEffect(() => {
    rootRef.current?.closest('[role="listbox"]')?.setAttribute('id', listId);
  }, [listId]);

  const activeKey = suggestions[activeIndex]?.key;
  useEffect(() => {
    document.getElementById(optionId(activeIndex))?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, activeKey, optionId]);

  const rows: Row[] = suggestions.map((suggestion, index) => ({ suggestion, index }));
  const agents = rows.filter((row) => row.suggestion.kind === 'agent');
  const others = rows.filter((row) => row.suggestion.kind !== 'agent');

  const renderRow = ({ suggestion, index }: Row): ReactNode => {
    const { icon, name, detail } = describe(suggestion);
    return (
      <div
        key={suggestion.key}
        id={optionId(index)}
        role="option"
        aria-selected={index === activeIndex}
        className="composer-suggest-option"
        data-kind={suggestion.kind}
        // Le survol ne déplace le curseur du menu que si la souris bouge vraiment : un
        // défilement au clavier ne doit pas le faire sauter sous le pointeur immobile.
        onMouseMove={() => {
          if (index !== activeIndex) completion.activate(index);
        }}
        onClick={() => onAccept(suggestion)}
      >
        {icon ? (
          <span className="composer-suggest-icon" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <span className="composer-suggest-name">{name}</span>
        {detail ? <span className="composer-suggest-detail truncate">{detail}</span> : null}
      </div>
    );
  };

  const section = (id: string, title: string, content: ReactNode, meta?: ReactNode): ReactNode => (
    <div role="group" aria-labelledby={`${listId}-${id}`} className="composer-suggest-group">
      <div className="composer-suggest-heading" role="presentation">
        <span id={`${listId}-${id}`} className="label">
          {title}
        </span>
        {meta}
      </div>
      {content}
    </div>
  );

  // Ces états sont annoncés par la zone `aria-live` du compositeur : dans la liste, où seules
  // des options ont leur place, ils ne sont que visuels.
  let status: ReactNode = null;
  if (files === 'loading') {
    status = (
      <p className="composer-suggest-status" aria-hidden="true">
        <span className="ui-loader" />
        Recherche…
      </p>
    );
  } else if (files === 'empty') {
    status = (
      <p className="composer-suggest-status" aria-hidden="true">
        Aucun fichier ne correspond
      </p>
    );
  } else if (files === 'error') {
    status = (
      <p className="composer-suggest-status" data-tone="err" aria-hidden="true">
        Recherche impossible
        {completion.error ? <span className="mono truncate">{completion.error}</span> : null}
      </p>
    );
  }

  return (
    // Garder le focus dans le champ : un clic dans le menu ne doit pas l'en faire sortir.
    <div ref={rootRef} className="composer-suggest-list scroll-y" onMouseDown={(event) => event.preventDefault()}>
      {trigger?.kind === 'command' ? (
        section('commands', 'Commandes', others.map(renderRow))
      ) : (
        <>
          {agents.length > 0 ? section('agents', 'Agents', agents.map(renderRow)) : null}
          {section(
            'files',
            'Fichiers',
            <>
              {status}
              {others.map(renderRow)}
            </>,
            completion.refreshing ? <span className="ui-loader" aria-hidden="true" /> : null,
          )}
        </>
      )}
    </div>
  );
}
