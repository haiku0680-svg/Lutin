import type { ReactNode } from 'react';

export interface Fact {
  id: string;
  term: string;
  value: ReactNode;
}

interface FactListProps {
  facts: readonly Fact[];
}

/** Liste « intitulé : valeur » dans une carte, une ligne par fait. */
export function FactList({ facts }: FactListProps) {
  return (
    <dl className="settings-card settings-facts">
      {facts.map((fact) => (
        <div key={fact.id} className="settings-fact">
          <dt>{fact.term}</dt>
          <dd>{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

interface CodeValueProps {
  /** Une valeur par ligne. */
  values: readonly string[];
}

/** Valeur technique (version, chemin, adresse) : en chasse fixe, sélectionnable pour être copiée. */
export function CodeValue({ values }: CodeValueProps) {
  return (
    <>
      {values.map((value) => (
        <code key={value} className="settings-fact-code selectable">
          {value}
        </code>
      ))}
    </>
  );
}
