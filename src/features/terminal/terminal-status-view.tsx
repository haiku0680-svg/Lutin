import { Plus, RotateCw, SquareTerminal, X } from 'lucide-react';
import { LutinSprite } from '@/features/lutin/lutin-sprite';
import { Scanner } from '@/features/lutin/scanner';
import { exitText, isOpening, reconnectText, type TabSnapshot } from '@/features/terminal/terminal-status';
import { basename } from '@/lib/path';
import { Button } from '@/ui/button';
import { EmptyState, ErrorState } from '@/ui/states';

interface TerminalCoverProps {
  directory: string;
  tab: TabSnapshot | undefined;
  /** Le dossier a déjà eu un terminal : sans onglet, c'est que l'utilisateur les a fermés. */
  started: boolean;
  onCreate: () => void;
  onRestart: () => void;
}

/**
 * Ce qui recouvre l'écran quand il n'y a rien à y lire : ouverture en cours, échec du
 * lancement, ou plus aucun terminal. `null` quand l'écran doit rester visible.
 */
export function TerminalCover({ directory, tab, started, onCreate, onRestart }: TerminalCoverProps) {
  if (!tab) {
    if (!started) return <OpeningCover />;
    return (
      <div className="term-cover">
        <EmptyState
          compact
          icon={<SquareTerminal />}
          title="Aucun terminal ouvert"
          description={
            <>
              Ouvrez un shell dans <span className="mono">{basename(directory) || directory}</span>
            </>
          }
          action={
            <Button size="sm" variant="primary" icon={<Plus />} onClick={onCreate}>
              Nouveau terminal
            </Button>
          }
        />
      </div>
    );
  }
  if (isOpening(tab)) return <OpeningCover attempt={tab.attempt} />;
  if (tab.phase === 'failed') {
    return (
      <div className="term-cover">
        <ErrorState compact title="Impossible d’ouvrir le terminal" message={tab.error ?? undefined} onRetry={onRestart} />
      </div>
    );
  }
  return null;
}

function OpeningCover({ attempt = 0 }: { attempt?: number }) {
  return (
    <div className="term-cover" role="status" aria-live="polite">
      <div className="term-opening">
        <LutinSprite mood="working" scale={3} />
        <p className="term-opening-text">Ouverture du terminal…</p>
        {attempt > 0 ? (
          <p className="term-opening-hint">
            Le serveur tarde à répondre, nouvelle tentative{attempt > 1 ? ` (essai ${attempt})` : ''}
          </p>
        ) : null}
      </div>
    </div>
  );
}

interface TerminalBannerProps {
  tab: TabSnapshot | undefined;
  onReconnect: () => void;
  onRestart: () => void;
  onClose: () => void;
}

/** Bandeau sous l'écran, qui laisse lire la sortie : reconnexion, processus terminé ou disparu. */
export function TerminalBanner({ tab, onReconnect, onRestart, onClose }: TerminalBannerProps) {
  if (!tab) return null;
  if (tab.phase === 'reconnecting' && tab.connected) {
    return (
      <div className="term-banner" data-tone="warn" role="status" aria-live="polite">
        <Scanner tone="warn" size="sm" />
        <span className="term-banner-text truncate">{reconnectText(tab.attempt)}</span>
        <Button size="sm" variant="ghost" onClick={onReconnect}>
          Réessayer maintenant
        </Button>
      </div>
    );
  }
  if (tab.phase !== 'exited' && tab.phase !== 'lost') return null;
  const tone = tab.phase === 'exited' ? (tab.exitCode === 0 || tab.exitCode === null ? 'mute' : 'warn') : 'err';
  return (
    <div className="term-banner" data-tone={tone} role="status" aria-live="polite">
      <span className="term-banner-pixel" aria-hidden="true" />
      <span className="term-banner-text truncate">
        {tab.phase === 'exited' ? exitText(tab.exitCode) : 'Ce terminal n’existe plus sur le serveur'}
      </span>
      <Button size="sm" icon={<RotateCw />} onClick={onRestart}>
        Relancer
      </Button>
      <Button size="sm" variant="ghost" icon={<X />} onClick={onClose}>
        Fermer
      </Button>
    </div>
  );
}
