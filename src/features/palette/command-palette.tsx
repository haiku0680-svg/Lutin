import { RotateCw, Search } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { Scanner } from '@/features/lutin/scanner';
import type { PaletteEntry } from '@/features/palette/entries';
import { queryTerms } from '@/features/palette/fuzzy';
import { isNavigationKey, nextIndex } from '@/features/palette/navigation';
import { PaletteEmpty } from '@/features/palette/palette-empty';
import { PaletteOption } from '@/features/palette/palette-option';
import { FOCUSED_MODES, MODE_PREFIXES, parseQuery, withMode, type FocusedMode } from '@/features/palette/query';
import { buildSections, type Hit } from '@/features/palette/results';
import { usePaletteSources, type SourceFailure } from '@/features/palette/use-palette-sources';
import { plural } from '@/lib/format';
import { openProjectFolder } from '@/state/actions';
import { useAppStore } from '@/state/app-store';
import { useWorkDirectory } from '@/state/session-store';
import { applyTheme, type ThemeID } from '@/state/theme';
import { Kbd } from '@/ui/badge';
import { Modal } from '@/ui/dialog';
import '@/features/palette/palette.css';

const MODE_LABELS: Readonly<Record<FocusedMode, string>> = {
  actions: 'actions',
  sessions: 'conversations',
  files: 'fichiers',
  themes: 'thèmes',
};

const PLACEHOLDER = 'Rechercher… ou commencez par > actions, # conversations, @ fichiers, : thèmes';

/** Hauteur d'une ligne de résultat (voir `palette.css`) : sert au saut de page. */
const OPTION_HEIGHT = 32;

/**
 * Palette de commandes : un champ, une liste. Montée par la coque en permanence, elle
 * n'existe vraiment que pendant qu'elle est ouverte ; son état repart donc de zéro à
 * chaque ouverture.
 */
export function CommandPalette() {
  const open = useAppStore((state) => state.paletteOpen);
  const setPaletteOpen = useAppStore((state) => state.setPaletteOpen);
  const close = useCallback(() => setPaletteOpen(false), [setPaletteOpen]);
  return (
    <Modal open={open} onClose={close} label="Palette de commandes" align="top" width={640} className="palette notch">
      <PalettePanel onClose={close} />
    </Modal>
  );
}

interface PalettePanelProps {
  onClose: () => void;
}

function PalettePanel({ onClose }: PalettePanelProps) {
  const [input, setInput] = useState('');
  const [activeID, setActiveID] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Seuls les déplacements au clavier font défiler la liste : le survol ne doit jamais la
  // faire bouger sous la souris.
  const revealRef = useRef(false);
  const baseID = useId();
  const listID = `${baseID}-list`;

  const directory = useWorkDirectory();
  const { mode, text } = parseQuery(input);
  const terms = useMemo(() => queryTerms(text), [text]);
  const { sources, pending, failures } = usePaletteSources(mode, text, directory);
  const sections = useMemo(() => buildSections(mode, terms, sources), [mode, terms, sources]);

  const flat = useMemo(() => sections.flatMap((section) => section.hits), [sections]);
  // La sélection suit une entrée, pas une position : quand les résultats du serveur
  // complètent la liste, la ligne choisie reste choisie.
  const found = activeID === null ? -1 : flat.findIndex((hit) => hit.entry.id === activeID);
  const activeIndex = found === -1 ? defaultIndex(flat, mode === 'themes' && terms.length === 0) : found;
  const active: Hit<PaletteEntry> | undefined = flat[activeIndex];
  const optionID = (index: number): string => `${baseID}-option-${index}`;

  // Aperçu en direct : le thème parcouru s'applique à toute l'app. En quittant la ligne, ou
  // en fermant la palette, on revient au thème enregistré (le nouveau si on l'a choisi).
  // Hors du mode thèmes, il faut l'avoir choisi : un thème qui passe en tête pendant la
  // frappe ne doit pas repeindre l'écran à chaque lettre.
  const browsing = mode === 'themes' || found !== -1;
  const previewTheme: ThemeID | undefined = browsing ? active?.entry.themeID : undefined;
  useEffect(() => {
    if (previewTheme !== undefined) applyTheme(previewTheme);
    else applyTheme(useAppStore.getState().themeID);
  }, [previewTheme]);
  useEffect(() => () => applyTheme(useAppStore.getState().themeID), []);

  useEffect(() => {
    if (!revealRef.current) return;
    revealRef.current = false;
    const list = listRef.current;
    if (!list) return;
    // En tête de liste, on remonte jusqu'au titre de la première section.
    if (activeIndex === 0) {
      list.scrollTop = 0;
      return;
    }
    list.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const changeInput = (value: string): void => {
    setInput(value);
    setActiveID(null);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  const execute = (hit: Hit<PaletteEntry> | undefined): void => {
    if (!hit) return;
    // La palette se ferme d'abord, de façon synchrone : le focus revient à sa place avant
    // que l'action ne le déplace (vers le compositeur, un fichier…), et le thème choisi
    // s'applique par-dessus l'aperçu sans clignoter.
    flushSync(onClose);
    hit.entry.run();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      execute(active);
      return;
    }
    // Avec Maj, Début et Fin gardent leur sens dans le champ (sélectionner le texte).
    if (!isNavigationKey(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (flat.length === 0) return;
    event.preventDefault();
    const pageSize = Math.max(1, Math.floor((listRef.current?.clientHeight ?? OPTION_HEIGHT * 10) / OPTION_HEIGHT) - 1);
    const next = nextIndex(activeIndex, flat.length, event.key, pageSize);
    const target = flat[next];
    if (!target) return;
    revealRef.current = true;
    setActiveID(target.entry.id);
  };

  const switchMode = (target: FocusedMode): void => {
    changeInput(withMode(input, mode === target ? 'all' : target));
    inputRef.current?.focus();
  };

  const failure = mergeFailures(failures);
  const hasResults = flat.length > 0;
  // Annoncé avec mesure : « Recherche… » seulement quand rien n'est encore affiché, sinon
  // chaque lettre tapée produirait deux annonces (« Recherche… » puis le compte).
  // En échec sans résultat, c'est l'alerte d'erreur qui parle : « 0 résultat » laisserait
  // croire que la recherche a abouti.
  const status =
    pending && !hasResults
      ? 'Recherche…'
      : terms.length > 0 && !pending && (hasResults || !failure)
        ? plural(flat.length, 'résultat')
        : '';

  let position = 0;
  return (
    <div
      className="palette-panel"
      onPointerDown={(event) => {
        // Le focus reste dans le champ, où que l'on clique dans la palette (liste, pied,
        // marges) : sinon il tombe sur le panneau du dialogue, et ni la frappe ni les flèches
        // n'ont plus d'effet. Les clics sur les boutons se déclenchent quand même.
        if (event.target !== inputRef.current) event.preventDefault();
      }}
    >
      <div className="palette-search">
        <Search className="palette-search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          className="palette-input"
          type="text"
          role="combobox"
          aria-label="Rechercher une action, une conversation, un fichier…"
          aria-expanded={hasResults}
          aria-controls={listID}
          aria-autocomplete="list"
          aria-activedescendant={hasResults && activeIndex >= 0 ? optionID(activeIndex) : undefined}
          placeholder={PLACEHOLDER}
          value={input}
          spellCheck={false}
          autoComplete="off"
          data-autofocus=""
          onChange={(event) => changeInput(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <span className="palette-pending" aria-hidden="true">
          {/* Sans résultat, c'est la zone de la liste qui montre la recherche en cours. */}
          {pending && hasResults ? <Scanner size="sm" /> : null}
        </span>
      </div>

      <div className="palette-body">
        <div
          ref={listRef}
          id={listID}
          className="palette-list scroll-y"
          role="listbox"
          aria-label="Résultats"
          hidden={!hasResults}
        >
          {sections.map((section) => {
            const labelID = `${baseID}-${section.id}`;
            return (
              <div key={section.id} className="palette-section" role="group" aria-labelledby={labelID}>
                <div id={labelID} className="palette-section-label label" role="presentation">
                  <span>{section.label}</span>
                  {section.total > section.hits.length ? (
                    <span className="palette-section-count num">
                      {section.hits.length} sur {section.total}
                    </span>
                  ) : null}
                </div>
                {section.hits.map((hit) => {
                  const index = position;
                  position += 1;
                  return (
                    <div
                      key={hit.entry.id}
                      className="palette-option-slot"
                      onPointerMove={() => {
                        if (index !== activeIndex) setActiveID(hit.entry.id);
                      }}
                      onClick={() => execute(hit)}
                    >
                      <PaletteOption id={optionID(index)} index={index} hit={hit} active={index === activeIndex} />
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {hasResults ? null : (
          <div className="palette-empty">
            <PaletteEmpty
              mode={mode}
              text={text}
              pending={pending}
              failure={failure}
              hasDirectory={directory !== null}
              onOpenProject={() => execute(projectOpener)}
            />
          </div>
        )}
      </div>

      {hasResults && failure ? (
        <div className="palette-notice" role="alert">
          <span className="truncate" title={failure.message}>
            {failure.title}
          </span>
          <button type="button" className="palette-notice-retry" onClick={failure.retry}>
            <RotateCw aria-hidden="true" />
            Réessayer
          </button>
        </div>
      ) : null}

      <footer className="palette-footer">
        <div className="palette-modes" role="group" aria-label="Restreindre la recherche">
          {FOCUSED_MODES.map((item) => (
            <button
              key={item}
              type="button"
              className="palette-mode"
              aria-pressed={mode === item}
              tabIndex={-1}
              title={`Chercher seulement les ${MODE_LABELS[item]}`}
              onClick={() => switchMode(item)}
            >
              <span className="palette-mode-prefix mono">{MODE_PREFIXES[item]}</span>
              {MODE_LABELS[item]}
            </button>
          ))}
        </div>
        <div className="palette-keys" aria-hidden="true">
          <span className="palette-key">
            <Kbd keys="ArrowUp" />
            <Kbd keys="ArrowDown" />
          </span>
          {active ? (
            <span className="palette-key">
              <Kbd keys="Enter" />
              {active.entry.verb}
            </span>
          ) : null}
          <span className="palette-key">
            <Kbd keys="Escape" />
            fermer
          </span>
        </div>
      </footer>

      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>
    </div>
  );
}

/** Plusieurs sources en échec : un seul message, et « Réessayer » les relance toutes. */
function mergeFailures(failures: readonly SourceFailure[]): SourceFailure | undefined {
  const [first] = failures;
  if (!first || failures.length === 1) return first;
  return {
    id: first.id,
    title: 'Recherche incomplète',
    message: first.message,
    retry: () => {
      for (const failure of failures) failure.retry();
    },
  };
}

/**
 * Ligne sélectionnée tant que l'utilisateur n'en a pas choisi : la première, sauf dans la
 * liste des thèmes, qui s'ouvre sur le thème en place pour que rien ne change à l'écran.
 */
function defaultIndex(flat: readonly Hit<PaletteEntry>[], onCurrent: boolean): number {
  if (flat.length === 0) return -1;
  if (!onCurrent) return 0;
  return Math.max(0, flat.findIndex((hit) => hit.entry.current === true));
}

/** Entrée fictive : ouvrir un dossier depuis l'état « aucun projet », comme une action de la liste. */
const projectOpener: Hit<PaletteEntry> = {
  entry: {
    id: 'palette:open-project',
    kind: 'action',
    title: 'Ouvrir un dossier…',
    verb: 'ouvrir',
    run: () => {
      openProjectFolder().catch((error: unknown) => useAppStore.getState().reportError('Impossible d’ouvrir le dossier', error));
    },
  },
  score: 0,
  titleRanges: [],
  subtitleRanges: [],
};
