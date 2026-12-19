import { describe, expect, it } from 'vitest';
import { withBlenderPreviewInstruction } from '@/features/composer/blender-preview-prompt';

describe('Blender visual preview instruction', () => {
  it('asks for an inline headless render instead of launching Blender', () => {
    const text = withBlenderPreviewInstruction('Montre-moi un aperçu image de ce que tu as fait dans Blender.');
    expect(text).toContain('Montre-moi un aperçu image');
    expect(text).toContain('Ne lance pas l’interface graphique Blender');
    expect(text).toContain('![Aperçu](renders/preview.png)');
  });

  it('does not alter unrelated Blender or image requests', () => {
    expect(withBlenderPreviewInstruction('Explique ce fichier Blender.')).toBe('Explique ce fichier Blender.');
    expect(withBlenderPreviewInstruction('Fais un aperçu de cette page.')).toBe('Fais un aperçu de cette page.');
    expect(withBlenderPreviewInstruction('Rends une image de scene.blend')).toContain('[Consigne Lutin pour cet apercu Blender]');
  });
});
