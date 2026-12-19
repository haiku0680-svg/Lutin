import { beforeEach, describe, expect, it, vi } from 'vitest';

const openBrowser = vi.fn<(raw: string) => void>();
const readBrowserText = vi.fn<() => Promise<string>>(() => Promise.resolve('Texte visible extrait de la page.'));
const send = vi.fn<(sessionID: string, message: string) => Promise<void>>(() => Promise.resolve());
const reportError = vi.fn();

vi.mock('@/features/browser/browser-store', () => ({
  openBrowser,
  webAddress: (raw: string): string | null => /\.[a-z]/i.test(raw) ? raw : null,
}));
vi.mock('@/platform/backend', () => ({ isDesktop: () => true, readBrowserText }));
vi.mock('@/state/app-store', () => ({ useAppStore: { getState: () => ({ reportError }) } }));
vi.mock('@/state/session-store', () => {
  let listener: ((state: State, previous: State) => void) | null = null;
  return {
    useSessionStore: {
      getState: () => ({ send, activeID: 's1' }),
      subscribe: (callback: typeof listener) => {
        listener = callback;
        return () => { listener = null; };
      },
      __fire: (next: State, prev: State) => listener?.(next, prev),
    },
  };
});

type Thread = { messages: Array<Record<string, unknown>> };
interface State { activeID?: string; threads: Record<string, Thread> }

async function load(): Promise<{ fire: (next: State, prev: State) => void }> {
  const mod = await import('@/features/browser/browse-interceptor');
  mod.installBrowseInterceptor();
  const store = await import('@/state/session-store');
  return { fire: (store.useSessionStore as unknown as { __fire: (n: State, p: State) => void }).__fire };
}

describe('browse interceptor', () => {
  beforeEach(() => { vi.stubGlobal('window', { confirm: () => true }); openBrowser.mockReset(); readBrowserText.mockReset().mockResolvedValue('Texte visible extrait de la page.'); send.mockReset().mockResolvedValue(); reportError.mockReset(); vi.resetModules(); });

  it('opens the browser when a finished assistant message contains /browse <url>', async () => {
    const { fire } = await load();
    const prev: State = { threads: {} };
    const next: State = { activeID: 's1', threads: { s1: { messages: [
      { id: 'm1', type: 'assistant', time: { created: Date.now() }, finish: 'stop', content: [{ type: 'text', text: 'voilà\n[E] /browse https://www.youtube.com\nfini' }] },
    ] } } };
    fire(next, prev);
    expect(openBrowser).toHaveBeenCalledWith('https://www.youtube.com');
    fire(next, prev);
    expect(openBrowser).toHaveBeenCalledTimes(1);
    await vi.waitFor(
      () => expect(send).toHaveBeenCalledWith('s1', expect.stringContaining('Texte visible extrait de la page.')),
      { timeout: 5000 },
    );
  });

  it('ne rejoue pas une navigation historique', async () => {
    const { fire } = await load();
    fire({ activeID: 's1', threads: { s1: { messages: [{ id: 'old', type: 'assistant', time: { created: 1 }, finish: 'stop', content: [{ type: 'text', text: '/browse https://x.test' }] }] } } }, { threads: {} });
    expect(openBrowser).not.toHaveBeenCalled();
  });

  it('ignores unfinished messages, bare words, and inline mentions', async () => {
    const { fire } = await load();
    const prev: State = { threads: {} };
    const next: State = { activeID: 's1', threads: { s1: { messages: [
      { id: 'm1', type: 'assistant', time: { created: Date.now() }, content: [{ type: 'text', text: '/browse https://x.test' }] },
      { id: 'm2', type: 'assistant', time: { created: Date.now() }, finish: 'stop', content: [{ type: 'text', text: '/browse youtube' }] },
      { id: 'm3', type: 'assistant', time: { created: Date.now() }, finish: 'stop', content: [{ type: 'text', text: 'voir /browse https://x.test maintenant' }] },
    ] } } };
    fire(next, prev);
    expect(openBrowser).not.toHaveBeenCalled();
  });
});
