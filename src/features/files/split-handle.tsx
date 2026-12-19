import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';

interface SplitHandleProps {
  /** Hauteur courante de la zone du dessus, en pixels. */
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  /** Double-clic : revenir au partage par défaut. */
  onReset: () => void;
  /** Nom accessible : « Hauteur de l’arbre des fichiers ». */
  label: string;
}

const KEYBOARD_STEP = 16;

/**
 * Poignée horizontale entre deux zones empilées : glisser, flèches haut et bas, Début/Fin,
 * double-clic pour réinitialiser. Même comportement que la poignée verticale du kit, qui ne
 * sait séparer que des colonnes.
 */
export function SplitHandle({ value, min, max, onChange, onReset, label }: SplitHandleProps) {
  const drag = useRef<{ startY: number; startValue: number } | null>(null);
  const clamp = (next: number): number => Math.min(max, Math.max(min, Math.round(next)));

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    // La capture garde le glissement vivant même au-dessus d'un autre panneau ou hors fenêtre.
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startY: event.clientY, startValue: value };
    document.body.dataset.filesResizing = 'true';
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!drag.current) return;
    onChange(clamp(drag.current.startValue + event.clientY - drag.current.startY));
  };

  const endDrag = (): void => {
    drag.current = null;
    delete document.body.dataset.filesResizing;
  };

  // La poignée peut disparaître en plein glissement (dernier onglet fermé au clavier) :
  // le curseur de redimensionnement ne doit pas rester collé à toute l'application.
  useEffect(
    () => () => {
      delete document.body.dataset.filesResizing;
    },
    [],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    let next: number | null = null;
    if (event.key === 'ArrowUp') next = value - KEYBOARD_STEP;
    else if (event.key === 'ArrowDown') next = value + KEYBOARD_STEP;
    else if (event.key === 'Home') next = min;
    else if (event.key === 'End') next = max;
    if (next === null) return;
    event.preventDefault();
    onChange(clamp(next));
  };

  return (
    <div
      className="files-split"
      role="separator"
      aria-orientation="horizontal"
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
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  );
}
