import { CircleCheck, CircleX, Info, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore, type Toast, type ToastTone } from '@/state/app-store';
import { IconButton } from '@/ui/button';
import '@/ui/ui.css';

/** Durée d'affichage : une erreur reste plus longtemps qu'une simple confirmation. */
const LIFETIME_MS: Record<ToastTone, number> = { info: 5000, ok: 4000, warn: 8000, err: 11000 };

const ICONS = { info: Info, ok: CircleCheck, warn: TriangleAlert, err: CircleX } as const;

function ToastCard({ toast }: { toast: Toast }) {
  const dismiss = useAppStore((state) => state.dismissToast);
  const [paused, setPaused] = useState(false);
  const remaining = useRef(LIFETIME_MS[toast.tone]);

  useEffect(() => {
    if (paused) return undefined;
    const started = Date.now();
    const timer = setTimeout(() => dismiss(toast.id), remaining.current);
    return () => {
      clearTimeout(timer);
      // Survol ou focus : le compte à rebours reprendra là où il s'est arrêté.
      remaining.current = Math.max(1200, remaining.current - (Date.now() - started));
    };
  }, [paused, dismiss, toast.id]);

  const Icon = ICONS[toast.tone];
  const urgent = toast.tone === 'err' || toast.tone === 'warn';
  return (
    <div
      className="ui-toast"
      data-tone={toast.tone}
      role={urgent ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <Icon className="ui-toast-icon" aria-hidden="true" />
      <div className="col grow selectable">
        <p className="ui-toast-title">{toast.title}</p>
        {toast.detail ? <p className="ui-toast-detail">{toast.detail}</p> : null}
      </div>
      <IconButton label="Fermer la notification" size="sm" onClick={() => dismiss(toast.id)}>
        <X />
      </IconButton>
    </div>
  );
}

/** Pile de notifications, en bas à droite. À monter une seule fois, à la racine de l'app. */
export function Toaster() {
  const toasts = useAppStore((state) => state.toasts);
  return createPortal(
    <div className="ui-toaster" aria-label="Notifications">
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} />
      ))}
    </div>,
    document.body,
  );
}
