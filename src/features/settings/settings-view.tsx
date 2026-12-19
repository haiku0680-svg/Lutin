import {
  Cpu,
  FileCog,
  Info,
  Keyboard,
  Palette,
  Plug,
  Puzzle,
  Server,
  ShieldCheck,
  Volume2,
  type LucideIcon,
} from 'lucide-react';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { LutinSprite } from '@/features/lutin/lutin-sprite';
import { LUTIN_VERSION } from '@/features/settings/app-info';
import { AboutSection } from '@/features/settings/section-about';
import { AppearanceSection } from '@/features/settings/section-appearance';
import { ConfigSection } from '@/features/settings/section-config';
import { ExtensionsSection } from '@/features/settings/section-extensions';
import { LutinSection } from '@/features/settings/section-lutin';
import { McpSection } from '@/features/settings/section-mcp';
import { ModelsSection } from '@/features/settings/section-models';
import { PermissionsSection } from '@/features/settings/section-permissions';
import { ServerSection } from '@/features/settings/section-server';
import { ShortcutsSection } from '@/features/settings/section-shortcuts';
import {
  DEFAULT_SECTION,
  isSectionID,
  layoutForWidth,
  rovingTarget,
  sectionLabel,
  SECTIONS,
  type SectionID,
  type SettingsLayout,
} from '@/features/settings/settings-sections';
import { VoiceSection } from '@/features/voice/voice-settings';
import { cx } from '@/lib/cx';
import { loadPreference, savePreference } from '@/lib/storage';
import { ErrorBoundary } from '@/ui/error-boundary';
import { tabIDs } from '@/ui/tabs';
import '@/features/settings/settings.css';

/** La dernière section ouverte est retenue : un redémarrage du serveur remonte toute la vue. */
const SECTION_PREFERENCE = 'settings.section';
const ID_PREFIX = 'settings';

/** Icône de chaque section ; celle du lutin est le lutin lui-même. */
const SECTION_ICONS: Record<Exclude<SectionID, 'lutin'>, LucideIcon> = {
  appearance: Palette,
  voice: Volume2,
  server: Server,
  models: Cpu,
  extensions: Puzzle,
  mcp: Plug,
  permissions: ShieldCheck,
  config: FileCog,
  shortcuts: Keyboard,
  about: Info,
};

function SectionIcon({ id }: { id: SectionID }) {
  if (id === 'lutin') {
    return (
      <span className="settings-tab-lutin">
        <LutinSprite scale={1} animated={false} />
      </span>
    );
  }
  const Icon = SECTION_ICONS[id];
  return <Icon aria-hidden="true" />;
}

function renderSection(id: SectionID): ReactNode {
  switch (id) {
    case 'appearance':
      return <AppearanceSection />;
    case 'lutin':
      return <LutinSection />;
    case 'voice':
      return <VoiceSection />;
    case 'server':
      return <ServerSection />;
    case 'models':
      return <ModelsSection />;
    case 'extensions':
      return <ExtensionsSection />;
    case 'mcp':
      return <McpSection />;
    case 'permissions':
      return <PermissionsSection />;
    case 'config':
      return <ConfigSection />;
    case 'shortcuts':
      return <ShortcutsSection />;
    case 'about':
      return <AboutSection />;
  }
}

/** Les réglages : la liste des sections à gauche (ou au-dessus quand la place manque), le contenu à côté. */
export function SettingsView() {
  const rootRef = useRef<HTMLDivElement>(null);
  const [section, setSection] = useState<SectionID>(() =>
    loadPreference(SECTION_PREFERENCE, DEFAULT_SECTION, isSectionID),
  );
  const [layout, setLayout] = useState<SettingsLayout>('side');

  // La disposition dépend de la largeur de la zone, pas de celle de la fenêtre. Elle est
  // mesurée avant le premier affichage, pour ne pas montrer la mauvaise un instant.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    setLayout(layoutForWidth(root.getBoundingClientRect().width));
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) setLayout(layoutForWidth(entry.contentRect.width));
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  const select = (id: SectionID): void => {
    setSection(id);
    savePreference(SECTION_PREFERENCE, id);
  };

  const onTabsKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const current = tabs.findIndex((tab) => tab === document.activeElement);
    const target = rovingTarget(event.key, current, tabs.length);
    const next = target === null ? undefined : SECTIONS[target];
    if (target === null || !next) return;
    event.preventDefault();
    tabs[target]?.focus();
    select(next.id);
  };

  const ids = tabIDs(ID_PREFIX, section);

  return (
    <div ref={rootRef} className="settings" data-layout={layout}>
      <div className="settings-nav">
        <header className={cx('settings-nav-head', layout === 'stacked' && 'sr-only')}>
          <h1 className="label">Réglages</h1>
        </header>
        <div
          className="settings-tabs"
          role="tablist"
          aria-label="Sections des réglages"
          aria-orientation={layout === 'side' ? 'vertical' : 'horizontal'}
          onKeyDown={onTabsKeyDown}
        >
          {SECTIONS.map((item) => {
            const selected = item.id === section;
            const itemIDs = tabIDs(ID_PREFIX, item.id);
            return (
              <button
                key={item.id}
                id={itemIDs.tab}
                type="button"
                role="tab"
                className="settings-tab"
                aria-selected={selected}
                aria-controls={selected ? itemIDs.panel : undefined}
                tabIndex={selected ? 0 : -1}
                onClick={() => select(item.id)}
              >
                <SectionIcon id={item.id} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
        <p className="settings-nav-foot">Lutin {LUTIN_VERSION}</p>
      </div>

      {/* La clé remonte le panneau à chaque changement de section : il repart du haut. */}
      <div
        key={section}
        id={ids.panel}
        className="settings-main scroll-y"
        role="tabpanel"
        aria-labelledby={ids.tab}
        tabIndex={0}
      >
        <ErrorBoundary what={`la section « ${sectionLabel(section)} »`}>{renderSection(section)}</ErrorBoundary>
      </div>
    </div>
  );
}
