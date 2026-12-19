import { ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { LutinSprite } from '@/features/lutin/lutin-sprite';
import { linkLabel, LUTIN_TAGLINE, LUTIN_VERSION, OPENCODE_DOCS_URL } from '@/features/settings/app-info';
import { CodeValue, FactList, type Fact } from '@/features/settings/fact-list';
import { SectionPage, SettingsGroup } from '@/features/settings/section-layout';
import { serverFacts } from '@/features/settings/server-facts';
import { openExternal } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';

/** Durée du salut du lutin quand on clique dessus. */
const GREETING_MS = 2000;

/** Section « À propos » : Lutin, sa version, celle d'OpenCode, et où en apprendre plus. */
export function AboutSection() {
  const boot = useAppStore((state) => state.boot);
  const reportError = useAppStore((state) => state.reportError);
  const [greeting, setGreeting] = useState(false);

  useEffect(() => {
    if (!greeting) return undefined;
    const timer = setTimeout(() => setGreeting(false), GREETING_MS);
    return () => clearTimeout(timer);
  }, [greeting]);

  // Même lecture prudente que dans la section « Serveur OpenCode ».
  const opencodeVersion =
    boot.phase === 'ready' ? serverFacts(boot.info, undefined).find((fact) => fact.id === 'version') : undefined;

  const facts: Fact[] = [
    { id: 'lutin', term: 'Lutin', value: <CodeValue values={[LUTIN_VERSION]} /> },
    {
      id: 'opencode',
      term: 'OpenCode',
      value: opencodeVersion ? <CodeValue values={opencodeVersion.values} /> : 'Version inconnue',
    },
    {
      id: 'docs',
      term: 'Documentation d’OpenCode',
      value: (
        <a
          className="settings-link"
          href={OPENCODE_DOCS_URL}
          onClick={(event) => {
            // Dans la fenêtre de bureau, un lien ordinaire remplacerait l'app : le navigateur s'en charge.
            event.preventDefault();
            openExternal(OPENCODE_DOCS_URL).catch((error: unknown) =>
              reportError('Impossible d’ouvrir la documentation', error),
            );
          }}
        >
          {linkLabel(OPENCODE_DOCS_URL)}
          <ExternalLink aria-hidden="true" />
          <span className="sr-only">(s’ouvre dans le navigateur)</span>
        </a>
      ),
    },
  ];

  return (
    <SectionPage
      title="À propos"
      lead="Lutin lance un serveur OpenCode sur votre machine et vous montre, en direct, ce que fait l’agent."
    >
      <div className="settings-about notch">
        <button
          type="button"
          className="settings-about-lutin"
          aria-label="Saluer le lutin"
          onClick={() => setGreeting(true)}
        >
          <LutinSprite mood={greeting ? 'done' : 'idle'} scale={8} />
        </button>
        <div className="settings-about-text">
          <p className="settings-about-name pixel">Lutin</p>
          <p className="settings-about-tagline">{LUTIN_TAGLINE}</p>
          <p className="settings-about-version">version {LUTIN_VERSION}</p>
        </div>
      </div>

      <SettingsGroup title="Versions et liens">
        <FactList facts={facts} />
      </SettingsGroup>

      <SettingsGroup title="Colophon">
        <p className="settings-colophon">
          Interface composée en Bricolage Grotesque, étiquettes et code en JetBrains Mono, marque en Pixelify Sans.
          Icônes Lucide. Le lutin, lui, est dessiné à la main, pixel par pixel.
        </p>
      </SettingsGroup>
    </SectionPage>
  );
}
