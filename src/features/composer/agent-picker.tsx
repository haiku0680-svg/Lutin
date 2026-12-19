import { Bot, ChevronDown, RotateCw } from 'lucide-react';
import { useRef, useState } from 'react';
import type { SessionID } from '@/api/types';
import { useAppStore } from '@/state/app-store';
import { useSession, useSessionStore } from '@/state/session-store';
import { Button } from '@/ui/button';
import { Menu, type MenuEntry } from '@/ui/menu';
import { usePopoverFocus } from '@/features/composer/use-popover-focus';

interface AgentPickerProps {
  /** Conversation ouverte, ou `null` : le choix vaut pour la prochaine conversation. */
  sessionID: SessionID | null;
  disabled?: boolean;
}

/** Choix de l'agent qui répondra : celui de la conversation, ou celui du brouillon. */
export function AgentPicker({ sessionID, disabled = false }: AgentPickerProps) {
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const agents = useAppStore((state) => state.catalog.agents);
  const status = useAppStore((state) => state.catalog.status);
  const draftAgent = useAppStore((state) => state.draft.agent);
  const session = useSession(sessionID);
  usePopoverFocus(open, '.composer-menu-agent');

  const current = sessionID === null ? draftAgent : (session?.agent ?? null);
  // L'agent d'une conversation peut manquer au catalogue (sous-agent, agent retiré de la
  // configuration) : son identifiant reste alors la meilleure façon de le nommer.
  const label = current === null ? 'Agent par défaut' : (agents.find((agent) => agent.id === current)?.name ?? current);

  const choose = (agentID: string | null): void => {
    if (sessionID === null) {
      useAppStore.getState().setDraft({ agent: agentID });
      return;
    }
    if (agentID === null || agentID === current) return;
    useSessionStore
      .getState()
      .switchAgent(sessionID, agentID)
      .catch((error: unknown) => useAppStore.getState().reportError('Changement d’agent impossible', error));
  };

  const items: MenuEntry[] = [];
  if (agents.length === 0) {
    if (status === 'error') {
      items.push(
        { type: 'heading', id: 'error', label: 'Agents indisponibles' },
        { id: 'retry', label: 'Réessayer', icon: <RotateCw />, onSelect: () => void useAppStore.getState().loadCatalog() },
      );
    } else {
      const waiting = status === 'loading' || status === 'idle';
      items.push({ id: 'none', label: waiting ? 'Chargement des agents…' : 'Aucun agent disponible', disabled: true, onSelect: () => undefined });
    }
  } else {
    if (sessionID === null) {
      // Seul un brouillon peut revenir à « aucun choix » : une conversation a toujours un agent.
      items.push(
        { id: 'default', label: 'Par défaut', checked: current === null, onSelect: () => choose(null) },
        { type: 'separator', id: 'separator' },
      );
    }
    for (const agent of agents) {
      items.push({
        id: `agent:${agent.id}`,
        label: agent.name,
        // L'identifiant n'est rappelé que s'il dit autre chose que le nom (« build » sous « Build » : non).
        hint: agent.name.toLowerCase() === agent.id.toLowerCase() ? undefined : agent.id,
        checked: agent.id === current,
        onSelect: () => choose(agent.id),
      });
    }
  }

  return (
    <>
      <Button
        ref={anchorRef}
        variant="ghost"
        size="sm"
        className="composer-picker"
        icon={<Bot aria-hidden="true" />}
        trailing={<ChevronDown className="composer-picker-chevron" aria-hidden="true" />}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Agent : ${label}`}
        title={`Agent : ${label}`}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        {label}
      </Button>
      <Menu
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchorRef}
        items={items}
        label="Choisir l’agent"
        placement="top-start"
        className="composer-menu composer-menu-agent"
      />
    </>
  );
}
