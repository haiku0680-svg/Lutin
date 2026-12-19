import { useEffect, useState } from 'react';

/**
 * Heure courante (ms), rafraîchie à intervalle régulier. Pour les chronomètres et les
 * dates relatives ; passer `enabled: false` quand rien ne tourne évite des rendus inutiles.
 */
export function useNow(intervalMs = 1000, enabled = true): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!enabled) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, enabled]);

  return now;
}
