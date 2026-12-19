/**
 * Audio de la dictée, sans DOM : ce que capte le micro (flottants, à la fréquence de la
 * carte son) devient le WAV que whisper lit sans conversion — PCM 16 bits, mono, 16 kHz.
 */

/** Fréquence attendue par whisper. */
export const WHISPER_SAMPLE_RATE = 16_000;

/** Morceaux successifs du micro mis bout à bout. */
export function concatSamples(chunks: readonly Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Change la fréquence d'échantillonnage. En descendant (48 kHz → 16 kHz), chaque
 * échantillon produit est la moyenne de ceux qu'il couvre : un filtre passe-bas rudimentaire
 * mais suffisant pour la voix, qui évite le repliement des aigus. En montant, interpolation
 * linéaire.
 */
export function resample(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (!(fromRate > 0) || !(toRate > 0)) throw new RangeError('Fréquence d’échantillonnage invalide.');
  if (fromRate === toRate || samples.length === 0) return samples.slice();
  const ratio = fromRate / toRate;
  const length = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(length);
  if (ratio > 1) {
    for (let index = 0; index < length; index += 1) {
      const start = Math.floor(index * ratio);
      const end = Math.min(samples.length, Math.max(start + 1, Math.floor((index + 1) * ratio)));
      let sum = 0;
      for (let source = start; source < end; source += 1) sum += samples[source] ?? 0;
      out[index] = sum / (end - start);
    }
    return out;
  }
  for (let index = 0; index < length; index += 1) {
    const position = index * ratio;
    const left = Math.floor(position);
    const right = Math.min(samples.length - 1, left + 1);
    const weight = position - left;
    out[index] = (samples[left] ?? 0) * (1 - weight) + (samples[right] ?? 0) * weight;
  }
  return out;
}

/** WAV PCM 16 bits mono : en-tête canonique de 44 octets, puis les échantillons. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const ascii = (offset: number, text: string): void => {
    for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let index = 0; index < samples.length; index += 1) {
    // Écrêtage avant conversion : un pic au-delà de ±1 ne doit pas repartir de l'autre signe.
    const sample = Math.max(-1, Math.min(1, samples[index] ?? 0));
    view.setInt16(44 + index * 2, sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff), true);
  }
  return new Uint8Array(buffer);
}

/** Enregistrement brut → WAV prêt pour whisper. */
export function toWhisperWav(samples: Float32Array, sampleRate: number): Uint8Array {
  return encodeWav(resample(samples, sampleRate, WHISPER_SAMPLE_RATE), WHISPER_SAMPLE_RATE);
}

/** Moyenne quadratique d'un morceau : son énergie. */
export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

/** Plancher et plafond du vumètre, en décibels : en dessous le silence, au-dessus la voix forte. */
const FLOOR_DB = -55;
const CEILING_DB = -10;

/**
 * Niveau affichable entre 0 et 1. Échelle en décibels : l'oreille (et la voix) suit une
 * échelle logarithmique, une échelle linéaire laisserait le vumètre presque toujours vide.
 */
export function levelFromRms(value: number): number {
  if (!(value > 0)) return 0;
  const db = 20 * Math.log10(value);
  return Math.min(1, Math.max(0, (db - FLOOR_DB) / (CEILING_DB - FLOOR_DB)));
}
