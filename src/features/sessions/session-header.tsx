import { FileUp, Folder, Folders, SquarePen } from 'lucide-react';
import type { KeyboardEvent, Ref } from 'react';
import type { ScopeChoice } from '@/features/sessions/scope-choice';
import type { Density } from '@/features/sessions/sidebar-density';
import { shortcutLabel } from '@/lib/hotkeys';
import { APP_ACTIONS, startNewConversation } from '@/state/actions';
import { Kbd } from '@/ui/badge';
import { Button } from '@/ui/button';
import { SearchInput } from '@/ui/field';
import { PanelHeader } from '@/ui/states';
import { Segmented, type SegmentOption } from '@/ui/tabs';

// Le raccourci affiché est celui du registre des actions : une seule source.
const NEW_SHORTCUT = APP_ACTIONS.find((action) => action.id === 'session.new')?.keys;

interface SessionHeaderProps {
  /** Nombre de conversations affichées, déjà mis en forme ; `null` quand il n'y a rien à compter. */
  count: string | null;
  /** `null` : aucun dossier de projet n'est choisi, il n'y a pas de périmètre à proposer. */
  scope: ScopeChoice | null;
  onScopeChange: (scope: ScopeChoice) => void;
  query: string;
  onQueryChange: (query: string) => void;
  onSearchKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  searchRef?: Ref<HTMLInputElement>;
  density: Density;
  onImport: () => void;
}

/** En-tête de la liste : titre, périmètre, nouvelle conversation et recherche. */
export function SessionHeader({
  count,
  scope,
  onScopeChange,
  query,
  onQueryChange,
  onSearchKeyDown,
  searchRef,
  density,
  onImport,
}: SessionHeaderProps) {
  // À l'étroit, le choix du périmètre se réduit à deux icônes ; leur nom reste lu et en infobulle.
  const compact = density === 'narrow';
  const showShortcut = density === 'wide';
  const options: SegmentOption<ScopeChoice>[] = [
    {
      value: 'project',
      label: 'Ce projet',
      icon: compact ? <Folder aria-hidden="true" /> : undefined,
      title: 'Conversations du projet courant',
    },
    {
      value: 'all',
      label: 'Tous',
      icon: compact ? <Folders aria-hidden="true" /> : undefined,
      title: 'Conversations de tous les projets',
    },
  ];

  return (
    <div className="sessions-header">
      <PanelHeader
        className="sessions-title"
        title="Conversations"
        meta={density === 'wide' && count !== null ? <span className="num">{count}</span> : undefined}
        actions={
          scope !== null ? (
            <Segmented
              options={options}
              value={scope}
              onChange={onScopeChange}
              label="Conversations à afficher"
              size="sm"
              iconOnly={compact}
            />
          ) : undefined
        }
      />
      <div className="sessions-tools">
        <Button
          block
          icon={<SquarePen aria-hidden="true" />}
          trailing={showShortcut && NEW_SHORTCUT ? <Kbd keys={NEW_SHORTCUT} /> : undefined}
          // Quand la place manque pour l'afficher, le raccourci reste rappelé en infobulle.
          title={!showShortcut && NEW_SHORTCUT ? `Nouvelle conversation (${shortcutLabel(NEW_SHORTCUT)})` : undefined}
          onClick={startNewConversation}
        >
          Nouvelle conversation
        </Button>
        <Button block icon={<FileUp aria-hidden="true" />} onClick={onImport}>
          Importer des conversations
        </Button>
        <SearchInput
          ref={searchRef}
          value={query}
          onChange={onQueryChange}
          label="Rechercher une conversation par son titre"
          placeholder="Rechercher…"
          onKeyDown={onSearchKeyDown}
        />
      </div>
    </div>
  );
}
