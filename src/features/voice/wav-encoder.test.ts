import { describe, expect, it } from 'vitest';
import {
  concatSamples,
  encodeWav,
  levelFromRms,
  resample,
  rms,
  toWhisperWav,
  WHISPER_SAMPLE_RATE,
} from '@/features/voice/wav-encoder';

const text = (bytes: Uint8Array, start: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(start, start + length));

describe('encodeur WAV de la dictée', () => {
  it('écrit un en-tête PCM 16 bits mono canonique', () => {
    const wav = encodeWav(new Float32Array(10), 16_000);
    const view = new DataView(wav.buffer);
    expect(wav.length).toBe(44 + 20);
    expect(text(wav, 0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + 20);
    expect(text(wav, 8, 8)).toBe('WAVEfmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint32(28, true)).toBe(32_000);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(text(wav, 36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(20);
  });

  it('convertit les échantillons en entiers signés et écrête les excès', () => {
    const wav = encodeWav(Float32Array.from([0, 1, -1, 0.5, -0.5, 3, -3]), 16_000);
    const view = new DataView(wav.buffer);
    const values = Array.from({ length: 7 }, (_, index) => view.getInt16(44 + index * 2, true));
    expect(values).toEqual([0, 32767, -32768, 16384, -16384, 32767, -32768]);
  });

  it('accepte un enregistrement vide', () => {
    expect(encodeWav(new Float32Array(0), 16_000).length).toBe(44);
  });
});

describe('rééchantillonnage', () => {
  it('ne change rien à la même fréquence, mais rend une copie', () => {
    const samples = Float32Array.from([0.1, 0.2]);
    const out = resample(samples, 16_000, 16_000);
    expect(Array.from(out)).toEqual(Array.from(samples));
    expect(out).not.toBe(samples);
  });

  it('descend de 48 kHz à 16 kHz en moyennant chaque groupe de trois', () => {
    const out = resample(Float32Array.from([0, 0.3, 0.6, 1, 1, 1]), 48_000, 16_000);
    expect(out.length).toBe(2);
    expect(out[0]).toBeCloseTo(0.3);
    expect(out[1]).toBeCloseTo(1);
  });

  it('garde la durée avec un rapport non entier (44,1 kHz)', () => {
    const second = new Float32Array(44_100).fill(0.25);
    const out = resample(second, 44_100, 16_000);
    expect(out.length).toBe(16_000);
    expect(out.every((sample) => Math.abs(sample - 0.25) < 1e-6)).toBe(true);
  });

  it('atténue une fréquence trop aiguë pour 16 kHz au lieu de la replier', () => {
    // 24 kHz à 48 kHz : alternance +1 / −1, inaudible une fois descendu à 16 kHz.
    const nyquist = Float32Array.from({ length: 4800 }, (_, index) => (index % 2 === 0 ? 1 : -1));
    expect(rms(resample(nyquist, 48_000, 16_000))).toBeLessThan(0.4);
  });

  it('monte par interpolation linéaire', () => {
    const out = resample(Float32Array.from([0, 1]), 8_000, 16_000);
    expect(Array.from(out)).toEqual([0, 0.5, 1, 1]);
  });

  it('refuse une fréquence absurde', () => {
    expect(() => resample(new Float32Array(4), 0, 16_000)).toThrow(RangeError);
  });

  it('produit un WAV 16 kHz depuis la fréquence de la carte son', () => {
    const wav = toWhisperWav(new Float32Array(48_000), 48_000);
    const view = new DataView(wav.buffer);
    expect(view.getUint32(24, true)).toBe(WHISPER_SAMPLE_RATE);
    expect(view.getUint32(40, true)).toBe(WHISPER_SAMPLE_RATE * 2);
  });
});

describe('morceaux et niveau sonore', () => {
  it('met les morceaux bout à bout', () => {
    const out = concatSamples([Float32Array.from([1, 2]), new Float32Array(0), Float32Array.from([3])]);
    expect(Array.from(out)).toEqual([1, 2, 3]);
  });

  it('mesure l’énergie d’un morceau', () => {
    expect(rms(new Float32Array(0))).toBe(0);
    expect(rms(Float32Array.from([0.5, -0.5]))).toBeCloseTo(0.5);
  });

  it('place le niveau sur une échelle en décibels bornée', () => {
    expect(levelFromRms(0)).toBe(0);
    expect(levelFromRms(Number.NaN)).toBe(0);
    expect(levelFromRms(1e-4)).toBe(0);
    expect(levelFromRms(1)).toBe(1);
    const quiet = levelFromRms(0.01);
    const loud = levelFromRms(0.1);
    expect(quiet).toBeGreaterThan(0);
    expect(loud).toBeGreaterThan(quiet);
    expect(loud).toBeLessThan(1);
  });
});
