import { Play, RotateCcw, Square } from 'lucide-react';
import { useId } from 'react';
import { Notice, SectionPage, SettingsGroup } from '@/features/settings/section-layout';
import { SettingsField } from '@/features/settings/settings-field';
import { DictationSettings } from '@/features/voice/dictation-settings';
import {
  DEFAULT_VOICE_PREFS,
  isFrench,
  pickVoice,
  PITCH_RANGE,
  RATE_RANGE,
  voiceLabel,
  VOLUME_RANGE,
  type VoicePrefs,
} from '@/features/voice/voice-prefs';
import { SAMPLE_KEY, SAMPLE_TEXT, useIsReading, useVoiceStore } from '@/features/voice/voice-store';
import { dictationAvailable } from '@/platform/backend';
import { APP_ACTIONS } from '@/state/actions';
import { Kbd } from '@/ui/badge';
import { Button } from '@/ui/button';
import { Switch } from '@/ui/field';
import { LoadingState } from '@/ui/states';
import '@/features/voice/voice.css';

const TOGGLE_ACTION = APP_ACTIONS.find((action) => action.id === 'voice.toggle');
const DICTATE_ACTION = APP_ACTIONS.find((action) => action.id === 'composer.dictate');

const LEAD =
  'Lutin peut transcrire ce que vous dictez au micro et lire à voix haute les réponses de l’agent, avec des moteurs installés sur votre ordinateur. Rien ne quitte votre machine.';

const decimal = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 0 });

interface RangeFieldProps {
  id: string;
  label: string;
  help: string;
  value: number;
  range: { min: number; max: number; step: number };
  format: (value: number) => string;
  onChange: (value: number) => void;
}

/** Curseur avec sa valeur affichée à côté, lue aussi par les lecteurs d'écran. */
function RangeField({ id, label, help, value, range, format, onChange }: RangeFieldProps) {
  return (
    <SettingsField id={id} label={label} help={help}>
      {(control) => (
        <div className="voice-range">
          <input
            id={control.id}
            type="range"
            className="voice-range-input"
            min={range.min}
            max={range.max}
            step={range.step}
            value={value}
            aria-describedby={control.describedBy}
            aria-valuetext={format(value)}
            onChange={(event) => onChange(Number(event.target.value))}
          />
          <output htmlFor={control.id} className="voice-range-value num">
            {format(value)}
          </output>
        </div>
      )}
    </SettingsField>
  );
}

function VoiceControls() {
  const ids = useId();
  const voices = useVoiceStore((state) => state.voices);
  const prefs = useVoiceStore((state) => state.prefs);
  const updatePrefs = useVoiceStore((state) => state.updatePrefs);
  const toggle = useVoiceStore((state) => state.toggle);
  const testing = useIsReading(SAMPLE_KEY);

  const french = voices.filter((voice) => isFrench(voice.lang));
  const others = voices.filter((voice) => !isFrench(voice.lang));
  const automatic = pickVoice(voices, null);
  const chosen = prefs.voiceURI !== null ? voices.find((voice) => voice.uri === prefs.voiceURI) : undefined;
  const isDefault = (['rate', 'pitch', 'volume'] as const).every((key) => prefs[key] === DEFAULT_VOICE_PREFS[key]);

  const set = (patch: Partial<VoicePrefs>): void => updatePrefs(patch);

  return (
    <>
      <SettingsGroup
        title="Lecture automatique"
        hint="À la fin de chaque tour de l’agent, sa réponse finale est lue dans la conversation ouverte."
      >
        <div className="settings-card voice-card">
          <Switch checked={prefs.autoRead} onChange={(autoRead) => set({ autoRead })}>
            Lire les réponses automatiquement
          </Switch>
          <Switch
            checked={prefs.includeSubConversations}
            disabled={!prefs.autoRead}
            onChange={(includeSubConversations) => set({ includeSubConversations })}
          >
            Lire aussi les sous-conversations (sous-agents)
          </Switch>
        </div>
        <p className="voice-keys">
          <Kbd keys="Escape" /> arrête la lecture
          {TOGGLE_ACTION?.keys ? (
            <>
              <span aria-hidden="true">·</span>
              <Kbd keys={TOGGLE_ACTION.keys} /> lit la dernière réponse ou arrête la lecture
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          envoyer un message arrête aussi la lecture
        </p>
      </SettingsGroup>

      <SettingsGroup
        title="Voix"
        meta={`${voices.length} ${voices.length > 1 ? 'voix disponibles' : 'voix disponible'}`}
        actions={
          <Button
            size="sm"
            icon={testing ? <Square /> : <Play />}
            onClick={() => toggle(SAMPLE_TEXT, { key: SAMPLE_KEY, title: 'Essai de la voix' })}
          >
            {testing ? 'Arrêter' : 'Essayer'}
          </Button>
        }
      >
        <div className="settings-card voice-card settings-form">
          {french.length === 0 ? (
            <Notice tone="warn">
              Aucune voix française n’est installée : la lecture utilisera une voix d’une autre langue. Vous pouvez en
              ajouter dans les paramètres de Windows, rubrique « Heure et langue », puis « Voix ».
            </Notice>
          ) : null}
          <SettingsField
            id={`${ids}-voice`}
            label="Voix"
            help={
              chosen === undefined && automatic
                ? `Automatique : ${voiceLabel(automatic)}.`
                : 'Les voix « en ligne » ont besoin d’une connexion à Internet.'
            }
          >
            {(control) => (
              <select
                id={control.id}
                className="ui-input voice-select"
                value={chosen?.uri ?? ''}
                aria-describedby={control.describedBy}
                onChange={(event) => set({ voiceURI: event.target.value === '' ? null : event.target.value })}
              >
                <option value="">Automatique (meilleure voix française)</option>
                {french.length > 0 ? (
                  <optgroup label="Français">
                    {french.map((voice) => (
                      <option key={voice.uri} value={voice.uri}>
                        {voiceLabel(voice)}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {others.length > 0 ? (
                  <optgroup label="Autres langues">
                    {others.map((voice) => (
                      <option key={voice.uri} value={voice.uri}>
                        {voiceLabel(voice)}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
            )}
          </SettingsField>
          <RangeField
            id={`${ids}-rate`}
            label="Vitesse"
            help="1,0 : le débit normal de la voix."
            value={prefs.rate}
            range={RATE_RANGE}
            format={(value) => `${decimal.format(value)} ×`}
            onChange={(rate) => set({ rate })}
          />
          <RangeField
            id={`${ids}-pitch`}
            label="Hauteur"
            help="Plus grave à gauche, plus aigu à droite."
            value={prefs.pitch}
            range={PITCH_RANGE}
            format={(value) => decimal.format(value)}
            onChange={(pitch) => set({ pitch })}
          />
          <RangeField
            id={`${ids}-volume`}
            label="Volume"
            help="Relatif au volume de Windows."
            value={prefs.volume}
            range={VOLUME_RANGE}
            format={(value) => percent.format(value)}
            onChange={(volume) => set({ volume })}
          />
          <div>
            <Button
              size="sm"
              variant="ghost"
              icon={<RotateCcw />}
              disabled={isDefault}
              onClick={() =>
                set({ rate: DEFAULT_VOICE_PREFS.rate, pitch: DEFAULT_VOICE_PREFS.pitch, volume: DEFAULT_VOICE_PREFS.volume })
              }
            >
              Rétablir vitesse, hauteur et volume
            </Button>
          </div>
        </div>
      </SettingsGroup>
    </>
  );
}

/** Section « Voix » des réglages : dictée au micro, lecture à voix haute des réponses de l'agent. */
export function VoiceSection() {
  const support = useVoiceStore((state) => state.support);
  return (
    <SectionPage title="Voix" lead={LEAD}>
      {/* La dictée ne dépend pas de la synthèse vocale : elle a son propre moteur. */}
      {dictationAvailable() ? <DictationSettings shortcut={DICTATE_ACTION?.keys} /> : null}
      {support === 'unsupported' ? (
        <Notice tone="warn">
          La synthèse vocale n’est pas disponible ici : le moteur d’affichage de Lutin ne la propose pas. La lecture à voix
          haute est désactivée et ses boutons n’apparaissent pas.
        </Notice>
      ) : support === 'loading' ? (
        <div className="settings-card settings-card-state">
          <LoadingState label="Recherche des voix installées…" compact />
        </div>
      ) : support === 'no-voices' ? (
        <Notice tone="warn">
          Aucune voix de synthèse n’est installée sur cet ordinateur : la lecture à voix haute est désactivée et ses
          boutons n’apparaissent pas. Ajoutez une voix dans les paramètres de Windows, rubrique « Heure et langue », puis
          « Voix », puis redémarrez Lutin.
        </Notice>
      ) : (
        <VoiceControls />
      )}
    </SectionPage>
  );
}
