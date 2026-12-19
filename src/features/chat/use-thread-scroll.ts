import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { isNearTop, nextStuck, shouldOfferJump, type ScrollMetrics } from '@/features/chat/scroll-math';

interface ThreadScrollOptions {
  /** Le fil est affiché : avant cela, il n'y a rien à faire défiler. */
  ready: boolean;
  /**
   * Change à chaque nouveauté en fin de fil (dernier message, file d'attente). Une simple
   * référence suffit : le magasin en fournit une nouvelle à chaque modification.
   */
  tail: unknown;
  /** Premier élément du fil : il change quand des messages plus anciens arrivent en tête. */
  head: string | null;
  /** Dernier message envoyé depuis cet écran et encore en route (voir `latestSentKey`). */
  sent: string | null;
  /** Des messages plus anciens peuvent être chargés maintenant. */
  canLoadOlder: boolean;
  loadOlder: () => void;
}

export interface ThreadScroll {
  scrollerRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  /** Proposer le bouton « Aller en bas ». */
  showJump: boolean;
  /** Du nouveau est arrivé plus bas pendant que l'utilisateur lisait plus haut. */
  hasNews: boolean;
  jumpToBottom: () => void;
}

function metricsOf(element: HTMLElement): ScrollMetrics {
  return { scrollTop: element.scrollTop, scrollHeight: element.scrollHeight, clientHeight: element.clientHeight };
}

/**
 * Défilement du fil : à l'ouverture on arrive en bas ; tant que l'utilisateur suit la fin,
 * le fil y reste collé pendant que l'agent écrit ; dès qu'il remonte, plus rien ne bouge
 * sous ses yeux et un bouton propose de redescendre. En approchant du haut, l'historique
 * plus ancien se charge.
 *
 * Les insertions en tête (historique, blocs hors écran dont la taille réelle remplace
 * l'estimation de `content-visibility`) sont compensées par l'ancrage de défilement natif
 * du navigateur ; un filet de sécurité prend le relais là où il n'a pas agi.
 */
export function useThreadScroll({ ready, tail, head, sent, canLoadOlder, loadOlder }: ThreadScrollOptions): ThreadScroll {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const lastTop = useRef(0);
  const lastHeight = useRef(0);
  const news = useRef(false);
  const [hasNews, setHasNews] = useState(false);
  const [showJump, setShowJump] = useState(false);

  const remember = useCallback((element: HTMLElement): void => {
    lastTop.current = element.scrollTop;
    lastHeight.current = element.scrollHeight;
  }, []);

  const pin = useCallback((): void => {
    const element = scrollerRef.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
    remember(element);
  }, [remember]);

  const flagNews = useCallback((value: boolean): void => {
    news.current = value;
    setHasNews(value);
  }, []);

  const refreshJump = useCallback((): void => {
    const element = scrollerRef.current;
    if (element) setShowJump(shouldOfferJump(stuck.current, news.current, metricsOf(element)));
  }, []);

  /**
   * Relit la position réelle avant toute décision : l'événement `scroll` d'un défilement de
   * l'utilisateur peut n'arriver qu'à l'image suivante, après une nouveauté du direct qu'il
   * ne faut alors pas prendre pour « l'utilisateur suit toujours la fin ».
   */
  const sync = useCallback((element: HTMLElement): ScrollMetrics => {
    const metrics = metricsOf(element);
    stuck.current = nextStuck(stuck.current, lastTop.current, metrics);
    remember(element);
    return metrics;
  }, [remember]);

  const onScroll = (): void => {
    const element = scrollerRef.current;
    if (!element) return;
    const metrics = sync(element);
    if (stuck.current && news.current) flagNews(false);
    refreshJump();
    if (canLoadOlder && isNearTop(metrics)) loadOlder();
  };

  const jumpToBottom = (): void => {
    stuck.current = true;
    flagNews(false);
    pin();
    setShowJump(false);
    // Le bouton disparaît sous le doigt : le focus va au fil plutôt que de se perdre.
    scrollerRef.current?.focus({ preventScroll: true });
  };

  // À l'ouverture, on arrive en bas (avant le premier affichage, pour éviter un saut visible).
  useLayoutEffect(() => {
    if (ready) pin();
  }, [ready, pin]);

  // L'utilisateur vient d'envoyer un message : il veut le voir partir et lire la réponse,
  // même s'il relisait plus haut. Placé avant le suivi de la fin, qui se contente alors de
  // rester en bas au lieu d'allumer « Nouveautés plus bas » pour son propre message.
  const previousSent = useRef(sent);
  useLayoutEffect(() => {
    if (sent === previousSent.current) return;
    previousSent.current = sent;
    if (!ready || sent === null) return;
    stuck.current = true;
    flagNews(false);
    pin();
    setShowJump(false);
  }, [ready, sent, flagNews, pin]);

  // Nouveauté en fin de fil : on suit si l'utilisateur suivait, sinon on le lui signale.
  const firstTail = useRef(tail);
  useLayoutEffect(() => {
    const element = scrollerRef.current;
    if (!ready || !element || tail === firstTail.current) return;
    sync(element);
    if (stuck.current) pin();
    else if (!news.current) {
      flagNews(true);
      refreshJump();
    }
  }, [ready, tail, sync, pin, flagNews, refreshJump]);

  // Messages plus anciens insérés en tête : la lecture ne doit pas sauter.
  const previousHead = useRef(head);
  useLayoutEffect(() => {
    if (head === previousHead.current) return;
    previousHead.current = head;
    const element = scrollerRef.current;
    if (!element || !ready) return;
    if (stuck.current) {
      pin();
      return;
    }
    const grown = element.scrollHeight - lastHeight.current;
    // Si l'ancrage natif a déjà compensé, la position a bougé d'elle-même : ne pas doubler.
    if (grown > 0 && Math.abs(element.scrollTop - lastTop.current) < 1) element.scrollTop += grown;
    remember(element);
  }, [head, ready, pin, remember]);

  // Le contenu change de taille (texte qui s'écrit, carte dépliée, image), ou la zone visible
  // elle-même (fenêtre redimensionnée, compositeur qui grandit en dessous) : on reste en bas
  // si on y était, et le bouton se met à jour sinon. Sans observer la zone, rétrécir la
  // fenêtre cachait la fin du fil sans proposer d'y revenir.
  useEffect(() => {
    const content = contentRef.current;
    const element = scrollerRef.current;
    if (!ready || !content || !element) return undefined;
    const observer = new ResizeObserver(() => {
      sync(element);
      if (stuck.current) pin();
      refreshJump();
    });
    observer.observe(content);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ready, sync, pin, refreshJump]);

  // Fil trop court pour défiler, ou lecture déjà en haut : l'historique se charge sans
  // attendre un défilement qui ne viendra pas.
  useEffect(() => {
    const element = scrollerRef.current;
    if (ready && element && canLoadOlder && isNearTop(metricsOf(element))) loadOlder();
  });

  return { scrollerRef, contentRef, onScroll, showJump, hasNews, jumpToBottom };
}
