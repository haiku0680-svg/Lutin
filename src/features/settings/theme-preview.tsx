import { LutinSprite } from '@/features/lutin/lutin-sprite';
import { Scanner } from '@/features/lutin/scanner';
import { highlightCode } from '@/lib/highlight';
import type { ThemeID } from '@/state/theme';

// Une ligne qui montre quatre encres de la coloration : mot-clé, fonction, chaîne, nombre.
const CODE_HTML = highlightCode("const pose = draw('lutin', 8);", 'javascript');

interface ThemePreviewProps {
  themeID: ThemeID;
  /** Vrai : le lutin, le scanner et le curseur s'animent (thème courant ou carte survolée). */
  live: boolean;
}

/**
 * Lutin en miniature, dessiné avec les vrais jetons du thème : `data-theme` redéfinit
 * localement toutes les variables de couleur, comme il le fait pour l'app entière. Rien
 * n'est donc recopié ici, et l'aperçu ne peut pas mentir sur le thème.
 */
export function ThemePreview({ themeID, live }: ThemePreviewProps) {
  return (
    <span className="settings-preview" data-theme={themeID} data-live={live || undefined} aria-hidden="true">
      <span className="settings-preview-bar">
        <LutinSprite scale={1} animated={false} />
        <span className="settings-preview-brand pixel">Lutin</span>
        <span className="settings-preview-dots">
          <i />
          <i />
          <i />
        </span>
      </span>
      <span className="settings-preview-body">
        <span className="settings-preview-rail">
          <i data-on="" />
          <i />
          <i />
        </span>
        <span className="settings-preview-chat">
          <span className="settings-preview-user">Dessine-moi un lutin</span>
          <span className="settings-preview-agent">
            <LutinSprite mood="writing" scale={2} animated={live} />
            <Scanner mode={live ? 'scan' : 'still'} size="sm" />
          </span>
          <span className="settings-preview-rule" />
          <code className="settings-preview-code" dangerouslySetInnerHTML={{ __html: CODE_HTML }} />
          <span className="settings-preview-composer">
            <span className="settings-preview-input">
              <span className="settings-preview-caret" />
            </span>
            <span className="settings-preview-send">Envoyer</span>
          </span>
        </span>
      </span>
    </span>
  );
}
