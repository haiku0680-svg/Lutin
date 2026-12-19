import {
  BookOpen,
  Bot,
  FileDiff,
  FilePen,
  FilePlus,
  FileText,
  FolderSearch,
  Globe,
  Link,
  ListTodo,
  MessageCircleQuestionMark,
  Terminal,
  TextSearch,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import type { ToolPart } from '@/api/types';
import { Elapsed } from '@/features/chat/elapsed';
import { FileLink } from '@/features/chat/file-link';
import { RowShell } from '@/features/chat/row-shell';
import { ToolBody } from '@/features/chat/tool-body';
import { summarizeTool, type ToolKind, type ToolStatus } from '@/features/chat/tool-model';
import { Scanner } from '@/features/lutin/scanner';
import { formatDuration, formatInteger } from '@/lib/format';

const ICONS: Record<ToolKind, LucideIcon> = {
  read: FileText,
  write: FilePlus,
  edit: FilePen,
  patch: FileDiff,
  shell: Terminal,
  glob: FolderSearch,
  grep: TextSearch,
  todo: ListTodo,
  subagent: Bot,
  websearch: Globe,
  webfetch: Link,
  skill: BookOpen,
  question: MessageCircleQuestionMark,
  other: Wrench,
};

/** État dit par les lecteurs d'écran à la suite du verbe ; à l'écran, il se voit autrement. */
const STATUS_TEXT: Record<ToolStatus, string> = {
  preparing: 'en préparation',
  running: 'en cours',
  done: 'terminé',
  error: 'échec',
  interrupted: 'interrompu',
};

interface ToolRowProps {
  rowKey: string;
  part: ToolPart;
  /** L'appel est réellement en cours (voir la chronologie). */
  active: boolean;
  tabbable: boolean;
  directory: string | null;
}

/**
 * Carte d'outil : une ligne (icône, verbe, complément, chiffre clé, durée, état), dépliable
 * pour voir l'entrée et la sortie. Le détail n'est construit qu'une fois la carte ouverte.
 */
export const ToolRow = memo(function ToolRow({ rowKey, part, active, tabbable, directory }: ToolRowProps) {
  const [expanded, setExpanded] = useState(false);
  const summary = useMemo(() => summarizeTool(part, active, directory), [part, active, directory]);
  const Icon = ICONS[summary.kind];
  const underway = summary.status === 'preparing' || summary.status === 'running';

  return (
    <RowShell
      rowKey={rowKey}
      expanded={expanded}
      onToggle={setExpanded}
      tabbable={tabbable}
      tone={summary.status === 'error' ? 'err' : summary.status === 'interrupted' ? 'warn' : undefined}
      label={[
        [summary.verb, summary.pathLabel ?? summary.target].filter(Boolean).join(' '),
        STATUS_TEXT[summary.status],
        summary.note,
      ]
        .filter(Boolean)
        .join(', ')}
      heading={
        <>
          <Icon className="thread-row-icon" aria-hidden="true" />
          <span className="thread-row-verb">{summary.verb}</span>
          {summary.path === null && summary.target !== null ? <span className="thread-row-target">{summary.target}</span> : null}
        </>
      }
      link={
        summary.path !== null ? (
          <FileLink
            className="thread-row-link"
            path={summary.path}
            label={summary.pathLabel ?? summary.path}
            line={summary.line ?? undefined}
            tabIndex={tabbable ? 0 : -1}
          />
        ) : undefined
      }
      trailing={
        <>
          {summary.note !== null ? (
            <span className="thread-row-note" data-tone={summary.noteTone}>
              {summary.note}
            </span>
          ) : null}
          {summary.additions !== null || summary.deletions !== null ? (
            <span className="thread-row-stats num">
              {summary.additions ? <span className="thread-add">+{formatInteger(summary.additions)}</span> : null}
              {summary.deletions ? <span className="thread-del">−{formatInteger(summary.deletions)}</span> : null}
            </span>
          ) : null}
          {summary.status === 'error' ? <span className="thread-row-flag">échec</span> : null}
          {summary.status === 'interrupted' ? <span className="thread-row-flag">interrompu</span> : null}
          {underway ? (
            <>
              <Elapsed since={summary.startedAt} className="thread-row-time" />
              <Scanner size="sm" tone="info" />
            </>
          ) : summary.durationMs !== null ? (
            <span className="thread-row-time num">{formatDuration(summary.durationMs)}</span>
          ) : null}
        </>
      }
    >
      <ToolBody part={part} summary={summary} directory={directory} />
    </RowShell>
  );
});
