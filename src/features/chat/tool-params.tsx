interface ToolParamsProps {
  /** Paires libellé / valeur ; les valeurs absentes sont ignorées. */
  items: readonly (readonly [label: string, value: string | number | undefined | null])[];
}

/**
 * Arguments secondaires d'un appel d'outil (dossier, filtre, délai…) : ceux que l'en-tête
 * ne dit pas, en une rangée discrète au-dessus du résultat.
 */
export function ToolParams({ items }: ToolParamsProps) {
  const present = items.filter(([, value]) => value !== undefined && value !== null && value !== '');
  if (present.length === 0) return null;
  return (
    <dl className="thread-params">
      {present.map(([label, value]) => (
        <div key={label} className="thread-param">
          <dt className="label">{label}</dt>
          <dd className="selectable">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
