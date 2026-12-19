import { Brain, ChevronDown } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  currentVariant,
  hasVariants,
  modelRef,
  variantChoices,
  variantGauge,
  variantLabel,
  variantShortLabel,
} from '@/features/composer/models';
import type { ModelSelection } from '@/features/composer/use-model-selection';
import { Button } from '@/ui/button';
import { Menu, type MenuEntry } from '@/ui/menu';
import { usePopoverFocus } from '@/features/composer/use-popover-focus';

interface VariantPickerProps {
  selection: ModelSelection;
  disabled?: boolean;
}

/**
 * Niveau de réflexion du modèle en vigueur. Ne s'affiche que pour les modèles qui en
 * proposent : pour les autres il n'y a rien à régler.
 */
export function VariantPicker({ selection, disabled = false }: VariantPickerProps) {
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  usePopoverFocus(open, '.composer-menu-variant');
  const { ref, model } = selection;
  if (!model || !hasVariants(model)) return null;

  const current = currentVariant(ref, model);
  const gauge = variantGauge(model, current);
  const items: MenuEntry[] = variantChoices(model).map((choice) => ({
    id: choice.id,
    label: choice.label,
    hint: choice.hint,
    checked: choice.id === current,
    onSelect: () => {
      if (choice.id !== current) selection.apply(modelRef(model, choice.id));
    },
  }));

  return (
    <>
      <Button
        ref={anchorRef}
        variant="ghost"
        size="sm"
        className="composer-picker"
        data-kind="variant"
        icon={<Brain aria-hidden="true" />}
        trailing={
          <>
            {gauge ? (
              // Purement visuel : le niveau est déjà dit par le libellé du bouton.
              <span className="composer-gauge" aria-hidden="true">
                {Array.from({ length: gauge.max }, (_, step) => (
                  <i key={step} data-on={step < gauge.level || undefined} />
                ))}
              </span>
            ) : null}
            <ChevronDown className="composer-picker-chevron" aria-hidden="true" />
          </>
        }
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Niveau de réflexion : ${variantShortLabel(current)}`}
        title={variantLabel(current)}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        {variantShortLabel(current)}
      </Button>
      <Menu
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchorRef}
        items={items}
        label="Choisir le niveau de réflexion"
        placement="top-start"
        className="composer-menu composer-menu-variant"
      />
    </>
  );
}
