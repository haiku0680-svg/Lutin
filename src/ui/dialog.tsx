import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '@/lib/cx';
import { Button, IconButton } from '@/ui/button';
import { focusFirst, lockBackground, pushLayer } from '@/ui/layers';
import '@/ui/ui.css';

interface ModalProps {
  open: boolean;
  /** Appelé sur Échap ou sur un clic sur le voile. */
  onClose: () => void;
  /** Nom accessible (ou `labelledBy` pour pointer un titre déjà affiché). */
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  /** `top` : ancré en haut de la fenêtre (palette de commandes). */
  align?: 'center' | 'top';
  /** Largeur maximale du panneau, en pixels. */
  width?: number;
  /** Faux : ni Échap ni le clic sur le voile ne ferment (action en cours). */
  dismissable?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * Surface modale nue : voile, panneau centré, arrière-plan mis en sommeil, focus placé
 * dedans à l'ouverture et rendu à la fermeture. `Dialog` en est la version habillée.
 */
export function Modal({ open, ...props }: ModalProps) {
  return open ? <ModalPanel {...props} /> : null;
}

function ModalPanel({
  onClose,
  label,
  labelledBy,
  describedBy,
  align = 'center',
  width = 440,
  dismissable = true,
  className,
  children,
}: Omit<ModalProps, 'open'>) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [depth, setDepth] = useState(0);
  const latest = useRef({ onClose, dismissable });
  useEffect(() => {
    latest.current = { onClose, dismissable };
  });

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unlock = lockBackground();
    const layer = pushLayer({
      onEscape: () => {
        if (latest.current.dismissable) latest.current.onClose();
      },
    });
    setDepth(layer.depth);
    focusFirst(panelRef.current);
    return () => {
      layer.pop();
      // L'arrière-plan doit être réveillé avant de pouvoir reprendre le focus.
      unlock();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div
      className="ui-modal-scrim"
      data-align={align}
      data-layer={depth}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && dismissable) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={cx('ui-modal', className)}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        style={{ maxWidth: width }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  /** Boutons d'action, alignés à droite. */
  footer?: ReactNode;
  width?: number;
  dismissable?: boolean;
  children?: ReactNode;
}

/** Dialogue modal avec titre, contenu et pied de boutons. */
export function Dialog({ open, onClose, title, description, footer, width, dismissable = true, children }: DialogProps) {
  const titleID = useId();
  const descriptionID = useId();
  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy={titleID}
      describedBy={description ? descriptionID : undefined}
      width={width}
      dismissable={dismissable}
      className="ui-dialog notch"
    >
      <header className="ui-dialog-header">
        <div className="col grow">
          <h2 id={titleID} className="ui-dialog-title">
            {title}
          </h2>
          {description ? (
            <p id={descriptionID} className="ui-dialog-description selectable">
              {description}
            </p>
          ) : null}
        </div>
        {dismissable ? (
          <IconButton label="Fermer" size="sm" onClick={onClose}>
            <X />
          </IconButton>
        ) : null}
      </header>
      {children ? <div className="ui-dialog-body scroll-y">{children}</div> : null}
      {footer ? <footer className="ui-dialog-footer">{footer}</footer> : null}
    </Modal>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  /** Ce qui va se passer, et si c'est réversible. */
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Action destructrice : bouton de confirmation en rouge, focus initial sur « Annuler ». */
  danger?: boolean;
  /** Confirmation en cours : les boutons sont figés. */
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Demande de confirmation avant une action importante ou irréversible. */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirmer',
  cancelLabel = 'Annuler',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      description={message}
      dismissable={!busy}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={busy} data-autofocus={danger ? '' : undefined}>
            {cancelLabel}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            onClick={onConfirm}
            busy={busy}
            data-autofocus={danger ? undefined : ''}
          >
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}
