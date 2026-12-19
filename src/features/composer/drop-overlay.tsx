import { Paperclip } from 'lucide-react';
import { createPortal } from 'react-dom';
import { isDesktop } from '@/platform/backend';

interface DropOverlayProps {
  /** Zone couverte, en coordonnées de la fenêtre ; `null` : rien à montrer. */
  zone: DOMRect | null;
}

/**
 * Zone de dépôt posée sur la conversation pendant qu'on y tire des fichiers. Elle ne capte
 * aucun événement : le dépôt arrive à la zone en dessous (ou à Tauri, sur le bureau).
 */
export function DropOverlay({ zone }: DropOverlayProps) {
  if (zone === null) return null;
  return createPortal(
    <div
      className="composer-drop"
      style={{ left: zone.left, top: zone.top, width: zone.width, height: zone.height }}
      aria-hidden="true"
    >
      <div className="composer-drop-card">
        <Paperclip />
        <span className="composer-drop-title">Déposez pour joindre au message</span>
        {/* Un navigateur ne livre pas le contenu d'un dossier : seul le bureau les accepte. */}
        <span className="composer-drop-hint label">{isDesktop() ? 'Fichiers, images ou dossiers' : 'Fichiers ou images'}</span>
      </div>
    </div>,
    document.body,
  );
}
