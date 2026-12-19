import { useEffect, useRef, useState } from 'react';
import { compareFiles, decodeBytes } from '@/features/analysis/binary-compare';
import { Button } from '@/ui/button';

export function BinaryCompare() {
  const [files, setFiles] = useState<(File | undefined)[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Awaited<ReturnType<typeof compareFiles>>>();
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => task.current?.abort(), []);
  const compare = async () => {
    const [a, b] = files;
    if (!a || !b || task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setProgress(0);
    setResult(undefined);
    setError('');
    try {
      setResult(await compareFiles(a, b, controller.signal, setProgress));
    } catch (reason) {
      setError(controller.signal.aborted ? 'Comparaison arrêtée.' : String(reason));
    } finally {
      task.current = null;
      setProgress(null);
    }
  };
  return <details className="binary-tools">
    <summary>Comparer deux fichiers · lecture par blocs</summary>
    <p>Compare les octets aux mêmes positions, y compris au-delà de 512 Mio. Une insertion décale la suite.</p>
    {['Original', 'Nouvelle version'].map((name, i) => <label key={name}>{name}
      <input type="file" disabled={progress !== null} onChange={(event) => {
        const next = [...files];
        next[i] = event.target.files?.[0];
        setFiles(next);
        setError('');
        setResult(undefined);
      }} />
    </label>)}
    {progress === null ? <Button disabled={!files[0] || !files[1]} onClick={() => void compare()}>Comparer</Button>
      : <Button onClick={() => task.current?.abort()}>Arrêter · {progress} %</Button>}
    {error && <p role="alert">{error}</p>}
    {result && <><p role="status">{result.changed ? result.changed.toLocaleString('fr-FR') + ' octets différents · ' + result.groups + ' plages (50 premières affichées au maximum)' : 'Fichiers identiques'}</p>
      <pre className="analysis-hex selectable">{result.ranges.map(({ start, end }) =>
        '0x' + start.toString(16) + ' – 0x' + end.toString(16) + ' · ' + (end - start + 1) + ' octets').join('\n')}</pre></>}
  </details>;
}

export function ByteDecoder({ bytes, offset }: { bytes: Uint8Array; offset: number }) {
  const [little, setLittle] = useState(true);
  return <details className="binary-tools"><summary>Décoder les octets à 0x{offset.toString(16)}</summary>
    <label>Ordre des octets<select className="ui-input" value={little ? 'le' : 'be'} onChange={(e) => setLittle(e.target.value === 'le')}>
      <option value="le">Little-endian</option><option value="be">Big-endian</option>
    </select></label>
    {decodeBytes(bytes, offset, little).map(([name, value]) => <p className="selectable" key={name}>{name} · {value ?? 'Données insuffisantes'}</p>)}
  </details>;
}
