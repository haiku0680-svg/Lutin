import { memo, useEffect, useState, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { openBrowser } from '@/features/browser/browser-store';
import { cx } from '@/lib/cx';
import { isDesktop, openExternal, readImagePreview } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import { useSessionStore } from '@/state/session-store';
import { canPreviewPath } from '@/features/composer/file-attachments';
import { imageMime } from '@/features/files/file-kind';
import { resolveFocusPath } from '@/features/files/file-paths';
import { joinPath } from '@/lib/path';
import { CodeBlock } from '@/ui/code-block';
import '@/ui/ui.css';

/** Nœud de l'arbre HTML (hast) que react-markdown passe aux composants. */
type HastNode = NonNullable<ExtraProps['node']>;
type HastChild = HastNode['children'][number];

function hastText(node: HastNode | HastChild): string {
  if (node.type === 'text') return node.value;
  if ('children' in node) return node.children.map((child) => hastText(child)).join('');
  return '';
}

const EXTERNAL_LINK = /^(https?:|mailto:)/i;
const INLINE_IMAGE_DATA_URL = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i;
const MAX_INLINE_IMAGE_URL = 8 * 1024 * 1024;

function safeInlineImage(src: string): boolean {
  return src.length <= MAX_INLINE_IMAGE_URL && INLINE_IMAGE_DATA_URL.test(src);
}

/** Lien : le web s'ouvre dans le navigateur, un chemin de fichier dans l'onglet Fichiers. */
function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  if (!href) return <span>{children}</span>;
  const external = EXTERNAL_LINK.test(href);
  return (
    <a
      href={href}
      title={href}
      onClick={(event) => {
        event.preventDefault();
        if (external) {
          Promise.resolve().then(() =>
            isDesktop() && /^https?:/i.test(href) && !event.ctrlKey && !event.metaKey
              ? openBrowser(href)
              : openExternal(href),
          ).catch((error: unknown) => useAppStore.getState().reportError('Lien impossible à ouvrir', error));
        } else if (!href.startsWith('#')) {
          useAppStore.getState().openFile(decodeURIComponent(href));
        }
      }}
    >
      {children}
    </a>
  );
}

export function MarkdownImage({ src, alt }: { src?: string; alt?: string }) {
  const activeID = useSessionStore((state) => state.activeID);
  const sessionDirectory = useSessionStore((state) => activeID ? state.sessions[activeID]?.location.directory : undefined);
  const workspaceDirectory = useAppStore((state) => state.directory);
  const directory = sessionDirectory ?? workspaceDirectory;
  const [preview, setPreview] = useState<string | null>(() => src && safeInlineImage(src) ? src : null);
  useEffect(() => {
    let cancelled = false;
    let objectURL: string | null = null;
    if (src && safeInlineImage(src)) {
      setPreview(src);
      return () => undefined;
    }
    setPreview(null);
    if (!src || !directory || !isDesktop()) return () => undefined;
    const target = resolveFocusPath(directory, src);
    if (!target.ok || !canPreviewPath(target.path)) return () => undefined;
    void readImagePreview(joinPath(directory, target.path)).then((bytes) => {
      if (cancelled) return;
      objectURL = URL.createObjectURL(new Blob([bytes], { type: imageMime(target.path) }));
      setPreview(objectURL);
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [src, directory]);
  if (preview) return <img className="md-image" src={preview} alt={alt ?? ''} loading="lazy" />;
  if (!src || src.startsWith('data:')) return <span>{alt || 'image indisponible'}</span>;
  return <MarkdownLink href={src}>{alt || 'image'}</MarkdownLink>;
}

const components: Components = {
  a: ({ href, children }) => <MarkdownLink href={href}>{children}</MarkdownLink>,
  // Une image distante révélerait l'adresse IP de l'utilisateur à son hébergeur à la simple
  // lecture d'un message : on n'affiche que son texte alternatif, sous forme de lien.
  img: ({ src, alt }) => <MarkdownImage src={typeof src === 'string' ? src : undefined} alt={alt} />,
  pre: ({ node, children }) => {
    const code = node?.children.find((child) => child.type === 'element' && child.tagName === 'code');
    if (!code || code.type !== 'element') return <pre>{children}</pre>;
    const classes = code.properties.className;
    const language = (Array.isArray(classes) ? classes : [])
      .map(String)
      .find((name) => name.startsWith('language-'))
      ?.slice('language-'.length);
    return <CodeBlock code={hastText(code).replace(/\n$/, '')} language={language} />;
  },
  table: ({ children }) => (
    <div className="md-table scroll">
      <table>{children}</table>
    </div>
  ),
};

const remarkPlugins = [remarkGfm];

interface MarkdownProps {
  text: string;
  /** Le texte est en cours d'écriture : un curseur clignote à la fin. */
  streaming?: boolean;
  className?: string;
}

/**
 * Rendu Markdown (GFM) des messages : titres, listes, tableaux, blocs de code colorés
 * avec bouton de copie. Le HTML brut du texte n'est jamais interprété.
 */
export const Markdown = memo(function Markdown({ text, streaming = false, className }: MarkdownProps) {
  return (
    <div className={cx('md selectable', className)} data-streaming={streaming || undefined}>
      <ReactMarkdown remarkPlugins={remarkPlugins} components={components} urlTransform={(url, key) =>
        key === 'src' && safeInlineImage(url) ? url : defaultUrlTransform(url)
      }>
        {text}
      </ReactMarkdown>
    </div>
  );
});
