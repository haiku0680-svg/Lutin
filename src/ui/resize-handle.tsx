import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import '@/ui/ui.css';

interface ResizeHandleProps {
  /** Largeur courante du panneau redimensionné, en pixels. */
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  /** Le panneau redimensionné est-il avant (à gauche de) ou après (à droite de) la poignée ? */
  panel: 'before' | 'after';
  /** Nom accessible : « Largeur de la liste des conversations ». */
  label: string;
  /** Largeur rétablie par un double-clic. */
  defaultValue?: number;
}

const KEYBOARD_STEP = 16;

/** Poignée verticale entre deux panneaux : glisser, flèches du clavier, double-clic pour réinitialiser. */
export function ResizeHandle({ value, min, max, onChange, panel, label, defaultValue }: ResizeHandleProps) {
  const drag = useRef<{ startX: number; startValue: number } | null>(null);
  const direction = panel === 'before' ? 1 : -1;
  const clamp = (next: number): number => Math.min(max, Math.max(min, Math.round(next)));

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    // La capture garde le glissement vivant même au-dessus d'un terminal ou hors fenêtre.
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startValue: value };
    document.body.dataset.resizing = 'true';
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!drag.current) return;
    onChange(clamp(drag.current.startValue + (event.clientX - drag.current.startX) * direction));
  };

  const endDrag = (): void => {
    drag.current = null;
    delete document.body.dataset.resizing;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    let next: number | null = null;
    if (event.key === 'ArrowLeft') next = value - KEYBOARD_STEP * direction;
    else if (event.key === 'ArrowRight') next = value + KEYBOARD_STEP * direction;
    else if (event.key === 'Home') next = min;
    else if (event.key === 'End') next = max;
    if (next === null) return;
    event.preventDefault();
    onChange(clamp(next));
  };

  return (
    <div
      className="ui-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onDoubleClick={defaultValue === undefined ? undefined : () => onChange(clamp(defaultValue))}
      onKeyDown={onKeyDown}
    />
  );
}
