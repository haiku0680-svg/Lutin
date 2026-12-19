import { useEffect, useMemo, useState } from 'react';
import { AudioLines, Clapperboard, ImagePlus, RefreshCw, Sparkles } from 'lucide-react';
import { mediaApi, openExternal, type GeneratedAudio, type GeneratedImage, type MediaModelOption, type VideoGenerationJob } from '@/platform/backend';
import { Button } from '@/ui/button';
import '@/features/media/media-studio.css';

type MediaKind = 'image' | 'voice' | 'video';
const LABELS: Record<MediaKind, string> = { image: 'Image', voice: 'Voix', video: 'Vidéo' };
const ICONS = { image: ImagePlus, voice: AudioLines, video: Clapperboard };

export function MediaStudio() {
  const [kind, setKind] = useState<MediaKind>('image');
  const [models, setModels] = useState<Record<MediaKind, MediaModelOption[]>>({ image: [], voice: [], video: [] });
  const [modelIDs, setModelIDs] = useState<Record<MediaKind, string>>({ image: '', voice: '', video: '' });
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [prompts, setPrompts] = useState({ image: '', video: '', voice: '' });
  const prompt = prompts[kind];
  const [voice, setVoice] = useState('');
  const [image, setImage] = useState<GeneratedImage | null>(null);
  const [audio, setAudio] = useState<GeneratedAudio | null>(null);
  const [video, setVideo] = useState<VideoGenerationJob | null>(() => {
    const id = localStorage.getItem('lutin.video.latest');
    return id && /^[a-zA-Z0-9_-]{1,200}$/.test(id) ? { id, status: 'pending', error: null, videoUrl: null, cost: null } : null;
  });
  const [videoError, setVideoError] = useState('');
  const [preview, setPreview] = useState('');
  const [retry, setRetry] = useState(0);
  const completed = video?.status === 'completed';
  const pending = !!video && !completed && !['failed', 'cancelled', 'canceled', 'expired', 'error'].includes(video.status);
  const jobId = video?.id;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = async (): Promise<void> => {
    setCatalogLoading(true);
    setCatalogError('');
    const kinds: MediaKind[] = ['image', 'voice', 'video'];
    const results = await Promise.allSettled(kinds.map((entry) => mediaApi.models(entry)));
    const next = { image: [] as MediaModelOption[], voice: [] as MediaModelOption[], video: [] as MediaModelOption[] };
    const failures: string[] = [];
    kinds.forEach((entry, index) => {
      const result = results[index];
      if (result?.status === 'fulfilled') next[entry] = result.value;
      else if (result?.status === 'rejected') failures.push(`${LABELS[entry]} : ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
    });
    setModels(next);
    setModelIDs((current) => ({
      image: next.image.some((item) => item.id === current.image) ? current.image : next.image[0]?.id ?? '',
      voice: next.voice.some((item) => item.id === current.voice) ? current.voice : next.voice[0]?.id ?? '',
      video: next.video.some((item) => item.id === current.video) ? current.video : next.video[0]?.id ?? '',
    }));
    setCatalogError(failures.join('\n'));
    setCatalogLoading(false);
  };

  useEffect(() => { void refresh(); }, []);

  const activeModels = models[kind];
  const activeModel = activeModels.find((item) => item.id === modelIDs[kind]);
  const options = useMemo(() => activeModels.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.id}</option>), [activeModels]);

  useEffect(() => {
    if (kind === 'voice' && activeModel?.voices.length && !activeModel.voices.includes(voice)) setVoice(activeModel.voices[0] ?? '');
  }, [kind, activeModel, voice]);

  useEffect(() => {
    if (!jobId || !pending) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    const poll = async (): Promise<void> => {
      try {
        const result = await mediaApi.pollVideo(jobId);
        if (!active) return;
        failures = 0;
        setVideoError('');
        setVideo(result);
      } catch (reason) {
        if (!active) return;
        setVideoError(String(reason));
        if (++failures >= 3) return;
      }
      timer = setTimeout(() => void poll(), 10_000 * (failures + 1));
    };
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [jobId, pending, retry]);

  useEffect(() => {
    if (!jobId || !completed || kind !== 'video') return;
    let active = true;
    let url = '';
    setPreview('');
    void mediaApi.videoContent(jobId).then((bytes) => {
      if (!active) return;
      url = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
      setPreview(url);
    }).catch((reason: unknown) => { if (active) setVideoError(String(reason)); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [completed, jobId, retry, kind]);

  const generate = async (): Promise<void> => {
    if (!activeModel || !prompt.trim() || busy) return;
    setBusy(true);
    setError('');

    try {
      if (kind === 'image') setImage(await mediaApi.image(activeModel.id, prompt.trim()));
      else if (kind === 'voice') setAudio(await mediaApi.voice(activeModel.id, prompt.trim(), voice || activeModel.voices[0] || 'alloy'));
      else if (!pending) {
        const job = await mediaApi.startVideo(activeModel.id, prompt.trim(), null, null);
        setVideoError('');
        setPreview('');
        setVideo(job);
        localStorage.setItem('lutin.video.latest', job.id);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="media-studio" aria-label="Studio de création multimédia">
      <header className="media-studio-intro">
        <span className="media-studio-kicker"><Sparkles aria-hidden="true" /> STUDIO IA · OPENROUTER</span>
        <h2>Création multimédia</h2>
        <p>Génère des images, des voix et des vidéos avec les modèles disponibles sur ton compte OpenRouter. Les demandes partent uniquement quand tu cliques sur Générer ; les modèles multimédias peuvent être payants.</p>
      </header>
      <nav className="media-studio-tabs" aria-label="Type de création">
        {(['image', 'voice', 'video'] as const).map((entry) => {
          const Icon = ICONS[entry];
          return <button type="button" key={entry} aria-pressed={kind === entry} onClick={() => { setKind(entry); setError(''); }}>
            <Icon aria-hidden="true" /> {LABELS[entry]}
          </button>;
        })}
        <Button size="sm" icon={<RefreshCw />} onClick={() => void refresh()} disabled={catalogLoading}>Actualiser</Button>
      </nav>
      {catalogError ? <p className="media-error" role="alert">{catalogError}</p> : null}
      <div className="media-studio-form">
        <label>Modèle
          <select className="ui-input" value={modelIDs[kind]} onChange={(event) => setModelIDs((current) => ({ ...current, [kind]: event.target.value }))} disabled={catalogLoading || activeModels.length === 0}>
            {activeModels.length === 0 ? <option value="">{catalogLoading ? 'Chargement des modèles…' : 'Aucun modèle disponible'}</option> : null}
            {options}
          </select>
        </label>
        {kind === 'voice' && activeModel?.voices.length ? <label>Voix
          <select className="ui-input" value={voice} onChange={(event) => setVoice(event.target.value)}>
            {activeModel.voices.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label> : null}
        <label>{kind === 'voice' ? 'Texte à prononcer' : 'Description' }
          <textarea className="ui-input media-studio-prompt" value={prompt} onChange={(event) => setPrompts({ ...prompts, [kind]: event.target.value })} maxLength={kind === 'voice' ? 12_000 : 8_000}
            placeholder={kind === 'image' ? 'Décris la scène, le style, la lumière et le cadrage…' : kind === 'voice' ? 'Écris le texte à lire…' : 'Décris le plan, le mouvement de caméra, le style et la durée…'} />
        </label>
        <Button variant="primary" disabled={(kind === 'video' && pending) || !activeModel || !prompt.trim() || catalogLoading || busy} busy={busy} onClick={() => void generate()}>
          {kind === 'video' ? 'Lancer la génération vidéo' : kind === 'voice' ? 'Générer la voix' : 'Générer l’image'}
        </Button>
        {kind === 'video' ? <p className="media-note">La création vidéo fonctionne en tâche de fond et peut prendre plusieurs minutes. Son prix varie selon le modèle et la durée.</p> : null}
      </div>
      {error ? <div className="media-error" role="alert"><p>{error}</p>
        {error.includes('HTTP 402') ? <Button size="sm" onClick={() => { void openExternal('https://openrouter.ai/credits').catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason))); }}>Vérifier le solde OpenRouter</Button> : null}
      </div> : null}
      {kind === 'image' && image ? <article className="media-result">
        <img src={image.dataUrl} alt="Image créée par le modèle sélectionné" />
        <div><a className="media-download" href={image.dataUrl} download="lutin-image.png">Télécharger l’image</a>
          {image.cost !== null ? <span>Coût retourné : ${image.cost.toFixed(4)} USD</span> : <span>Coût : consulte le relevé OpenRouter (non fourni par ce modèle).</span>}</div>
      </article> : null}
      {kind === 'voice' && audio ? <article className="media-result media-audio-result">
        <audio controls src={audio.dataUrl}>Lecture audio non prise en charge.</audio>
        <a className="media-download" href={audio.dataUrl} download="lutin-voix.mp3">Télécharger le MP3</a>
      </article> : null}
      {kind === 'video' && video ? <article className="media-result media-video-result">
        <strong>Vidéo : {video.status}</strong>
        {video.error ? <p className="media-error">{video.error}</p> : null}
        <code className="selectable">{video.id}</code>
        {pending && !videoError && <p role="status">Suivi en cours · Vous pouvez changer d’onglet.</p>}
        {videoError && <p role="alert" className="media-error">{videoError}</p>}
        {(pending || videoError) && <Button size="sm" onClick={() => { setVideoError(''); setRetry((n) => n + 1); }}>
          {completed ? 'Réessayer la lecture' : 'Actualiser le suivi'}
        </Button>}
        {pending && <Button size="sm" variant="ghost" title="La génération distante reste active" onClick={() => {
          localStorage.removeItem('lutin.video.latest');
          setVideo(null);
          setVideoError('');
        }}>Quitter le suivi sans annuler la génération</Button>}
        {completed && !preview && !videoError && <p role="status">Chargement du film…</p>}
        {completed && preview && <>
          <video controls playsInline src={preview} onError={() => setVideoError('Format non lisible ici. Téléchargez le fichier pour le lire localement.')} />
          <a className="media-download" href={preview} download={'lutin-' + video.id + '.mp4'}>Enregistrer la vidéo</a>
        </>}
        {video.cost !== null ? <span>Coût retourné : ${video.cost.toFixed(4)} USD</span> : null}
      </article> : null}
    </section>
  );
}
