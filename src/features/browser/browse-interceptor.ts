/**
 * Intercepteur : quand l'agent écrit sur une ligne seule `/browse <url>`, Lutin ouvre
 * cette adresse, attend le chargement, lit le texte visible du WebView et l'envoie à
 * l'agent comme message utilisateur — il « voit » la page ouverte.
 */
import { openBrowser, webAddress } from '@/features/browser/browser-store';
import { isDesktop, readBrowserText } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import { useSessionStore } from '@/state/session-store';

// Autorise un petit préfixe style `[E]`, `[AI]` ou un `>` de citation avant la commande.
const BROWSE_LINE = /^[ \t]*(?:[>[][^\n\]]{0,8}\]?[ \t]+)?\/browse[ \t]+(\S+)[ \t]*$/m;
const handled = new Set<string>();
let navigation = 0;
/** Reessaie les pages dont le contenu apparait apres le premier chargement. */
const INITIAL_READ_DELAY_MS = 1200;
const READ_RETRY_DELAY_MS = 500;
const READ_ATTEMPTS = 24;
const MAX_CHARS = 12_000;

async function feedPageToAgent(sessionID: string, url: string): Promise<void> {
  const request = ++navigation;
  const stale = () => request !== navigation || useSessionStore.getState().activeID !== sessionID;
  await new Promise((resolve) => setTimeout(resolve, INITIAL_READ_DELAY_MS));
  let text = '';
  let lastError: unknown;
  let previousText = '';
  let stableReads = 0;
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt += 1) {
    try {
      if (stale()) return;
      text = await readBrowserText();
      const currentText = text.trim();
      if (currentText.length >= 20) {
        stableReads = currentText === previousText ? stableReads + 1 : 0;
        previousText = currentText;
        if (stableReads >= 2) break;
      }
    } catch (error) {
      lastError = error;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, READ_RETRY_DELAY_MS));
  }
  if (stale()) return;
  const trimmed = text.trim().slice(0, MAX_CHARS);
  const message = trimmed.length >= 20
    ? `Texte visible sur ${url} (lu par Lutin, tronque a ${MAX_CHARS} caracteres) :\n${trimmed}`
    : `Lutin n'a pas reussi a lire le texte visible sur ${url}. La page charge peut-etre encore ou ne contient pas de texte lisible.${lastError instanceof Error ? ` Detail : ${lastError.message}` : ''}`;
  try {
    if (!window.confirm('Transmettre à l’IA le texte visible de ' + url + ' ?\n\n' + trimmed.slice(0, 360))) return;
    if (!stale()) await useSessionStore.getState().send(sessionID, message);
  } catch (error) {
    useAppStore.getState().reportError('Envoi du texte navigateur impossible', error);
  }
}

export function installBrowseInterceptor(): void {
  if (!isDesktop()) return;
  const installed = Date.now();
  useSessionStore.subscribe((state, previous) => {
    if (state.threads === previous.threads) return;
    for (const [sessionID, thread] of Object.entries(state.threads)) {
      if (state.activeID !== sessionID || thread === previous.threads[sessionID]) continue;
      for (const message of thread.messages) {
        if (message.type !== 'assistant' || message.finish === undefined || message.time.created < installed) continue;
        if (handled.has(message.id)) continue;
        handled.add(message.id);
        for (const part of message.content) {
          if (part.type !== 'text') continue;
          const match = BROWSE_LINE.exec(part.text);
          const raw = match?.[1];
          if (!raw || webAddress(raw) === null) continue;
          try {
            openBrowser(raw);
            void feedPageToAgent(sessionID, raw);
          } catch { /* adresse rejetée : on ignore. */ }
          break;
        }
      }
    }
  });
}
