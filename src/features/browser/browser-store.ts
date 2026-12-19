import { create } from 'zustand';
import { isDesktop } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';

export const useBrowserStore = create<{ request: { address: string; sequence: number } | null }>(() => ({ request: null }));

export function webAddress(raw: string): string | null {
  const text = raw.trim();
  if (!text || /\s/.test(text)) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(text);
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i.test(text);
  // shortcut: un mot nu sans point n'est pas une adresse (évite "youtube" → "https://youtube/"). Retirer si on ajoute un vrai champ recherche.
  if (!hasScheme && !local && !/^[^/?#]*\.[a-z]/i.test(text)) return null;
  const candidate = local ? 'http://' + text : hasScheme ? text : 'https://' + text;
  if (!URL.canParse(candidate)) return null;
  const url = new URL(candidate);
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
  if (['tauri.localhost', 'ipc.localhost'].includes(url.hostname)) return null;
  return url.href;
}

/** Une entree qui n'est pas une adresse devient une recherche web. */
export function browserAddress(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  const address = webAddress(text);
  if (address) return address;
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) || /^(localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i.test(text)) return null;
  return `https://duckduckgo.com/?q=${encodeURIComponent(text)}`;
}

export function openBrowser(raw?: string): void {
  if (!isDesktop()) throw new Error('Ouvrez Lutin pour utiliser le navigateur intégré.');
  if (raw !== undefined) {
    const address = webAddress(raw);
    if (!address) throw new Error('Saisissez une adresse HTTP ou HTTPS valide.');
    useBrowserStore.setState((state) => ({ request: { address, sequence: (state.request?.sequence ?? 0) + 1 } }));
  }
  useAppStore.getState().openWorkbench('browser');
}
