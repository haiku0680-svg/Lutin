import { Play, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { LutinSprite, moodSentence } from '@/features/lutin/lutin-sprite';
import { Scanner, scannerForMood } from '@/features/lutin/scanner';
import { CANVAS, MOODS, SPRITE_FPS } from '@/features/lutin/sprite-frames';
import {
  litPixelCount,
  MOOD_NOTES,
  moodName,
  nextMood,
  poseCount,
  scannerSentence,
} from '@/features/settings/mood-notes';
import { RadioGrid } from '@/features/settings/radio-grid';
import { SectionPage, SettingsGroup } from '@/features/settings/section-layout';
import { plural } from '@/lib/format';
import { useAppStore } from '@/state/app-store';
import type { Mood } from '@/state/session-reducer';
import { THEMES, themeInfo, type ThemeID } from '@/state/theme';
import { Button } from '@/ui/button';

/** Temps passé sur chaque humeur pendant le défilé : assez pour voir sa boucle d'animation. */
const PARADE_STEP_MS = 2400;

const THEME_IDS: readonly ThemeID[] = THEMES.map((theme) => theme.id);

const STATS: readonly { id: string; value: string; label: string }[] = [
  { id: 'moods', value: String(MOODS.length), label: 'humeurs' },
  { id: 'canvas', value: `${CANVAS}×${CANVAS}`, label: 'pixels de canevas' },
  { id: 'fps', value: String(SPRITE_FPS), label: 'images par seconde' },
  { id: 'drawings', value: String(MOODS.reduce((total, mood) => total + poseCount(mood), 0)), label: 'dessins en tout' },
];

/** Section « Le lutin » : la mascotte sous toutes ses humeurs, et dans tous ses costumes. */
export function LutinSection() {
  const themeID = useAppStore((state) => state.themeID);
  const setTheme = useAppStore((state) => state.setTheme);
  const reportError = useAppStore((state) => state.reportError);
  // On ouvre sur une humeur qui bouge : au repos, le lutin ne fait que cligner des yeux.
  const [mood, setMood] = useState<Mood>('working');
  const [parade, setParade] = useState(false);

  useEffect(() => {
    if (!parade) return undefined;
    const timer = setInterval(() => setMood((current) => nextMood(MOODS, current)), PARADE_STEP_MS);
    return () => clearInterval(timer);
  }, [parade]);

  const pickMood = (next: Mood): void => {
    // Choisir une humeur à la main, c'est vouloir la regarder : le défilé s'arrête.
    setParade(false);
    setMood(next);
  };

  const toggleParade = (): void => {
    // Le premier pas est immédiat, pour que le clic se voie sans attendre.
    if (!parade) setMood(nextMood(MOODS, mood));
    setParade(!parade);
  };

  const wear = (id: ThemeID): void => {
    if (id === themeID) return;
    try {
      setTheme(id);
    } catch (error) {
      reportError('Impossible de changer de thème', error);
    }
  };

  const note = MOOD_NOTES[mood];
  const scanner = scannerForMood(mood);

  return (
    <SectionPage
      title="Le lutin"
      lead="La mascotte de Lutin montre en un coup d’œil ce que fait l’agent. Choisissez une humeur pour la voir de près."
    >
      <SettingsGroup
        title="Humeurs"
        actions={
          <Button size="sm" icon={parade ? <Square /> : <Play />} onClick={toggleParade}>
            {parade ? 'Arrêter le défilé' : 'Lancer le défilé'}
          </Button>
        }
      >
        <div className="settings-stage notch">
          <div className="settings-stage-scene grid-dots">
            <LutinSprite mood={mood} scale={12} />
          </div>
          <div className="settings-stage-notes">
            <p className="label">
              Humeur {MOODS.indexOf(mood) + 1} sur {MOODS.length}
            </p>
            <p className="settings-stage-title">{moodSentence(mood)}</p>
            <p className="settings-stage-scanner">
              <Scanner mode={scanner.mode} tone={scanner.tone} size="lg" />
              <span>{scannerSentence(scanner.mode)}</span>
            </p>
            <dl className="settings-stage-facts">
              <div>
                <dt className="label">Quand</dt>
                <dd>{note.when}</dd>
              </div>
              <div>
                <dt className="label">Ce qu’il fait</dt>
                <dd>{note.gesture}</dd>
              </div>
            </dl>
            <p className="settings-stage-count">
              {plural(poseCount(mood), 'dessin')} · {plural(litPixelCount(mood), 'pixel allumé', 'pixels allumés')}
            </p>
          </div>
        </div>

        <RadioGrid
          label="Humeur du lutin"
          options={MOODS}
          value={mood}
          onChange={pickMood}
          optionLabel={moodName}
          className="settings-moods"
          optionClassName="settings-mood"
        >
          {(option) => (
            <>
              <LutinSprite mood={option} scale={4} />
              <span className="settings-mood-name truncate">{moodName(option)}</span>
            </>
          )}
        </RadioGrid>
      </SettingsGroup>

      <SettingsGroup title="En chiffres">
        <dl className="settings-card settings-stats">
          {STATS.map((stat) => (
            <div key={stat.id} className="settings-stat">
              <dt className="label">{stat.label}</dt>
              <dd className="pixel">{stat.value}</dd>
            </div>
          ))}
        </dl>
      </SettingsGroup>

      <SettingsGroup title="Garde-robe" hint="Le lutin change de costume avec le thème. Choisissez-en un pour l’essayer.">
        <RadioGrid
          label="Costume du lutin"
          options={THEME_IDS}
          value={themeID}
          onChange={wear}
          optionLabel={(id) => themeInfo(id).name}
          className="settings-wardrobe"
          optionClassName="settings-costume"
        >
          {(id) => (
            <>
              <span className="settings-costume-figure" data-theme={id} aria-hidden="true">
                <LutinSprite mood={mood} scale={4} />
              </span>
              <span className="settings-costume-name truncate">{themeInfo(id).name}</span>
            </>
          )}
        </RadioGrid>
      </SettingsGroup>
    </SectionPage>
  );
}
