import type { ComposerDelivery } from '@/features/composer/send';
import { DictationNotice } from '@/features/composer/dictation-notice';
import { useDictationStore } from '@/features/composer/dictation-store';
import { Kbd } from '@/ui/badge';
import { Segmented, type SegmentOption } from '@/ui/tabs';

interface ComposerFooterProps {
  /** L'agent travaille : Échap (deux fois) peut l'arrêter. */
  busy: boolean;
  /** Une première pression sur Échap attend sa confirmation. */
  escapeArmed: boolean;
  sending: boolean;
  /** Remise choisie, ou `null` quand le choix n'a pas lieu d'être (agent au repos, commande). */
  delivery: ComposerDelivery | null;
  onDeliveryChange: (delivery: ComposerDelivery) => void;
}

const DELIVERY_OPTIONS: readonly SegmentOption<ComposerDelivery>[] = [
  { value: 'interrupt', label: 'Interrompre', title: 'Arrêter le tour en cours puis envoyer votre message' },
  {
    value: 'steer',
    label: 'Prochaine étape',
    title: 'L’agent lit votre message dès sa prochaine étape, sans attendre la fin du tour',
  },
  { value: 'queue', label: 'Fin du tour', title: 'Votre message attend que l’agent ait terminé son tour' },
];

/**
 * Sous le champ : l'aide à la saisie, remplacée par ce qui se passe quand il se passe
 * quelque chose (envoi, arrêt à confirmer), et le choix de la remise pendant que l'agent
 * travaille.
 */
export function ComposerFooter({ busy, escapeArmed, sending, delivery, onDeliveryChange }: ComposerFooterProps) {
  const dictating = useDictationStore((state) => state.phase !== 'idle');
  const quiet = !escapeArmed && !sending && !dictating;
  return (
    <div className="composer-footer">
      {/* Toujours présente, pour que son contenu soit annoncé quand il apparaît. */}
      <p className="composer-notice" role="status" data-tone={escapeArmed ? 'warn' : undefined}>
        {escapeArmed ? (
          <>
            Appuyez de nouveau sur <Kbd keys="Escape" /> pour arrêter l’agent
          </>
        ) : sending ? (
          <>
            <span className="ui-loader" aria-hidden="true" />
            Envoi…
          </>
        ) : (
          <DictationNotice />
        )}
      </p>
      {quiet ? (
        <ul className="composer-hints" aria-label="Aide à la saisie">
          {busy ? (
            <li>
              <Kbd keys="Escape" /> deux fois pour arrêter
            </li>
          ) : null}
          <li>
            <Kbd keys="Enter" /> envoyer
          </li>
          <li>
            <Kbd keys="Shift+Enter" /> nouvelle ligne
          </li>
          <li>
            <Kbd keys="/" /> commandes
          </li>
          <li>
            <Kbd keys="@" /> fichiers
          </li>
          <li>
            <Kbd keys="!" /> shell
          </li>
        </ul>
      ) : null}
      {delivery !== null ? (
        <div className="composer-delivery">
          <span className="composer-delivery-label label" aria-hidden="true">
            Remise
          </span>
          <Segmented
            label="Remise du message à l’agent"
            options={DELIVERY_OPTIONS}
            value={delivery}
            onChange={onDeliveryChange}
          />
        </div>
      ) : null}
    </div>
  );
}
