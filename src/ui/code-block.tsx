import { Check, Copy } from 'lucide-react';
import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import { cx } from '@/lib/cx';
import { highlightCode } from '@/lib/highlight';
import { useAppStore } from '@/state/app-store';
import { IconButton } from '@/ui/button';
import '@/ui/ui.css';

interface CopyButtonProps {
  /** Texte copié dans le presse-papiers. */
  text: string;
  label?: string;
  size?: 'sm' | 'md';
  className?: string;
}

/** Bouton « copier » : l'icône devient une coche pendant un instant après la copie. */
export function CopyButton({ text, label = 'Copier', size = 'sm', className }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = (): void => {
    navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      (error: unknown) => useAppStore.getState().reportError('Copie impossible', error),
    );
  };

  return (
    <IconButton label={copied ? 'Copié' : label} size={size} className={className} onClick={copy}>
      {copied ? <Check /> : <Copy />}
    </IconButton>
  );
}

interface CodeBlockProps {
  code: string;
  /** Langage highlight.js (`typescript`, `bash`…) ; sans lui le code reste monochrome. */
  language?: string;
  /** Titre de l'en-tête ; par défaut le nom du langage. */
  title?: ReactNode;
  /** Actions supplémentaires dans l'en-tête, avant le bouton de copie. */
  actions?: ReactNode;
  /** Hauteur maximale avant défilement, en pixels. */
  maxHeight?: number;
  /** Retour à la ligne automatique plutôt que défilement horizontal. */
  wrap?: boolean;
  className?: string;
}

/** Bloc de code coloré, avec en-tête (langage, copie). */
export const CodeBlock = memo(function CodeBlock({
  code,
  language,
  title,
  actions,
  maxHeight,
  wrap = false,
  className,
}: CodeBlockProps) {
  // `highlightCode` ne renvoie que du texte échappé et des <span class="hljs-…">.
  const html = useMemo(() => highlightCode(code, language), [code, language]);
  return (
    <figure className={cx('ui-code', className)}>
      <figcaption className="ui-code-header">
        <span className="label truncate grow">{title ?? language ?? 'texte'}</span>
        {actions}
        <CopyButton text={code} label="Copier le code" />
      </figcaption>
      <pre className="ui-code-body scroll selectable" data-wrap={wrap || undefined} style={{ maxHeight }} tabIndex={0}>
        <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </figure>
  );
});
