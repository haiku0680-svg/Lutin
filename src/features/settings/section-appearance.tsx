import { useId, useState } from 'react';
import { RadioGrid } from '@/features/settings/radio-grid';
import { SectionPage, SettingsGroup } from '@/features/settings/section-layout';
import { ThemePreview } from '@/features/settings/theme-preview';
import { APP_ACTIONS } from '@/state/actions';
import { useAppStore } from '@/state/app-store';
import { THEMES, themeInfo, type ThemeID } from '@/state/theme';
import { Badge, Kbd, type Tone } from '@/ui/badge';
import { Switch } from '@/ui/field';

const THEME_IDS: readonly ThemeID[] = THEMES.map((theme) => theme.id);

const NEXT_THEME = APP_ACTIONS.find((action) => action.id === 'theme.next');

const SCHEME_LABELS = { dark: 'Sombre', light: 'Clair' } as const;

/** Ce que chaque couleur veut dire dans l'app, quel que soit le thème. */
const COLOR_MEANINGS: readonly { tone: Tone; name: string; meaning: string }[] = [
  { tone: 'accent', name: 'Accent', meaning: 'L’action principale, la sélection, le lutin qui écrit' },
  { tone: 'think', name: 'Réflexion', meaning: 'Le modèle réfléchit' },
  { tone: 'info', name: 'Travail', meaning: 'Un outil est en cours' },
  { tone: 'warn', name: 'Attente', meaning: 'L’agent a besoin de vous' },
  { tone: 'ok', name: 'Réussite', meaning: 'L’agent a terminé sans erreur' },
  { tone: 'err', name: 'Erreur', meaning: 'Quelque chose a échoué' },
];

/** Section « Apparence » : la galerie des thèmes, et la légende des couleurs du thème courant. */
export function AppearanceSection() {
  const themeID = useAppStore((state) => state.themeID);
  const setTheme = useAppStore((state) => state.setTheme);
  const reportError = useAppStore((state) => state.reportError);
  const snowfallEnabled = useAppStore((state) => state.snowfallEnabled);
  const setSnowfallEnabled = useAppStore((state) => state.setSnowfallEnabled);
  const [hovered, setHovered] = useState<ThemeID | null>(null);
  const taglineID = useId();

  const choose = (id: ThemeID): void => {
    if (id === themeID) return;
    try {
      setTheme(id);
    } catch (error) {
      reportError('Impossible de changer de thème', error);
    }
  };

  return (
    <SectionPage
      title="Apparence"
      lead="Six thèmes, quatre sombres et deux clairs. Le changement s’applique tout de suite, partout dans Lutin."
    >
      <SettingsGroup
        title="Thème"
        meta={themeInfo(themeID).name}
        actions={
          NEXT_THEME?.keys ? (
            <span className="settings-keyhint">
              <Kbd keys={NEXT_THEME.keys} />
              {NEXT_THEME.title}
            </span>
          ) : null
        }
      >
        <RadioGrid
          label="Thème de l’interface"
          options={THEME_IDS}
          value={themeID}
          onChange={choose}
          optionLabel={(id) => themeInfo(id).name}
          optionDescribedBy={(id) => `${taglineID}-${id}`}
          className="settings-themes"
          optionClassName="settings-theme"
        >
          {(id, checked) => {
            const theme = themeInfo(id);
            return (
              <span
                className="settings-theme-body"
                onPointerEnter={() => setHovered(id)}
                onPointerLeave={() => setHovered((current) => (current === id ? null : current))}
              >
                <ThemePreview themeID={id} live={checked || hovered === id} />
                <span className="settings-theme-caption">
                  <span className="settings-check" aria-hidden="true" />
                  <span className="settings-theme-name truncate">{theme.name}</span>
                  <span className="label">{SCHEME_LABELS[theme.scheme]}</span>
                  <span id={`${taglineID}-${id}`} className="settings-theme-tagline">
                    {theme.tagline}
                  </span>
                </span>
              </span>
            );
          }}
        </RadioGrid>
      </SettingsGroup>

      <SettingsGroup title="Ambiance d’hiver" hint="Une neige légère et des surfaces plus arrondies dans toute l’interface. Le réglage est mémorisé sur cet appareil.">
        <Switch checked={snowfallEnabled} onChange={setSnowfallEnabled}>Activer l’effet neige et les coins arrondis</Switch>
      </SettingsGroup>

      <SettingsGroup
        title="Le sens des couleurs"
        hint="Chaque thème n’a qu’un accent. Les autres couleurs ne décorent pas : elles disent toujours la même chose."
      >
        <dl className="settings-card settings-legend">
          {COLOR_MEANINGS.map((entry) => (
            <div key={entry.tone} className="settings-legend-item">
              <dt>
                <Badge tone={entry.tone} dot>
                  {entry.name}
                </Badge>
              </dt>
              <dd>{entry.meaning}</dd>
            </div>
          ))}
        </dl>
      </SettingsGroup>
    </SectionPage>
  );
}
