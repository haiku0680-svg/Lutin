import { History, ArrowUpRight } from 'lucide-react';
import { openSession } from '@/features/sessions/session-commands';
import { useSessionStore } from '@/state/session-store';
import { formatRelativeDay } from '@/lib/format';
import { Bug, FlaskConical, FolderOpen, GitCompareArrows, ScanSearch, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { LutinSprite } from '@/features/lutin/lutin-sprite';
import { basename } from '@/lib/path';
import { APP_ACTIONS, openProjectFolder, runAction, isActionAvailable } from '@/state/actions';
import { useAppStore } from '@/state/app-store';
import { Button } from '@/ui/button';

interface Starter {
  icon: LucideIcon;
  title: string;
  description: string;
  /** Texte déposé dans le compositeur ; l'utilisateur le complète avant d'envoyer. */
  prompt: string;
}

const STARTERS: readonly Starter[] = [
  {
    icon: ScanSearch,
    title: 'Explorer le projet',
    description: 'Structure, technologies, points d’entrée.',
    prompt: 'Fais-moi un tour d’horizon de ce projet : sa structure, ses technologies et ses points d’entrée.',
  },
  {
    icon: Bug,
    title: 'Chasser un bug',
    description: 'Décrivez le symptôme, il remonte la piste.',
    prompt: 'Aide-moi à trouver et corriger ce bug : ',
  },
  {
    icon: FlaskConical,
    title: 'Écrire des tests',
    description: 'Couvrir un module ou un cas limite.',
    prompt: 'Écris des tests pour ',
  },
  {
    icon: GitCompareArrows,
    title: 'Relire mes changements',
    description: 'Une revue des modifications en cours.',
    prompt: 'Passe en revue mes modifications non validées et signale les problèmes éventuels.',
  },
];

const HINT_ACTIONS = ['workbench.files', 'workbench.browser', 'workbench.terminal', 'workbench.analysis'] as const;

/** Écran d'accueil d'une nouvelle conversation : le lutin, une invitation, des idées pour démarrer. */
export function Welcome() {
  const directory = useAppStore((state) => state.directory);
  const recent = useSessionStore((state) => state.order
    .map((id) => state.sessions[id])
    .find((session) => session && !session.parentID && !session.time.archived
      && session.location.directory === directory && session.title));
  const insertInComposer = useAppStore((state) => state.insertInComposer);
  const reportError = useAppStore((state) => state.reportError);
  const [greeting, setGreeting] = useState(false);

  useEffect(() => {
    if (!greeting) return undefined;
    const timer = setTimeout(() => setGreeting(false), 2000);
    return () => clearTimeout(timer);
  }, [greeting]);

  const hints = HINT_ACTIONS.map((id) => APP_ACTIONS.find((action) => action.id === id)).filter(
    (action) => action !== undefined,
  );

  return (
    <div className="welcome grid-dots scroll-y">
      <div className="welcome-inner">
        <button
          type="button"
          className="welcome-lutin"
          aria-label="Saluer le lutin"
          onClick={() => setGreeting(true)}
        >
          <LutinSprite mood={greeting ? 'done' : 'idle'} scale={5} />
        </button>
        <h1 className="welcome-title">
          {directory ? (
            <>
              Sur quoi travaille-t-on ?
            </>
          ) : (
            'Par quel projet commence-t-on ?'
          )}
        </h1>

        {directory ? (
          <>
            <button type="button" className="project-shortcut" title={directory} onClick={() => void openProjectFolder().catch((error: unknown) => reportError("Ouverture impossible", error))}>
              <FolderOpen size={15} /><span className="truncate">{basename(directory)}</span><ArrowUpRight size={14} />
            </button>
            <ul className="welcome-starters">
              {STARTERS.map((starter) => (
                <li key={starter.title}>
                  <button type="button" className="welcome-card" onClick={() => insertInComposer(starter.prompt)}>
                    <starter.icon aria-hidden="true" />
                    <span className="welcome-card-title">{starter.title}</span>
                    <span className="welcome-card-description">{starter.description}</span>
                  </button>
                </li>
              ))}
            </ul>
            {recent && <button className="resume-chat" type="button" onClick={() => openSession(recent.id)}>
              <History size={16} /><span>Reprendre</span><strong className="truncate">{recent.title}</strong>
              <small>{formatRelativeDay(recent.time.updated)}</small><ArrowUpRight size={15} />
            </button>}
          </>
        ) : (
          <>
            <p className="welcome-subtitle">
              Lutin travaille dans un dossier de votre machine : choisissez celui de votre projet.
            </p>
            <Button
              variant="primary"
              size="lg"
              icon={<FolderOpen />}
              onClick={() => {
                openProjectFolder().catch((error: unknown) => reportError('Impossible d’ouvrir le dossier', error));
              }}
            >
              Ouvrir un dossier
            </Button>
          </>
        )}

        <ul className="welcome-hints">
          {hints.filter(isActionAvailable).map((action) => (
            <li key={action.id}>
              <button type="button" title={action.title} onClick={() => runAction(action)}>
                <action.icon size={15} />
                {action.title.replace(/^Atelier : |^Ouvrir le /, '').split(' : ')[0]}
              </button>

            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
