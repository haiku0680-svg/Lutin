/** Tests de `send.ts` : envoi du brouillon, texte conservé en cas d'échec ou de délai dépassé. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { draftKey, useDraftStore } from '@/features/composer/draft-store';
import { sendDraft } from '@/features/composer/send';

const switchModel = vi.fn();
let autoModelEnabled = false;
const models = [{
  id: 'example:free', providerID: 'openrouter', enabled: true, status: 'active',
  cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
  limit: { output: 8192, context: 32000 }, capabilities: { tools: true, input: ['text'] },
}];
const reportError = vi.fn();
const interrupt = vi.fn<() => Promise<void>>();
const busy: Record<string, boolean> = {};
const stopSpeaking = vi.fn(() => false);
const send = vi.fn<(id: string, text: string, delivery?: unknown, attachments?: unknown) => Promise<void>>();

// Les vrais magasins tirent le client HTTP et le navigateur : on les remplace à la frontière.
vi.mock('@/state/app-store', () => ({
  useAppStore: { getState: () => ({ autoModelEnabled, toast: vi.fn(), reportError, draft: { agent: null, model: null }, catalog: { models, commands: [] } }) },
}));
vi.mock('@/state/session-store', () => ({
  useSessionStore: { getState: () => ({ switchModel, send, interrupt, busy, sessions: {} }), subscribe: () => () => undefined },
}));

vi.mock('@/features/voice/voice-store', () => ({ stopSpeaking: () => stopSpeaking() }));

const KEY = draftKey('ses_1', null);
const text = (): string | undefined => useDraftStore.getState().drafts[KEY]?.text;

beforeEach(() => {
  vi.useFakeTimers();
  autoModelEnabled = false;
  switchModel.mockReset();
  reportError.mockReset();
  stopSpeaking.mockClear();
  send.mockReset();
  interrupt.mockReset();
  delete busy.ses_1;
  useDraftStore.setState({ drafts: {}, sending: {}, handledInsert: 0 });
  useDraftStore.getState().setText(KEY, 'Bonjour');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('sendDraft', () => {
  it('bloque un double envoi pendant le changement Auto et conserve le texte en cas de refus', async () => {
    autoModelEnabled = true;
    switchModel.mockRejectedValue(new Error('refus'));
    const request = { sessionID: 'ses_1', directory: null, delivery: 'steer' } as const;
    expect(await Promise.all([sendDraft(request), sendDraft(request)])).toEqual([false, false]);
    expect(switchModel).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
    expect(reportError).toHaveBeenCalledOnce();
    expect(text()).toBe('Bonjour');
    expect(useDraftStore.getState().sending[KEY]).toBeFalsy();
  });

  it('attend l?arr?t du tour avant d?envoyer le nouveau message', async () => {
    busy.ses_1 = true;
    let stopped: () => void = () => undefined;
    interrupt.mockReturnValue(new Promise<void>((resolve) => (stopped = resolve)));
    send.mockResolvedValue(undefined);

    const result = sendDraft({ sessionID: 'ses_1', directory: null, delivery: 'interrupt' });
    expect(interrupt).toHaveBeenCalledWith('ses_1');
    expect(send).not.toHaveBeenCalled();
    stopped();
    await expect(result).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith('ses_1', 'Bonjour', undefined, undefined);
  });

  it('conserve le brouillon si l?arr?t ?choue', async () => {
    busy.ses_1 = true;
    interrupt.mockRejectedValue(new Error('Arr?t refus?'));

    await expect(sendDraft({ sessionID: 'ses_1', directory: null, delivery: 'interrupt' })).resolves.toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(text()).toBe('Bonjour');
  });

  it('coupe la lecture à voix haute en cours, mais pas pour un brouillon vide', async () => {
    send.mockResolvedValue(undefined);
    await sendDraft({ sessionID: 'ses_1', directory: null, delivery: 'steer' });
    expect(stopSpeaking).toHaveBeenCalledOnce();

    stopSpeaking.mockClear();
    useDraftStore.getState().setText(KEY, '   ');
    await sendDraft({ sessionID: 'ses_1', directory: null, delivery: 'steer' });
    expect(stopSpeaking).not.toHaveBeenCalled();
  });

  it('efface le brouillon une fois l’envoi accepté', async () => {
    send.mockResolvedValue(undefined);
    await expect(sendDraft({ sessionID: 'ses_1', directory: null, delivery: 'steer' })).resolves.toBe(true);
    expect(text()).toBeUndefined();
    expect(useDraftStore.getState().sending[KEY]).toBeUndefined();
  });

  it('joint au message les fichiers glissés ou collés, après les @fichier mentionnés', async () => {
    send.mockResolvedValue(undefined);
    const drafts = useDraftStore.getState();
    drafts.setText(KEY, 'Voir @a.ts');
    drafts.setAttachments(KEY, [
      { kind: 'file', uri: 'file:///C:/p/a.ts', path: 'a.ts', mention: { start: 5, end: 10, text: '@a.ts' } },
    ]);
    drafts.setFiles(KEY, [
      { uri: 'file:///C:/p/a.ts', name: 'a.ts', path: 'C:/p/a.ts', size: 3, kind: 'file', preview: null },
      { uri: 'data:image/png;base64,AAAA', name: 'capture.png', path: null, size: 3, kind: 'image', preview: null },
    ]);
    await sendDraft({ sessionID: 'ses_1', directory: null, delivery: 'steer' });
    expect(send).toHaveBeenCalledWith('ses_1', 'Voir @a.ts', undefined, {
      files: [
        { uri: 'file:///C:/p/a.ts', name: 'a.ts', mention: { start: 5, end: 10, text: '@a.ts' } },
        { uri: 'data:image/png;base64,AAAA', name: 'capture.png' },
      ],
    });
    expect(useDraftStore.getState().drafts[KEY]).toBeUndefined();
  });

  it('garde le texte et notifie quand l’envoi est refusé', async () => {
    send.mockRejectedValue(new Error('403'));
    await expect(sendDraft({ sessionID: 'ses_1', directory: null, delivery: 'steer' })).resolves.toBe(false);
    expect(text()).toBe('Bonjour');
    expect(reportError).toHaveBeenCalledOnce();
  });

  it('après le délai dépassé, une réponse tardive retire le texte pour éviter un double envoi', async () => {
    let accept: () => void = () => undefined;
    send.mockReturnValue(new Promise<void>((resolve) => (accept = resolve)));
    const result = sendDraft({ sessionID: 'ses_1', directory: null, delivery: 'steer' });
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(result).resolves.toBe(false);
    expect(text()).toBe('Bonjour');
    accept();
    await vi.advanceTimersByTimeAsync(0);
    expect(text()).toBeUndefined();
  });

  it('une réponse tardive ne retire pas un texte retouché entre-temps', async () => {
    let accept: () => void = () => undefined;
    send.mockReturnValue(new Promise<void>((resolve) => (accept = resolve)));
    const result = sendDraft({ sessionID: 'ses_1', directory: null, delivery: 'steer' });
    await vi.advanceTimersByTimeAsync(30_000);
    await result;
    useDraftStore.getState().setText(KEY, 'Bonjour, et aussi…');
    accept();
    await vi.advanceTimersByTimeAsync(0);
    expect(text()).toBe('Bonjour, et aussi…');
  });

  it('un échec tardif ne produit pas de seconde notification', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let refuse: (reason: Error) => void = () => undefined;
    send.mockReturnValue(new Promise<void>((_, reject) => (refuse = reject)));
    const result = sendDraft({ sessionID: 'ses_1', directory: null, delivery: 'steer' });
    await vi.advanceTimersByTimeAsync(30_000);
    await result;
    refuse(new Error('tard'));
    await vi.advanceTimersByTimeAsync(0);
    expect(reportError).toHaveBeenCalledOnce();
    expect(text()).toBe('Bonjour');
    expect(warn).toHaveBeenCalledOnce();
  });
});
