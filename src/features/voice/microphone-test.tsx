import { useEffect, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { errorMessage } from '@/api/client';
import { createDictationStore } from '@/features/composer/create-dictation-store';
import { useDictationStore } from '@/features/composer/dictation-store';
import { LevelMeter } from '@/features/voice/level-meter';
import { DICTATION_DEVICE_KEY, microphoneErrorMessage, startRecording } from '@/features/voice/microphone';
import { toWhisperWav } from '@/features/voice/wav-encoder';
import { useWhisperStore } from '@/features/voice/whisper-store';
import { isString, loadPreference, savePreference } from '@/lib/storage';
import { transcribeWav } from '@/platform/backend';
import { Button } from '@/ui/button';
import { pushLayer } from '@/ui/layers';

export function MicrophoneTest() {
  const [device, setDevice] = useState(() => loadPreference(DICTATION_DEVICE_KEY, '', isString));
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const busy = useDictationStore((state) => state.phase !== 'idle');
  const [useTest] = useState(() => createDictationStore({
    engineReady: async () => (await useWhisperStore.getState().refresh())?.ready === true,
    startRecording,
    transcribe: (audio) => transcribeWav(toWhisperWav(audio.samples, audio.sampleRate), useWhisperStore.getState().language),
    insert: setResult,
    onEmpty: () => setError('Aucune parole reconnue. Observez le niveau pendant une courte phrase.'),
    onError: (failure, cause) => setError(failure === 'microphone' ? microphoneErrorMessage(cause) : errorMessage(cause)),
    watchEscape: (onEscape) => pushLayer({ onEscape }).pop,
  }));
  const phase = useTest((state) => state.phase);
  const level = useTest((state) => state.level);
  const setupOpen = useTest((state) => state.setupOpen);
  useEffect(() => () => useTest.getState().cancel(), [useTest]);
  useEffect(() => {
    let current = true;
    navigator.mediaDevices?.enumerateDevices().then((items) => {
      if (current) setDevices(items.filter((item) => item.kind === 'audioinput' && item.deviceId && item.deviceId !== 'default'));
    }).catch((cause: unknown) => {
      if (current) setError(microphoneErrorMessage(cause));
    });
    return () => { current = false; };
  }, [phase]);
  useEffect(() => {
    if (phase !== 'recording') return undefined;
    const timer = setTimeout(() => void useTest.getState().toggle(), 12_000);
    return () => clearTimeout(timer);
  }, [phase, useTest]);

  return (
    <div className="settings-card voice-card">
      <label>Microphone
        <select className="ui-input voice-select" value={device} disabled={busy || phase !== 'idle'} onChange={(event) => {
          const selected = event.target.value;
          setDevice(selected);
          savePreference(DICTATION_DEVICE_KEY, selected);
        }}>
          <option value="">Microphone Windows par défaut</option>
          {device && !devices.some((item) => item.deviceId === device) ? (
            <option value={device}>Microphone enregistré</option>
          ) : null}
          {devices.map((item, index) => (
            <option key={item.deviceId} value={item.deviceId}>{item.label || 'Microphone ' + (index + 1)}</option>
          ))}
        </select>
      </label>
      <Button
        size="sm"
        icon={phase === 'recording' ? <Square /> : <Mic />}
        disabled={busy || phase === 'starting' || phase === 'transcribing'}
        onClick={() => {
          if (phase === 'idle') {
            useTest.getState().closeSetup();
            setError('');
            setResult('');
          }
          void useTest.getState().toggle();
        }}
      >{phase === 'recording' ? 'Terminer le test' : phase === 'transcribing' ? 'Transcription…' : 'Tester le micro'}</Button>
      {phase === 'recording' ? <LevelMeter level={level} /> : null}
      {setupOpen ? <p role="status">Installez le moteur de dictée pour lancer le test.</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {result ? <p className="selectable" role="status">{result}</p> : null}
    </div>
  );
}
