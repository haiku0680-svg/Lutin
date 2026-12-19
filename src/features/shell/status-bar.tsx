import { Bot, Coins, Cpu, Folder, GitBranch, Wrench } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { TokenUsage } from '@/api/types';
import { api } from '@/api/endpoints';
import { Scanner, scannerForMood } from '@/features/lutin/scanner';
import { useSessionMood } from '@/features/lutin/use-mood';
import { VoiceStatus } from '@/features/voice/voice-status';
import { formatCompact, formatCost, formatElapsed, formatModelRef, totalTokens } from '@/lib/format';
import { shortenPath } from '@/lib/path';
import { useNow } from '@/lib/use-now';
import { useResource } from '@/lib/use-resource';
import { findModel, useAppStore } from '@/state/app-store';
import { useServerEvent } from '@/state/event-bus';
import { useActiveSession, useActivity, useIsBusy, useSessionStore, useWorkDirectory } from '@/state/session-store';
import { Popover } from '@/ui/popover';

const STREAM_LABELS = { open: 'en direct', connecting: 'reconnexion…', closed: 'hors ligne' } as const;
const BRANCH_EVENTS = ['vcs.branch.updated'] as const;
const GAUGE_CELLS = [0, 1, 2, 3, 4, 5, 6, 7] as const;

function StreamStatus() {
  const stream = useAppStore((state) => state.stream);
  const version = useAppStore((state) => (state.boot.phase === 'ready' ? state.boot.info.version : null));
  return (
    <span className="shell-status-item" title="État de la liaison avec le serveur OpenCode local">
      <span className="shell-stream-dot" data-status={stream} aria-hidden="true" />
      <span>{STREAM_LABELS[stream]}</span>
      {version ? <span className="shell-status-faint">opencode {version}</span> : null}
    </span>
  );
}

function Location({ directory }: { directory: string }) {
  const openWorkbench = useAppStore((state) => state.openWorkbench);
  const vcs = useResource(`vcs|${directory}`, (signal) => api.vcs.info(directory, signal));
  useServerEvent(BRANCH_EVENTS, vcs.reload);
  const branch = vcs.data?.branch.current;
  return (
    <>
      <button
        type="button"
        className="shell-status-item shell-status-button"
        title={`${directory} — ouvrir les fichiers`}
        onClick={() => openWorkbench('files')}
      >
        <Folder aria-hidden="true" />
        <span className="truncate">{shortenPath(directory, 44)}</span>
      </button>
      {branch ? (
        <button
          type="button"
          className="shell-status-item shell-status-button"
          title={`Branche ${branch} — voir les modifications`}
          onClick={() => openWorkbench('diff')}
        >
          <GitBranch aria-hidden="true" />
          <span className="truncate">{branch}</span>
        </button>
      ) : null}
    </>
  );
}

/** Part du contexte du modèle occupée par la conversation, d'après la dernière étape. */
function UsagePopover({
  anchor,
  open,
  onClose,
  used,
  limit,
  usage,
  session,
  tools,
}: {
  anchor: React.RefObject<HTMLButtonElement | null>;
  open: boolean;
  onClose: () => void;
  used: number;
  limit: number;
  usage: TokenUsage | null;
  session: NonNullable<ReturnType<typeof useActiveSession>>;
  tools: readonly { name: string; count: number }[];
}) {
  return (
    <Popover open={open} onClose={onClose} anchor={anchor} placement="top-end" label="Détails d’utilisation de la conversation" className="usage-popover">
      <div className="usage-popover-head">
        <div>
          <h2>Utilisation de la conversation</h2>
          <p>Mesures locales fournies par OpenCode</p>
        </div>
      </div>
      <div className="usage-popover-kpis">
        <div className="usage-popover-kpi"><span>Contexte dernier appel</span><strong>{formatCompact(used)} / {formatCompact(limit)}</strong></div>
        <div className="usage-popover-kpi"><span>Jetons cumulés</span><strong>{formatCompact(totalTokens(session.tokens))}</strong></div>
        <div className="usage-popover-kpi"><span>Coût session</span><strong>{formatCost(session.cost)}</strong></div>
      </div>
      {usage ? (
        <section className="usage-popover-section" aria-labelledby="usage-token-heading">
          <h3 id="usage-token-heading">Dernier appel modèle</h3>
          <div className="usage-popover-row"><span>Entrée hors cache</span><strong>{formatCompact(usage.input)}</strong></div>
          <div className="usage-popover-row"><span>Cache lu</span><strong>{formatCompact(usage.cache.read)}</strong></div>
          <div className="usage-popover-row"><span>Cache écrit</span><strong>{formatCompact(usage.cache.write)}</strong></div>
          <div className="usage-popover-row"><span>Sortie</span><strong>{formatCompact(usage.output)}</strong></div>
          <div className="usage-popover-row"><span>Réflexion</span><strong>{formatCompact(usage.reasoning)}</strong></div>
        </section>
      ) : null}
      <section className="usage-popover-section usage-popover-tools" aria-labelledby="usage-tools-heading">
        <h3 id="usage-tools-heading">Outils appelés dans l’historique chargé ({tools.reduce((sum, item) => sum + item.count, 0)})</h3>
        {tools.length > 0 ? tools.slice(0, 8).map((tool) => (
          <div className="usage-popover-row" key={tool.name}><span>{tool.name}</span><strong>{tool.count}</strong></div>
        )) : <p className="shell-status-faint">Aucun appel d’outil dans les messages chargés.</p>}
      </section>
    </Popover>
  );
}

function ContextGauge({
  used,
  limit,
  usage,
  session,
  tools,
}: {
  used: number;
  limit: number;
  usage: TokenUsage | null;
  session: NonNullable<ReturnType<typeof useActiveSession>>;
  tools: readonly { name: string; count: number }[];
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const ratio = Math.min(1, used / limit);
  const filled = Math.round(ratio * GAUGE_CELLS.length);
  const level = ratio >= 0.95 ? 'err' : ratio >= 0.8 ? 'warn' : 'ok';
  const percent = Math.round(ratio * 100);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="shell-status-item shell-status-button shell-status-metric"
        aria-label={`Utilisation du contexte : ${percent} %. Ouvrir les détails des jetons et outils.`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`Contexte du dernier appel : ${formatCompact(used)} jetons sur ${formatCompact(limit)} (${percent} %)`}
        onClick={() => setOpen(!open)}
      >
        <span className="shell-gauge" data-level={level} aria-hidden="true">
          {GAUGE_CELLS.map((cell) => (
            <i key={cell} data-on={cell < filled || undefined} />
          ))}
        </span>
        <span className="num">ctx {percent} %</span>
      </button>
      <UsagePopover anchor={anchor} open={open} onClose={() => setOpen(false)} used={used} limit={limit} usage={usage} session={session} tools={tools} />
    </>
  );
}

function SessionStatus() {
  const session = useActiveSession();
  const catalog = useAppStore((state) => state.catalog);
  const draft = useAppStore((state) => state.draft);
  const busy = useIsBusy(session?.id);
  const activity = useActivity(session?.id);
  const mood = useSessionMood(session?.id);
  const now = useNow(1000, busy);

  // Jetons de la dernière étape terminée : c'est ce qui occupe la fenêtre de contexte.
  const thread = useSessionStore((state) => state.activeID ? state.threads[state.activeID] : undefined);
  const lastUsage = useMemo(() => {
    if (!thread) return null;
    for (let index = thread.messages.length - 1; index >= 0; index -= 1) {
      const message = thread.messages[index];
      if (message?.type === 'assistant' && message.tokens) return message.tokens;
    }
    return null;
  }, [thread]);
  const contextTokens = lastUsage
    ? lastUsage.input + lastUsage.output + lastUsage.reasoning + lastUsage.cache.read + lastUsage.cache.write
    : 0;
  const tools = useMemo(() => {
    const counts = new Map<string, number>();
    for (const message of thread?.messages ?? []) {
      if (message.type !== 'assistant') continue;
      for (const part of message.content) {
        if (part.type === 'tool') counts.set(part.name, (counts.get(part.name) ?? 0) + 1);
      }
    }
    return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [thread]);

  const modelRef = session ? session.model : (draft.model ?? undefined);
  const model = findModel(catalog.models, modelRef) ?? (modelRef ? undefined : (catalog.defaultModel ?? undefined));
  const modelLabel = model?.name ?? (modelRef ? formatModelRef(modelRef) : 'modèle par défaut');
  const agent = session ? session.agent : (draft.agent ?? undefined);
  const scanner = scannerForMood(mood);

  return (
    <>
      {busy ? (
        <span className="shell-status-item shell-status-activity" role="status">
          <Scanner mode={scanner.mode} tone={scanner.tone} size="sm" />
          <span className="truncate">
            {activity.label}
            {activity.detail ? ` ${activity.detail}` : ''}
          </span>
          <span className="num shell-status-faint">{formatElapsed(now - activity.since)}</span>
        </span>
      ) : null}
      <span className="grow" />
      {agent ? (
        <span className="shell-status-item" title="Agent de la conversation">
          <Bot aria-hidden="true" />
          <span>{agent}</span>
        </span>
      ) : null}
      <span className="shell-status-item" title={modelRef ? formatModelRef(modelRef) : 'Modèle par défaut du serveur'}>
        <Cpu aria-hidden="true" />
        <span className="truncate">{modelLabel}</span>
      </span>
      {session ? (
        <>
          {model && contextTokens > 0 ? <ContextGauge used={contextTokens} limit={model.limit.context} usage={lastUsage} session={session} tools={tools} /> : null}
          <span className="shell-status-item" title="Jetons cumulés facturés et coût de cette conversation">
            <Coins aria-hidden="true" />
            <span className="num">{formatCompact(totalTokens(session.tokens))} · {formatCost(session.cost)}</span>
          </span>
          <span className="shell-status-item" title="Appels d’outils dans les messages actuellement chargés">
            <Wrench aria-hidden="true" />
            <span className="num">{tools.reduce((sum, tool) => sum + tool.count, 0)} outils</span>
          </span>
        </>
      ) : null}
    </>
  );
}

/** Barre d'état : liaison au serveur, dossier et branche, puis l'essentiel de la conversation ouverte. */
export function StatusBar() {
  const directory = useWorkDirectory();
  return (
    <footer className="shell-statusbar" data-modal-inert="">
      <StreamStatus />
      {directory ? <Location directory={directory} /> : null}
      <VoiceStatus />
      <SessionStatus />
    </footer>
  );
}
