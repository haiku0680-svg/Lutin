import { Check, ChevronDown, Cpu, RefreshCw, Sparkles } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { api } from '@/api/endpoints';
import type { ModelInfo } from '@/api/types';
import { groupModels, isFreeModel, modelKey, modelRef, statusBadge } from '@/features/composer/models';
import type { ModelSelection } from '@/features/composer/use-model-selection';
import { formatCompact, formatModelRef } from '@/lib/format';
import { usePopoverFocus } from '@/features/composer/use-popover-focus';
import { useResource } from '@/lib/use-resource';
import { useAppStore } from '@/state/app-store';
import { Badge } from '@/ui/badge';
import { Button } from '@/ui/button';
import { SearchInput } from '@/ui/field';
import { Popover } from '@/ui/popover';
import { EmptyState, ErrorState, LoadingState } from '@/ui/states';
import { ProviderMark } from '@/features/composer/provider-mark';

interface ModelPickerProps {
  selection: ModelSelection;
  disabled?: boolean;
}

/** Choix du modèle : un bouton qui nomme le modèle en vigueur, et sa liste avec recherche. */
export function ModelPicker({ selection, disabled = false }: ModelPickerProps) {
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  usePopoverFocus(open, '.composer-models');
  const status = useAppStore((state) => state.catalog.status);
  const directory = useAppStore((state) => state.catalog.directory);
  const autoModelEnabled = useAppStore((state) => state.autoModelEnabled);

  // Le catalogue ne donne que l'identifiant des fournisseurs. Leurs noms sont chargés avec
  // le compositeur, pour que la liste les affiche dès sa première ouverture ; s'ils
  // manquent (erreur comprise), les identifiants font l'affaire.
  const providers = useResource(`composer-providers|${directory ?? ''}`, () => api.providers.list(directory));
  const providerNames = useMemo(() => {
    const names: Record<string, string> = {};
    for (const provider of providers.data ?? []) {
      if (typeof provider.name === 'string' && provider.name.trim().length > 0) names[provider.id] = provider.name;
    }
    return names;
  }, [providers.data]);

  const { ref, model } = selection;
  let label = status === 'ready' || status === 'error' ? 'Modèle par défaut' : 'Modèle…';
  if (autoModelEnabled) label = 'Auto · gratuit';
  // Le niveau de réflexion a son propre sélecteur : ici, seulement le modèle.
  if (!autoModelEnabled && ref) label = model?.name ?? formatModelRef({ id: ref.id, providerID: ref.providerID });

  return (
    <>
      <Button
        ref={anchorRef}
        variant="ghost"
        size="sm"
        className="composer-picker"
        icon={autoModelEnabled ? <Sparkles aria-hidden="true" /> : ref ? <ProviderMark providerID={ref.providerID} providerName={providerNames[ref.providerID]} /> : <Cpu aria-hidden="true" />}
        trailing={<ChevronDown className="composer-picker-chevron" aria-hidden="true" />}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Modèle : ${label}`}
        title={autoModelEnabled ? 'Auto · modèles gratuits du catalogue' : ref ? `Modèle : ${formatModelRef({ id: ref.id, providerID: ref.providerID })}` : 'Modèle par défaut du serveur'}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        {label}
      </Button>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchorRef}
        placement="top-start"
        label="Choisir le modèle"
        className="composer-models"
      >
        <ModelList selection={selection} providerNames={providerNames} onClose={() => setOpen(false)} />
      </Popover>
    </>
  );
}

interface ModelListProps {
  selection: ModelSelection;
  providerNames: Readonly<Record<string, string>>;
  onClose: () => void;
}

function ModelList({ selection, providerNames, onClose }: ModelListProps) {
  const listId = useId();
  const models = useAppStore((state) => state.catalog.models);
  const status = useAppStore((state) => state.catalog.status);
  const autoModelEnabled = useAppStore((state) => state.autoModelEnabled);
  const [query, setQuery] = useState('');
  const currentKey = !autoModelEnabled && selection.ref ? modelKey(selection.ref) : null;
  // Curseur du clavier : il part du modèle en vigueur, puis de la première ligne à chaque recherche.
  const [cursorKey, setCursorKey] = useState<string | null>(currentKey);

  const [filters, setFilters] = useState<string[]>([]);
  const groups = useMemo(() => groupModels(models.filter((model) =>
    (!filters.includes('Gratuit') || isFreeModel(model))
    && (!filters.includes('Vision') || model.capabilities.input.includes('image'))
    && (!filters.includes('Outils') || model.capabilities.tools)
    && (!filters.includes('1 M+') || model.limit.context >= 1_000_000)
  ), providerNames, query), [models, providerNames, query, filters]);
  const flat = useMemo(() => groups.flatMap((group) => group.models), [groups]);
  const cursorIndex = Math.max(
    0,
    flat.findIndex((model) => modelKey(model) === cursorKey),
  );
  const optionId = (index: number): string => `${listId}-option-${index}`;

  const firstScroll = useRef(true);
  useEffect(() => {
    // À l'ouverture, le modèle en vigueur se montre avec ce qui l'entoure ; ensuite la
    // liste ne défile que du strict nécessaire pour suivre le curseur.
    document.getElementById(`${listId}-option-${cursorIndex}`)?.scrollIntoView({ block: firstScroll.current ? 'center' : 'nearest' });
    firstScroll.current = false;
  }, [listId, cursorIndex, query, filters]);

  const pick = (model: ModelInfo): void => {
    // Le niveau de réflexion suit le changement de modèle quand le nouveau le propose aussi.
    if (modelKey(model) !== currentKey) selection.apply(modelRef(model, selection.ref?.variant));
    onClose();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (flat.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = flat[(cursorIndex + step + flat.length) % flat.length];
      if (next) setCursorKey(modelKey(next));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = flat[cursorIndex];
      if (target) pick(target);
    }
  };

  if (models.length === 0) {
    if (status === 'error') {
      return (
        <ErrorState
          compact
          title="Impossible de charger les modèles"
          onRetry={() => void useAppStore.getState().loadCatalog()}
        />
      );
    }
    if (status !== 'ready') return <LoadingState compact label="Chargement des modèles…" />;
    return (
      <EmptyState
        compact
        title="Aucun modèle disponible"
        description="Connectez un fournisseur dans OpenCode pour en voir ici."
      />
    );
  }

  let index = -1;
  return (
    <>
      <div className="composer-models-search">
        <SearchInput
          value={query}
          onChange={(value) => {
            setQuery(value);
            setCursorKey(null);
          }}
          label="Rechercher un modèle"
          placeholder="Rechercher un modèle…"
          data-autofocus=""
          aria-controls={listId}
          aria-activedescendant={flat.length > 0 ? optionId(cursorIndex) : undefined}
          onKeyDown={onKeyDown}
        />
      </div>
      <button
        type="button"
        className="composer-auto-model-option"
        aria-pressed={autoModelEnabled}
        data-selected={autoModelEnabled || undefined}
        title="Auto ne choisit que des modeles a 0 EUR selon le catalogue et ne bascule jamais sur un modele payant"
        onClick={() => {
          useAppStore.getState().setAutoModelEnabled(true);
          onClose();
        }}
      >
        <Sparkles aria-hidden="true" />
        <span><strong>Auto · gratuit</strong><small>Choisit un modèle adapté à chaque demande</small></span>
        {autoModelEnabled ? <Check aria-hidden="true" /> : null}
      </button>
      <div className="model-filters" role="group" aria-label="Filtrer les modèles">
        {['Gratuit', 'Vision', 'Outils', '1 M+'].map((name) => (
          <button key={name} type="button" aria-pressed={filters.includes(name)}
            title={name === '1 M+' ? 'Au moins un million de tokens de contexte' : name}
            onClick={() => {
              setCursorKey(null);
              setFilters((prev) => prev.includes(name) ? prev.filter((v) => v !== name) : [...prev, name]);
            }}>{name}</button>
        ))}
        <span aria-live="polite">{flat.length}</span>
        <button type="button" aria-label="Actualiser les modèles" disabled={status === 'loading'}
          onClick={() => void useAppStore.getState().loadCatalog()}><RefreshCw size={14} /></button>
      </div>
      {!autoModelEnabled && selection.model ? <div className="composer-model-current">
        <ProviderMark providerID={selection.model.providerID} providerName={providerNames[selection.model.providerID]} />
        <div className="composer-model-current-copy">
          <strong className="truncate">{selection.model.name}</strong>
          <span className="truncate">{providerNames[selection.model.providerID] ?? selection.model.providerID} · {formatCompact(selection.model.limit.context)} contexte</span>
        </div>
        <div className="composer-model-current-tags">
          {isFreeModel(selection.model) ? <Badge tone="ok">0 $</Badge> : null}
          {selection.model.capabilities.input.includes('image') ? <Badge tone="info">Vision</Badge> : null}
          {selection.model.capabilities.tools ? <Badge>Outils</Badge> : null}
        </div>
      </div> : null}
      {flat.length === 0 ? (
        <EmptyState compact title="Aucun modèle ne correspond" description="Modifiez la recherche ou désactivez un filtre." />
      ) : (
        <div id={listId} role="listbox" aria-label="Modèles" className="composer-models-list scroll-y">
          {groups.map((group) => (
            <div key={group.providerID} role="group" aria-labelledby={`${listId}-group-${group.providerID}`}>
              <div className="composer-models-heading" role="presentation">
                <span id={`${listId}-group-${group.providerID}`} className="label truncate">
                  <ProviderMark providerID={group.providerID} providerName={group.label} small /> {group.label}
                </span>
                <span className="label" aria-hidden="true">
                  Contexte
                </span>
              </div>
              {group.models.map((model) => {
                index += 1;
                const position = index;
                const key = modelKey(model);
                const status = statusBadge(model.status);
                return (
                  <div
                    key={key}
                    id={optionId(position)}
                    role="option"
                    aria-selected={key === currentKey}
                    className="composer-model"
                    data-active={position === cursorIndex || undefined}
                    title={key}
                    onMouseMove={() => {
                      if (position !== cursorIndex) setCursorKey(key);
                    }}
                    onClick={() => pick(model)}
                  >
                    <span className="composer-model-check" aria-hidden="true">
                      {key === currentKey ? <Check /> : null}
                    </span>
                    <ProviderMark providerID={model.providerID} providerName={providerNames[model.providerID]} small />
                    <span className="composer-model-name truncate">{model.name}</span>
                    {isFreeModel(model) ? <Badge tone="ok">gratuit</Badge> : null}
                    {status ? <Badge tone={status.tone}>{status.label}</Badge> : null}
                    <span className="composer-model-context num">
                      <span className="sr-only">contexte </span>
                      {formatCompact(model.limit.context)}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
