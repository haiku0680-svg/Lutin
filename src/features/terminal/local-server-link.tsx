import { ExternalLink, Play } from 'lucide-react';
import { useState } from 'react';
import { openBrowser } from '@/features/browser/browser-store';
import { localServerUrl } from '@/features/terminal/local-server-address';
import { pathKey } from '@/features/terminal/terminal-titles';
import { isString, loadPreference, savePreference } from '@/lib/storage';
import { isDesktop, openExternal } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import { IconButton } from '@/ui/button';
import { TextInput } from '@/ui/field';

export function LocalServerLink({ directory, detectedUrl, onRun }: {
  directory: string;
  detectedUrl?: string;
  onRun: (script: string) => void;
}) {
  const key = 'dev-server:' + pathKey(directory);
  const [script, setScript] = useState(() => loadPreference(key, '', isString));
  const [manualAddress, setManualAddress] = useState<string | null>(null);
  const address = manualAddress ?? detectedUrl ?? '';

  return (
    <div className="term-server-tools">
      <form className="term-server-link" onSubmit={(event) => {
        event.preventDefault();
        const command = script.trim();
        if (!command) return;
        savePreference(key, command);
        setManualAddress(null);
        onRun(command);
      }}>
        <TextInput label="Commande du serveur de développement" placeholder="npm.cmd run dev" value={script}
          onChange={(event) => setScript(event.target.value)} />
        <IconButton type="submit" label="Lancer le serveur dans un terminal dédié" size="sm" disabled={!script.trim()}>
          <Play />
        </IconButton>
      </form>
      <form className="term-server-link" onSubmit={(event) => {
        event.preventDefault();
        const url = localServerUrl(address);
        if (!url) {
          useAppStore.getState().reportError('Adresse du serveur local invalide', new Error('Saisissez une adresse comme http://localhost:3000.'));
          return;
        }
        Promise.resolve().then(() => isDesktop() ? openBrowser(url) : openExternal(url)).catch((error: unknown) =>
          useAppStore.getState().reportError('Impossible d’ouvrir le serveur local', error),
        );
      }}>
        <TextInput label="Adresse du serveur local" placeholder="http://localhost:3000" value={address}
          onChange={(event) => setManualAddress(event.target.value)} />
        <IconButton type="submit" label="Ouvrir le serveur local" size="sm" disabled={!address.trim()}>
          <ExternalLink />
        </IconButton>
      </form>
    </div>
  );
}
