import { useEffect, useState } from 'react';
import { formatElapsed } from '@/features/composer/create-dictation-store';
import { DICTATION_SHORTCUT, useDictationStore } from '@/features/composer/dictation-store';
import { Kbd } from '@/ui/badge';

/** Rafraîchissement de la durée affichée : deux fois par seconde suffit à ne pas sauter de seconde. */
const TICK_MS = 500;

/**
 * Ce que fait la dictée, sous le champ : l'écoute et sa durée, puis la transcription. `null`
 * au repos. La durée est cachée aux lecteurs d'écran, qui l'annonceraient à chaque seconde.
 */
export function DictationNotice() {
  const phase = useDictationStore((state) => state.phase);
  const startedAt = useDictationStore((state) => state.startedAt);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (phase !== 'recording') return undefined;
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [phase]);

  switch (phase) {
    case 'idle':
      return null;
    case 'recording':
      return (
        <>
          <span className="composer-dictation-dot" aria-hidden="true" />
          Écoute
          <span className="num" aria-hidden="true">
            {formatElapsed(startedAt === null ? 0 : now - startedAt)}
          </span>
          — <Kbd keys={DICTATION_SHORTCUT} /> ou le micro pour terminer, <Kbd keys="Escape" /> pour annuler
        </>
      );
    case 'starting':
    case 'transcribing':
      return (
        <>
          <span className="ui-loader" aria-hidden="true" />
          {phase === 'starting' ? 'Ouverture du micro…' : 'Transcription…'}
        </>
      );
  }
}
