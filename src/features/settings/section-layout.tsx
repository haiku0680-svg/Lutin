import { FolderOpen, Info, TriangleAlert } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { cx } from '@/lib/cx';
import { basename, normalizePath, shortenPath } from '@/lib/path';
import { useAppStore } from '@/state/app-store';

interface SectionPageProps {
  title: string;
  /** Une ou deux phrases : à quoi sert la section. */
  lead: ReactNode;
  /** Précision sous le chapeau (le projet concerné, par exemple). */
  scope?: ReactNode;
  children: ReactNode;
}

/** Gabarit d'une section : un titre, un chapeau, puis des groupes dans la colonne de lecture. */
export function SectionPage({ title, lead, scope, children }: SectionPageProps) {
  return (
    <div className="settings-page">
      <header className="settings-page-head">
        <h2 className="settings-page-title">{title}</h2>
        <p className="settings-page-lead">{lead}</p>
        {scope}
      </header>
      {children}
    </div>
  );
}

interface SettingsGroupProps {
  title: string;
  /** Information courte après le titre : un compteur, un résumé. */
  meta?: ReactNode;
  /** Commandes alignées à droite du titre. */
  actions?: ReactNode;
  /** Phrase d'explication sous le titre. */
  hint?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** Groupe titré d'une section. Le titre est une étiquette, comme les en-têtes de panneau. */
export function SettingsGroup({ title, meta, actions, hint, className, children }: SettingsGroupProps) {
  const headingID = useId();
  return (
    <section className={cx('settings-group', className)} aria-labelledby={headingID}>
      <div className="settings-group-head">
        <h3 id={headingID} className="label">
          {title}
        </h3>
        {meta ? <span className="settings-group-meta truncate">{meta}</span> : null}
        {actions ? <div className="settings-group-actions">{actions}</div> : null}
      </div>
      {hint ? <p className="settings-group-hint">{hint}</p> : null}
      {children}
    </section>
  );
}

/**
 * Rappelle pour quel projet valent les données affichées : la configuration d'OpenCode
 * (fournisseurs, agents, serveurs MCP…) peut changer d'un dossier à l'autre.
 */
export function ProjectScope() {
  const directory = useAppStore((state) => state.directory);
  return (
    <p className="settings-scope">
      <FolderOpen aria-hidden="true" />
      {directory ? (
        <>
          <span>
            Projet <strong>{basename(directory)}</strong>
          </span>
          <span className="settings-scope-path truncate" title={normalizePath(directory)}>
            {shortenPath(directory, 52)}
          </span>
        </>
      ) : (
        <span>Aucun projet ouvert : réglages généraux d’OpenCode</span>
      )}
    </p>
  );
}

interface NoticeProps {
  tone?: 'info' | 'warn' | 'err';
  /** Bouton proposé à droite du message (« Réessayer », en général). */
  action?: ReactNode;
  children: ReactNode;
}

/** Remarque en ligne : une précision ou un incident qui ne remplace pas le contenu. */
export function Notice({ tone = 'info', action, children }: NoticeProps) {
  return (
    <div className="settings-notice" data-tone={tone} role={tone === 'err' ? 'alert' : undefined}>
      {tone === 'info' ? <Info aria-hidden="true" /> : <TriangleAlert aria-hidden="true" />}
      <p className="settings-notice-text">{children}</p>
      {action ? <div className="settings-notice-action">{action}</div> : null}
    </div>
  );
}
