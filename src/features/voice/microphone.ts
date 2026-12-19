/**
 * Enregistrement du micro dans la webview, pour la dictée.
 *
 * `getUserMedia` fonctionne dans WebView2 : Lutin y accorde d'office l'accès au micro à sa
 * fenêtre (voir `on_permission_request` côté Rust). Windows peut encore le refuser (réglage
 * de confidentialité « Microphone »), d'où les messages de `microphoneErrorMessage`.
 */
import { isString, loadPreference } from '@/lib/storage';
import { concatSamples, levelFromRms, rms, WHISPER_SAMPLE_RATE } from '@/features/voice/wav-encoder';

/** Ce que rend un enregistrement terminé : des flottants à la fréquence du contexte audio. */
export interface RecordedAudio {
  samples: Float32Array;
  sampleRate: number;
}

export interface Recording {
  /** Arrête le micro et rend ce qui a été capté. */
  stop: () => Promise<RecordedAudio>;
  /** Arrête le micro et jette l'enregistrement. */
  cancel: () => void;
}

/**
 * Taille des blocs traités : 1024 échantillons, soit 64 ms à 16 kHz. Assez court pour un
 * vumètre vivant et pour ne presque rien perdre de la fin quand on arrête.
 */
const BLOCK = 1024;

/** Message français pour un échec d'accès au micro. */
export function microphoneErrorMessage(error: unknown): string {
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'L’accès au micro a été refusé. Dans les paramètres de Windows, rubrique « Confidentialité » puis « Microphone », autorisez les applications de bureau à utiliser le micro, puis réessayez.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Aucun micro n’a été trouvé. Branchez-en un (ou activez-le dans les paramètres de son de Windows), puis réessayez.';
    case 'NotReadableError':
    case 'AbortError':
      return 'Le micro est inaccessible : une autre application l’utilise peut-être. Fermez-la, puis réessayez.';
    default:
      return error instanceof Error && error.message !== ''
        ? `Le micro n’a pas pu démarrer : ${error.message}`
        : 'Le micro n’a pas pu démarrer.';
  }
}

/** Contexte audio à 16 kHz si possible : Chromium rééchantillonne alors lui-même le micro. */
function createContext(): AudioContext {
  try {
    return new AudioContext({ sampleRate: WHISPER_SAMPLE_RATE });
  } catch (error) {
    // Fréquence refusée par ce moteur : celle de la carte son, rééchantillonnée ensuite.
    console.warn('[dictée] contexte audio à 16 kHz refusé :', error);
    return new AudioContext();
  }
}

/**
 * Ouvre le micro et commence à enregistrer. `onLevel` reçoit le niveau (0 à 1) de chaque
 * bloc, pour le vumètre. Rejette avec l'erreur du navigateur si le micro est indisponible.
 */
export const DICTATION_DEVICE_KEY = 'dictation.microphone';

export async function startRecording(onLevel: (level: number) => void): Promise<Recording> {
  if (typeof navigator === 'undefined' || navigator.mediaDevices === undefined) {
    throw new Error('ce moteur d’affichage ne donne pas accès au micro');
  }
  const deviceId = loadPreference(DICTATION_DEVICE_KEY, '', isString);
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      deviceId: deviceId ? { exact: deviceId } : undefined,
    },
  });
  const context = createContext();
  const source = context.createMediaStreamSource(stream);
  // `ScriptProcessorNode` est déprécié au profit des worklets, mais un worklet se charge
  // depuis un module à part, qu'il faudrait servir hors du bundle (la CSP refuse `blob:`).
  // Chromium le prend toujours en charge, et 64 ms de latence suffisent à une dictée.
  const processor = context.createScriptProcessor(BLOCK, 1, 1);
  const chunks: Float32Array[] = [];
  processor.onaudioprocess = (event) => {
    const block = event.inputBuffer.getChannelData(0).slice();
    chunks.push(block);
    onLevel(levelFromRms(rms(block)));
  };
  source.connect(processor);
  // Sans sortie raccordée, Chromium ne fait pas tourner le nœud. Il n'écrit que du silence.
  processor.connect(context.destination);
  if (context.state === 'suspended') await context.resume();

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    processor.onaudioprocess = null;
    source.disconnect();
    processor.disconnect();
    for (const track of stream.getTracks()) track.stop();
    void context.close().catch((error: unknown) => console.warn('[dictée] fermeture du contexte audio :', error));
  };

  return {
    stop: () => {
      close();
      return Promise.resolve({ samples: concatSamples(chunks), sampleRate: context.sampleRate });
    },
    cancel: () => {
      close();
      chunks.length = 0;
    },
  };
}
