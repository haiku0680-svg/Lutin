import { describe, expect, it } from 'vitest';
import {
  DEFAULT_VOICE_PREFS,
  isFrench,
  normalizeVoicePrefs,
  pickVoice,
  sortVoices,
  voiceLabel,
  type VoiceOption,
} from '@/features/voice/voice-prefs';

const voice = (name: string, lang: string, local = true, isDefault = false): VoiceOption => ({
  uri: `${name}|${lang}`,
  name,
  lang,
  local,
  isDefault,
});

describe('préférences relues du stockage', () => {
  it('donne les valeurs par défaut pour rien ou n’importe quoi', () => {
    expect(normalizeVoicePrefs(null)).toEqual(DEFAULT_VOICE_PREFS);
    expect(normalizeVoicePrefs('texte')).toEqual(DEFAULT_VOICE_PREFS);
    expect(DEFAULT_VOICE_PREFS.autoRead).toBe(false);
  });

  it('garde les champs valides et remplace les autres', () => {
    const prefs = normalizeVoicePrefs({ autoRead: true, voiceURI: 42, rate: 'vite', pitch: 1.5 });
    expect(prefs).toEqual({ ...DEFAULT_VOICE_PREFS, autoRead: true, pitch: 1.5 });
  });

  it('borne vitesse, hauteur et volume', () => {
    const prefs = normalizeVoicePrefs({ rate: 10, pitch: -3, volume: 2 });
    expect(prefs.rate).toBe(2);
    expect(prefs.pitch).toBe(0);
    expect(prefs.volume).toBe(1);
    expect(normalizeVoicePrefs({ rate: Number.NaN }).rate).toBe(1);
  });

  it('tient une voix vide pour « automatique »', () => {
    expect(normalizeVoicePrefs({ voiceURI: '' }).voiceURI).toBeNull();
  });
});

describe('catalogue des voix', () => {
  const voices = [
    voice('Zira', 'en-US', true, true),
    voice('Hortense', 'fr-FR'),
    voice('Denise', 'fr-FR', false),
    voice('Caroline', 'fr-CA'),
    voice('Hedda', 'de-DE'),
    voice('Julie', 'fr_FR'),
  ];

  it('reconnaît le français sous toutes ses formes', () => {
    expect(isFrench('fr')).toBe(true);
    expect(isFrench('fr-CA')).toBe(true);
    expect(isFrench('fr_FR')).toBe(true);
    expect(isFrench('fy-NL')).toBe(false);
    expect(isFrench('')).toBe(false);
  });

  it('présente le français de France, puis la francophonie, puis le reste par langue', () => {
    expect(sortVoices(voices).map((item) => item.name)).toEqual(['Hortense', 'Julie', 'Denise', 'Caroline', 'Hedda', 'Zira']);
  });

  it('prend la voix choisie si elle existe encore', () => {
    expect(pickVoice(voices, 'Hedda|de-DE')?.name).toBe('Hedda');
  });

  it('retombe sur la meilleure voix française', () => {
    expect(pickVoice(voices, null)?.name).toBe('Hortense');
    expect(pickVoice(voices, 'disparue')?.name).toBe('Hortense');
  });

  it('sans voix française, prend celle du système, puis la première', () => {
    expect(pickVoice([voice('Hedda', 'de-DE'), voice('Zira', 'en-US', true, true)], null)?.name).toBe('Zira');
    expect(pickVoice([voice('Hedda', 'de-DE')], null)?.name).toBe('Hedda');
    expect(pickVoice([], null)).toBeUndefined();
  });

  it('précise la langue et les voix en ligne dans le libellé', () => {
    expect(voiceLabel(voice('Denise', 'fr-FR', false))).toBe('Denise (fr-FR, en ligne)');
    expect(voiceLabel(voice('Hortense', 'fr-FR'))).toBe('Hortense (fr-FR)');
    expect(voiceLabel(voice('Muette', ''))).toBe('Muette');
  });
});
