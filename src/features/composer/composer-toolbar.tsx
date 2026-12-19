import { CornerDownLeft, Square } from 'lucide-react';
import type { ReactNode } from 'react';
import type { SessionID } from '@/api/types';
import { AgentPicker } from '@/features/composer/agent-picker';
import { SEND_LABELS } from '@/features/composer/composer-text';
import { ModelPicker } from '@/features/composer/model-picker';
import type { InputMode } from '@/features/composer/submission';
import type { AgentStop } from '@/features/composer/use-agent-stop';
import { useModelSelection } from '@/features/composer/use-model-selection';
import { useAppStore } from '@/state/app-store';
import { VariantPicker } from '@/features/composer/variant-picker';
import { shortcutLabel } from '@/lib/hotkeys';
import { Button } from '@/ui/button';

interface ComposerToolbarProps {
  sessionID: SessionID | null;
  mode: InputMode['kind'];
  /** Il y a quelque chose à envoyer. */
  canSend: boolean;
  sending: boolean;
  /** L'agent travaille : le bouton « Arrêter » se montre. */
  busy: boolean;
  /** Une demande de l'agent porte déjà l'action principale de l'écran. */
  demoted: boolean;
  stop: AgentStop;
  onSend: () => void;
  /** Le trombone, en tête de barre. */
  attach: ReactNode;
  /** Le micro de dictée, juste avant l'envoi. */
  dictate: ReactNode;
}

/** Sous le texte, dans le cadre : qui répondra (agent, modèle, réflexion) et les actions. */
export function ComposerToolbar({
  sessionID,
  mode,
  canSend,
  sending,
  busy,
  demoted,
  stop,
  onSend,
  attach,
  dictate,
}: ComposerToolbarProps) {
  const selection = useModelSelection(sessionID);
  const autoModelEnabled = useAppStore((state) => state.autoModelEnabled);
  const sendLabel = SEND_LABELS[mode];
  return (
    <div className="composer-toolbar">
      {attach}
      <div className="composer-pickers">
        <AgentPicker sessionID={sessionID} />
        <ModelPicker selection={selection} />
        {!autoModelEnabled && <VariantPicker selection={selection} />}
      </div>
      <div className="composer-actions">
        {dictate}
        {busy ? (
          <Button
            variant="danger"
            className="composer-stop"
            icon={<Square aria-hidden="true" />}
            busy={stop.stopping}
            data-armed={stop.armed || undefined}
            aria-label="Arrêter l’agent"
            title="Arrêter l’agent"
            onClick={stop.stop}
          >
            Arrêter
          </Button>
        ) : null}
        <Button
          variant={demoted ? 'secondary' : 'primary'}
          className="composer-send"
          icon={<CornerDownLeft aria-hidden="true" />}
          busy={sending}
          disabled={!canSend}
          // Le libellé disparaît quand la place manque : le nom accessible ne doit pas en dépendre.
          aria-label={sendLabel}
          title={`${sendLabel} (${shortcutLabel('Enter')})`}
          onClick={onSend}
        >
          {sendLabel}
        </Button>
      </div>
    </div>
  );
}
