import { ExternalLink, RotateCw } from 'lucide-react';
import { useState } from 'react';
import { LutinSprite } from '@/features/lutin/lutin-sprite';
import { Scanner } from '@/features/lutin/scanner';
import { openExternal } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import { restartApp } from '@/state/boot';
import { Button } from '@/ui/button';

const ERROR_TITLES: Record<string, string> = {
  'cli-not-found': 'OpenCode est introuvable',
  'cli-too-old': 'Cette version d’OpenCode est trop ancienne',
  'spawn-failed': 'Impossible de lancer OpenCode',
  'startup-timeout': 'OpenCode met trop de temps à démarrer',
  'exited-early': 'OpenCode s’est arrêté au démarrage',
  'dev-not-configured': 'Aucun serveur configuré',
  exited: 'Le serveur OpenCode s’est arrêté',
  unreachable: 'Le serveur OpenCode ne répond pas',
  unauthorized: 'Connexion refusée',
};

/** Écran de démarrage, et écran de panne si le serveur OpenCode ne peut pas être joint. */
export function BootScreen() {
  const boot = useAppStore((state) => state.boot);
  const [retrying, setRetrying] = useState(false);

  if (boot.phase === 'ready') return null;

  if (boot.phase === 'starting') {
    return (
      <main className="boot grid-dots" role="status" aria-live="polite">
        <LutinSprite mood="working" scale={8} />
        <h1 className="boot-title pixel">Lutin</h1>
        <Scanner size="lg" />
        <p className="boot-step">{boot.step}</p>
      </main>
    );
  }

  const needsInstall = boot.kind === 'cli-not-found' || boot.kind === 'cli-too-old';
  const retry = (): void => {
    setRetrying(true);
    void restartApp().finally(() => setRetrying(false));
  };

  return (
    <main className="boot grid-dots" role="alert">
      <LutinSprite mood="error" scale={8} />
      <h1 className="boot-error-title">{ERROR_TITLES[boot.kind] ?? 'Le démarrage a échoué'}</h1>
      <p className="boot-message selectable">{boot.message}</p>
      {boot.detail ? <p className="boot-detail mono selectable">{boot.detail}</p> : null}
      <div className="row">
        {needsInstall ? (
          <Button
            icon={<ExternalLink />}
            onClick={() => {
              openExternal('https://opencode.ai/download').catch((error: unknown) =>
                useAppStore.getState().reportError('Lien impossible à ouvrir', error),
              );
            }}
          >
            Installer OpenCode Desktop v2
          </Button>
        ) : null}
        <Button variant="primary" icon={<RotateCw />} busy={retrying} onClick={retry}>
          Réessayer
        </Button>
      </div>
    </main>
  );
}
