/**
 * Glisser-déposer de fichiers sur la zone de la conversation (fil et compositeur).
 *
 * Dans la fenêtre de bureau, Tauri intercepte le dépôt : les événements HTML5 n'y donnent
 * pas de chemins. On écoute donc Tauri, qui donne les chemins absolus et la position du
 * curseur, et on vérifie nous-mêmes que le curseur est dans la zone. Dans un navigateur
 * (`npm run dev`), on se replie sur les événements HTML5, qui donnent des `File` sans chemin.
 */
import { useEffect, useEffectEvent, useState, type RefObject } from 'react';
import { carriesFiles, containsPoint } from '@/features/composer/file-attachments';
import { isDesktop, onFileDrag } from '@/platform/backend';

export interface FileDropHandlers {
  /** Chemins absolus déposés (bureau). */
  onPaths: (paths: string[]) => void;
  /** Fichiers déposés sans chemin (navigateur), et le nombre de dossiers écartés. */
  onBlobs: (files: File[], skippedFolders: number) => void;
}

export interface FileDropState {
  /** Des fichiers sont tirés au-dessus de la zone : la zone de dépôt se montre. */
  over: boolean;
  /** La zone, pour y caler la surcouche (coordonnées de la fenêtre). */
  zone: DOMRect | null;
}

const IDLE: FileDropState = { over: false, zone: null };

const sameBox = (a: DOMRect, b: DOMRect | null): boolean =>
  b !== null && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;

/**
 * `anchor` est un élément du compositeur ; la zone est la colonne de conversation qui le
 * contient (`.chat`), à défaut l'élément lui-même. `enabled` faux : on ignore les dépôts
 * (envoi en cours, pas de dossier de projet…).
 */
export function useFileDrop(anchor: RefObject<HTMLElement | null>, enabled: boolean, handlers: FileDropHandlers): FileDropState {
  const [state, setState] = useState<FileDropState>(IDLE);

  const zoneOf = useEffectEvent((): HTMLElement | null => {
    const element = anchor.current;
    if (!element) return null;
    return element.closest<HTMLElement>('.chat') ?? element;
  });
  const accept = useEffectEvent(() => enabled);
  const dropPaths = useEffectEvent((paths: string[]) => handlers.onPaths(paths));
  const dropBlobs = useEffectEvent((files: File[], skipped: number) => handlers.onBlobs(files, skipped));

  // Bureau : événements de Tauri, pour toute la fenêtre.
  useEffect(() => {
    if (!isDesktop()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    const show = (x: number, y: number): boolean => {
      const zone = zoneOf()?.getBoundingClientRect() ?? null;
      const over = accept() && zone !== null && containsPoint(zone, x, y);
      // « over » arrive à chaque mouvement de souris : on ne rend que si quelque chose change.
      setState((previous) => {
        if (!over) return previous.over ? IDLE : previous;
        return previous.over && previous.zone !== null && sameBox(previous.zone, zone) ? previous : { over, zone };
      });
      return over;
    };
    onFileDrag((event) => {
      if (event.type === 'leave') {
        setState(IDLE);
        return;
      }
      const over = show(event.x, event.y);
      if (event.type !== 'drop') return;
      setState(IDLE);
      if (over && event.paths.length > 0) dropPaths(event.paths);
    })
      .then((stop) => {
        if (disposed) stop?.();
        else unlisten = stop;
      })
      .catch((error: unknown) => console.warn('[pièces jointes] glisser-déposer indisponible :', error));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // Navigateur : événements HTML5 sur la zone.
  useEffect(() => {
    if (isDesktop()) return;
    const zone = zoneOf();
    if (!zone) return;
    // Les entrées et sorties se répètent à chaque élément survolé : on compte pour ne
    // cacher la zone qu'en la quittant vraiment.
    let depth = 0;
    const wanted = (event: DragEvent): boolean =>
      accept() && event.dataTransfer !== null && carriesFiles([...event.dataTransfer.types]);

    const onEnter = (event: DragEvent): void => {
      if (!wanted(event)) return;
      event.preventDefault();
      depth += 1;
      setState({ over: true, zone: zone.getBoundingClientRect() });
    };
    const onOver = (event: DragEvent): void => {
      if (!wanted(event)) return;
      // Sans cela, le navigateur refuse le dépôt (ou ouvre le fichier à la place de l'app).
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const onLeave = (event: DragEvent): void => {
      if (!wanted(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setState(IDLE);
    };
    const onDrop = (event: DragEvent): void => {
      if (!wanted(event) || !event.dataTransfer) return;
      event.preventDefault();
      depth = 0;
      setState(IDLE);
      const files: File[] = [];
      let folders = 0;
      for (const item of [...event.dataTransfer.items]) {
        if (item.kind !== 'file') continue;
        // Un navigateur ne donne d'un dossier qu'une entrée vide : il ne peut pas être joint.
        if (item.webkitGetAsEntry()?.isDirectory === true) {
          folders += 1;
          continue;
        }
        const file = item.getAsFile();
        if (file) files.push(file);
      }
      dropBlobs(files, folders);
    };

    zone.addEventListener('dragenter', onEnter);
    zone.addEventListener('dragover', onOver);
    zone.addEventListener('dragleave', onLeave);
    zone.addEventListener('drop', onDrop);
    return () => {
      zone.removeEventListener('dragenter', onEnter);
      zone.removeEventListener('dragover', onOver);
      zone.removeEventListener('dragleave', onLeave);
      zone.removeEventListener('drop', onDrop);
    };
  }, []);

  return state;
}
