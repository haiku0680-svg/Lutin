import { ArrowLeft, ArrowRight, ExternalLink, RotateCw, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/api/client';
import { browserAddress, openBrowser, useBrowserStore } from '@/features/browser/browser-store';
import { controlBrowser, isDesktop, onBrowserNavigated, openExternal, type BrowserAction } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import { IconButton } from '@/ui/button';
import { TextInput } from '@/ui/field';
import '@/features/browser/browser-panel.css';

let queue: Promise<void> = Promise.resolve();
function enqueue(action: BrowserAction): Promise<void> {
  const current = queue.then(() => controlBrowser(action));
  queue = current.catch(() => undefined);
  return current;
}

export function BrowserPanel() {
  const active = useAppStore((state) => state.workbenchOpen && state.workbenchTab === 'browser' && state.view === 'chat' && !state.paletteOpen);
  const request = useBrowserStore((state) => state.request);
  const surface = useRef<HTMLDivElement>(null);
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const opened = useRef<number | null>(null);
  const lastLayout = useRef('');

  useEffect(() => {
    let stop: (() => void) | undefined;
    let disposed = false;
    onBrowserNavigated((url) => setAddress(url)).then((cleanup) => {
      if (disposed) cleanup();
      else stop = cleanup;
    }).catch((failure: unknown) => setError(errorMessage(failure)));
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  useEffect(() => {
    const element = surface.current;
    if (!element || !isDesktop()) return undefined;
    let frame = 0;
    let disposed = false;

    const layout = (): void => {
      frame = 0;
      const rect = element.getBoundingClientRect();
      const covered = document.querySelector('[data-layer]') !== null || element.closest('[inert]') !== null;
      const visible = active && !covered && rect.width > 0 && rect.height > 0;
      if (!visible || !request) {
        if (lastLayout.current !== 'hidden') {
          lastLayout.current = 'hidden';
          void enqueue({ kind: 'hide' }).catch(() => undefined);
        }
        return;
      }
      const bounds = { x: Math.max(rect.x, 0), y: Math.max(rect.y, 0), width: rect.width, height: rect.height };
      const key = JSON.stringify(bounds);
      const opening = opened.current !== request.sequence;
      if (!opening && key === lastLayout.current) return;
      lastLayout.current = key;
      if (opening) {
        opened.current = request.sequence;
        setAddress(request.address);
      }
      const action: BrowserAction = opening ? { kind: 'open', address: request.address, bounds } : { kind: 'layout', bounds };
      enqueue(action).catch((failure: unknown) => {
        if (!disposed) {
          if (opening) opened.current = null;
          setError(errorMessage(failure));
        }
      });
    };
    const schedule = (): void => {
      if (!frame) frame = requestAnimationFrame(layout);
    };
    const size = new ResizeObserver(schedule);
    size.observe(element);
    const overlays = new MutationObserver(schedule);
    overlays.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['inert', 'data-layer'] });
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      size.disconnect();
      overlays.disconnect();
      window.removeEventListener('resize', schedule);
      lastLayout.current = '';
      void enqueue({ kind: 'hide' }).catch(() => undefined);
    };
  }, [active, request]);

  const act = (action: BrowserAction): void => {
    setError('');
    void enqueue(action).catch((failure: unknown) => setError(errorMessage(failure)));
  };
  return (
    <section className="browser-panel" aria-label="Navigateur intégré">
      <form className="browser-controls" onSubmit={(event) => {
        event.preventDefault();
        try {
          setError('');
          const target = browserAddress(address);
          if (!target) throw new Error('Saisissez une adresse ou une recherche.');
          openBrowser(target);
        } catch (failure) {
          setError(errorMessage(failure));
        }
      }}>
        <div className="browser-nav-group" aria-label="Navigation">
          <IconButton label="Retour" size="sm" disabled={!request} onClick={() => act({ kind: 'back' })}><ArrowLeft /></IconButton>
          <IconButton label="Avancer" size="sm" disabled={!request} onClick={() => act({ kind: 'forward' })}><ArrowRight /></IconButton>
          <IconButton label="Actualiser" size="sm" disabled={!request} onClick={() => act({ kind: 'reload' })}><RotateCw /></IconButton>
        </div>
        <div className="browser-address">
          <Search className="browser-address-icon" aria-hidden="true" />
          <TextInput label="Adresse ou recherche web" placeholder="Une adresse ou une recherche..." value={address} onChange={(event) => setAddress(event.target.value)} />
          <IconButton type="submit" label="Ouvrir ou rechercher" size="sm" disabled={!address.trim()}><ArrowRight /></IconButton>
        </div>
        <IconButton label="Ouvrir dans le navigateur externe" size="sm" disabled={!address.trim()} onClick={() => {
          const target = browserAddress(address);
          if (target) void openExternal(target).catch((failure: unknown) => setError(errorMessage(failure)));
        }}><ExternalLink /></IconButton>
        <IconButton label="Fermer la page" size="sm" disabled={!request} onClick={() => {
          act({ kind: 'close' });
          opened.current = null;
          useBrowserStore.setState({ request: null });
          setAddress('');
        }}><X /></IconButton>
      </form>
      {error ? <p className="browser-message" role="alert">{error}</p> : null}
      <div className="browser-surface" ref={surface}>
        {!request ? (
          <p className="browser-message">
            Saisissez une adresse ou utilisez <code>/browse &lt;url&gt;</code>. L’agent peut l’ouvrir aussi : demandez-lui d’écrire <code>/browse &lt;url&gt;</code> sur sa propre ligne, Lutin l’intercepte.
          </p>
        ) : null}
      </div>
    </section>
  );
}
