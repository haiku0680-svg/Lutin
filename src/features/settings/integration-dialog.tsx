import { ArrowLeft, ExternalLink, SearchX } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { errorMessage } from '@/api/client';
import { api } from '@/api/endpoints';
import type { IntegrationMethod, OAuthAttempt } from '@/api/types';
import { FormFieldView } from '@/features/composer/form-field';
import {
  buildAnswer,
  displayedFields,
  initialInputs,
  validateForm,
  type FieldInput,
  type FormInputs,
} from '@/features/composer/form-logic';
import { Scanner } from '@/features/lutin/scanner';
import {
  envNames,
  interactiveMethods,
  methodForm,
  methodHint,
  methodKey,
  methodLabel,
  pollDelay,
  readAttemptStatus,
  readIntegration,
  readIntegrations,
  searchIntegrations,
  type AttemptState,
  type IntegrationRow,
} from '@/features/settings/integrations';
import { resourcePhase } from '@/features/settings/load-phase';
import { Notice } from '@/features/settings/section-layout';
import { SettingsField } from '@/features/settings/settings-field';
import { plural } from '@/lib/format';
import { useResource } from '@/lib/use-resource';
import { openExternal } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import { Button } from '@/ui/button';
import { CopyButton } from '@/ui/code-block';
import { Dialog } from '@/ui/dialog';
import { SearchInput, TextInput } from '@/ui/field';
import { EmptyState, ErrorState, LoadingState } from '@/ui/states';
// Les champs des méthodes sont ceux des questions de l'agent : ils en reprennent l'habillage.
import '@/features/composer/composer.css';

/** Au-delà, la liste demande d'affiner la recherche : le catalogue compte plus de 300 entrées. */
const PICK_LIMIT = 60;

type Attempt =
  | { kind: 'oauth'; attempt: OAuthAttempt; state: AttemptState }
  | { kind: 'command'; attemptID: string; state: AttemptState };

interface IntegrationDialogProps {
  open: boolean;
  directory: string | null;
  /** Intégration à connecter ; absente, le dialogue commence par le choix du fournisseur. */
  integrationID?: string | null;
  /** Titre du dialogue (« Connecter un fournisseur », « Authentifier le serveur MCP »). */
  title: string;
  onClose: () => void;
  /** Appelé quand une connexion vient d'aboutir. */
  onConnected?: (integration: IntegrationRow) => void;
}

/** Dialogue de connexion d'une intégration. Monté à l'ouverture : chaque ouverture repart de zéro. */
export function IntegrationDialog({ open, ...props }: IntegrationDialogProps) {
  return open ? <IntegrationFlow {...props} /> : null;
}

function IntegrationFlow({ directory, integrationID = null, title, onClose, onConnected }: Omit<IntegrationDialogProps, 'open'>) {
  const [chosen, setChosen] = useState<IntegrationRow | null>(null);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [done, setDone] = useState<IntegrationRow | null>(null);

  const single = useResource(integrationID === null ? null : `integration|${directory ?? ''}|${integrationID}`, (signal) =>
    api.integrations.get(directory, integrationID ?? '', signal).then(readIntegration),
  );
  const all = useResource(integrationID === null ? `integrations|${directory ?? ''}` : null, (signal) =>
    api.integrations.list(directory, signal).then(readIntegrations),
  );

  const integration = chosen ?? (integrationID === null ? null : (single.data ?? null));
  const latest = useRef({ attempt, integration, directory });
  useEffect(() => {
    latest.current = { attempt, integration, directory };
  });

  // Une tentative abandonnée en cours de route (dialogue fermé) est annulée côté serveur,
  // pour qu'il libère le port d'écoute ou arrête la commande lancée.
  useEffect(
    () => () => {
      const { attempt: pending, integration: target, directory: location } = latest.current;
      if (!pending || !target || pending.state.phase !== 'waiting') return;
      const cancel =
        pending.kind === 'oauth'
          ? api.integrations.oauth.cancel(location, target.id, pending.attempt.attemptID)
          : api.integrations.command.cancel(location, target.id, pending.attemptID);
      // Rien à montrer à l'utilisateur, qui a déjà fermé : on garde une trace pour le débogage.
      cancel.catch((error: unknown) => console.warn('[intégrations] annulation impossible :', errorMessage(error)));
    },
    [],
  );

  const finish = (target: IntegrationRow): void => {
    // La tentative a abouti : il n'y aura rien à annuler à la fermeture.
    setAttempt(null);
    setDone(target);
    onConnected?.(target);
  };

  const footerClose = (label: string) => (
    <Button variant={done ? 'primary' : 'ghost'} onClick={onClose} data-autofocus={done ? '' : undefined}>
      {label}
    </Button>
  );

  // Fin : le service est connecté.
  if (done) {
    return (
      <Dialog open onClose={onClose} title={title} width={520} footer={footerClose('Fermer')}>
        <EmptyState compact mood="done" title={`${done.name} est connecté`} description="OpenCode peut maintenant l’utiliser." />
      </Dialog>
    );
  }

  // Tentative en cours : connexion dans le navigateur ou commande lancée.
  if (attempt && integration) {
    return (
      <Dialog open onClose={onClose} title={title} width={520} footer={footerClose('Annuler')}>
        <AttemptView
          directory={directory}
          integration={integration}
          attempt={attempt}
          onChange={setAttempt}
          onDone={() => finish(integration)}
        />
      </Dialog>
    );
  }

  // Intégration connue : choix de la méthode et formulaire.
  if (integration) {
    return (
      <MethodStep
        directory={directory}
        integration={integration}
        title={title}
        onBack={integrationID === null ? () => setChosen(null) : undefined}
        onClose={onClose}
        onAttempt={setAttempt}
        onDone={() => finish(integration)}
      />
    );
  }

  // Chargement de l'intégration demandée, ou choix dans le catalogue.
  const resource = integrationID === null ? all : single;
  const phase = resourcePhase(resource.status);
  return (
    <Dialog open onClose={onClose} title={title} width={520} footer={footerClose('Annuler')}>
      {phase === 'loading' ? (
        <LoadingState compact label="Chargement des services…" />
      ) : phase === 'error' ? (
        <ErrorState compact title="Impossible de charger les services" message={resource.error} onRetry={resource.reload} />
      ) : integrationID !== null ? (
        <EmptyState compact icon={<SearchX />} title="Service introuvable" description={`OpenCode ne connaît pas « ${integrationID} ».`} />
      ) : (
        <Picker rows={all.data ?? []} onPick={setChosen} />
      )}
    </Dialog>
  );
}

/* ── Choix du service ─────────────────────────────────────────────────────────────────── */

function Picker({ rows, onPick }: { rows: readonly IntegrationRow[]; onPick: (row: IntegrationRow) => void }) {
  const [query, setQuery] = useState('');
  const found = useMemo(() => searchIntegrations(rows, query), [rows, query]);
  const shown = found.slice(0, PICK_LIMIT);
  const listID = useId();

  return (
    <div className="settings-picker">
      <SearchInput
        value={query}
        onChange={setQuery}
        label="Chercher un fournisseur"
        placeholder={`Chercher parmi ${rows.length} services…`}
        aria-controls={listID}
        // Le champ apparaît après le chargement, quand le dialogue a déjà placé le focus.
        autoFocus
      />
      <p className="sr-only" role="status">
        {query.trim().length > 0 ? plural(found.length, 'résultat') : ''}
      </p>
      {found.length === 0 ? (
        <EmptyState compact icon={<SearchX />} title="Aucun résultat" description={`Rien ne correspond à « ${query.trim()} ».`} />
      ) : (
        <div id={listID} className="settings-picker-list">
          <ul aria-label="Services">
            {shown.map((row) => (
              <li key={row.id}>
                <button type="button" className="settings-picker-option" onClick={() => onPick(row)}>
                  <span className="truncate">{row.name}</span>
                  {row.connections.length > 0 ? <span className="settings-field-optional">déjà connecté</span> : null}
                  {row.id.toLowerCase() !== row.name.toLowerCase() ? <code className="truncate">{row.id}</code> : null}
                </button>
              </li>
            ))}
          </ul>
          {found.length > shown.length ? (
            <p className="settings-picker-more">
              Et {plural(found.length - shown.length, 'autre')} : précisez la recherche.
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

/* ── Méthode et formulaire ────────────────────────────────────────────────────────────── */

interface MethodStepProps {
  directory: string | null;
  integration: IntegrationRow;
  title: string;
  onBack?: () => void;
  onClose: () => void;
  onAttempt: (attempt: Attempt) => void;
  onDone: () => void;
}

function MethodStep({ directory, integration, title, onBack, onClose, onAttempt, onDone }: MethodStepProps) {
  const baseID = useId();
  const formID = `${baseID}-form`;
  const methods = interactiveMethods(integration);
  const variables = envNames(integration);
  const [selected, setSelected] = useState<string | null>(() => (methods[0] ? methodKey(methods[0]) : null));
  const method = methods.find((candidate) => methodKey(candidate) === selected) ?? null;
  const form = method ? methodForm(method) : null;
  const [inputs, setInputs] = useState<FormInputs>(() => (form ? initialInputs(form) : {}));
  const [key, setKey] = useState('');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  const choose = (next: IntegrationMethod): void => {
    setSelected(methodKey(next));
    setInputs(initialInputs(methodForm(next)));
    setChecked(false);
  };

  const fields = form ? displayedFields(form, inputs) : [];
  const fieldErrors = checked && form ? validateForm(form, inputs) : {};
  const keyError = checked && method?.type === 'key' && key.trim().length === 0 ? 'Collez la clé fournie par le service.' : undefined;
  const controlID = (fieldKey: string): string =>
    `${baseID}-field-${form ? form.fields.findIndex((field) => field.key === fieldKey) : -1}`;
  const change = (fieldKey: string, input: FieldInput): void => setInputs((previous) => ({ ...previous, [fieldKey]: input }));

  const run = (target: IntegrationMethod): Promise<void> => {
    const answer = form && form.fields.length > 0 ? buildAnswer(form, inputs) : null;
    switch (target.type) {
      case 'key':
        return api.integrations.connectKey(directory, integration.id, { key: key.trim(), answer }).then(onDone);
      case 'external':
        return api.integrations.connectExternal(directory, integration.id, { methodID: target.id, answer }).then(onDone);
      case 'oauth':
        return api.integrations.oauth.start(directory, integration.id, { methodID: target.id, answer }).then((attempt) =>
          onAttempt({ kind: 'oauth', attempt, state: { phase: 'waiting', message: null } }),
        );
      case 'command':
        return api.integrations.command.start(directory, integration.id, target.id).then((attempt) =>
          onAttempt({ kind: 'command', attemptID: attempt.attemptID, state: { phase: 'waiting', message: null } }),
        );
      case 'env':
        return Promise.resolve();
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (busy || !method || !form) return;
    const found = validateForm(form, inputs);
    const invalidField = fields.find((field) => found[field.key] !== undefined);
    const missingKey = method.type === 'key' && key.trim().length === 0;
    if (missingKey || invalidField) {
      flushSync(() => setChecked(true));
      document.getElementById(missingKey ? `${baseID}-key` : controlID(invalidField?.key ?? ''))?.focus();
      return;
    }
    setBusy(true);
    run(method)
      .catch((error: unknown) => useAppStore.getState().reportError(`Connexion à ${integration.name} impossible`, error))
      .finally(() => setBusy(false));
  };

  const submitLabel = method?.type === 'oauth' ? 'Continuer' : method?.type === 'command' ? 'Lancer' : 'Connecter';

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={integration.name}
      width={560}
      dismissable={!busy}
      footer={
        <>
          {onBack ? (
            <Button variant="ghost" icon={<ArrowLeft />} onClick={onBack} disabled={busy} className="settings-dialog-back">
              Autre service
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          {method ? (
            <Button type="submit" form={formID} variant="primary" busy={busy}>
              {submitLabel}
            </Button>
          ) : null}
        </>
      }
    >
      <form id={formID} className="settings-form" noValidate onSubmit={submit}>
        {integration.connections.length > 0 ? (
          <Notice>
            Déjà connecté ({integration.connections.map((connection) => connection.label).join(', ')}). Une nouvelle
            connexion s’ajoute aux identifiants existants.
          </Notice>
        ) : null}

        {methods.length > 1 ? (
          <fieldset className="settings-methods">
            <legend className="settings-field-label">Méthode de connexion</legend>
            {methods.map((candidate) => {
              const id = methodKey(candidate);
              return (
                <label key={id} className="settings-method">
                  <input
                    type="radio"
                    name={`${baseID}-method`}
                    checked={selected === id}
                    disabled={busy}
                    onChange={() => choose(candidate)}
                  />
                  <span className="settings-method-text">
                    <span className="settings-method-label">{methodLabel(candidate)}</span>
                    <span className="settings-method-hint">{methodHint(candidate)}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
        ) : method ? (
          <p className="settings-field-help">
            <strong>{methodLabel(method)}</strong> — {methodHint(method)}
          </p>
        ) : null}

        {method?.type === 'key' ? (
          <SettingsField id={`${baseID}-key`} label={method.label ?? 'Clé d’API'} error={keyError}>
            {(control) => (
              <TextInput
                id={control.id}
                type="password"
                className="settings-input-mono"
                value={key}
                invalid={control.invalid}
                aria-describedby={control.describedBy}
                disabled={busy}
                data-autofocus=""
                onChange={(event) => setKey(event.target.value)}
              />
            )}
          </SettingsField>
        ) : null}

        {fields.map((field) => (
          <FormFieldView
            key={`${selected ?? ''}:${field.key}`}
            field={field}
            input={inputs[field.key]}
            error={fieldErrors[field.key]}
            id={controlID(field.key)}
            disabled={busy}
            onChange={change}
          />
        ))}

        {methods.length === 0 && variables.length === 0 ? (
          <Notice tone="warn">Ce service ne propose aucune méthode de connexion que Lutin sache mener.</Notice>
        ) : null}
        {variables.length > 0 ? (
          <Notice>
            {methods.length > 0 ? 'Autre possibilité : définir ' : 'Ce service se connecte par une variable d’environnement : définissez '}
            {variables.map((name, index) => (
              <span key={name}>
                {index > 0 ? ' ou ' : null}
                <code className="mono">{name}</code>
              </span>
            ))}{' '}
            avant de lancer OpenCode.
          </Notice>
        ) : null}
      </form>
    </Dialog>
  );
}

/* ── Tentative en cours ───────────────────────────────────────────────────────────────── */

interface AttemptViewProps {
  directory: string | null;
  integration: IntegrationRow;
  attempt: Attempt;
  onChange: (attempt: Attempt) => void;
  onDone: () => void;
}

function AttemptView({ directory, integration, attempt, onChange, onDone }: AttemptViewProps) {
  const codeID = useId();
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const attemptID = attempt.kind === 'oauth' ? attempt.attempt.attemptID : attempt.attemptID;
  const waiting = attempt.state.phase === 'waiting';
  const latest = useRef({ attempt, onChange, onDone });
  useEffect(() => {
    latest.current = { attempt, onChange, onDone };
  });

  // Le serveur ne prévient pas de l'issue : on l'interroge, de plus en plus calmement.
  useEffect(() => {
    if (!waiting) return undefined;
    const controller = new AbortController();
    const started = Date.now();
    let timer: number | undefined;
    const poll = (): void => {
      const kind = latest.current.attempt.kind;
      const status =
        kind === 'oauth'
          ? api.integrations.oauth.status(directory, integration.id, attemptID, controller.signal)
          : api.integrations.command.status(directory, integration.id, attemptID, controller.signal);
      status
        .then((next) => {
          if (controller.signal.aborted) return;
          const state = readAttemptStatus(next);
          if (state.phase === 'done') {
            latest.current.onDone();
            return;
          }
          latest.current.onChange({ ...latest.current.attempt, state });
          if (state.phase === 'waiting') timer = window.setTimeout(poll, pollDelay(Date.now() - started));
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          latest.current.onChange({ ...latest.current.attempt, state: { phase: 'failed', message: errorMessage(error) } });
        });
    };
    timer = window.setTimeout(poll, pollDelay(0));
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [waiting, directory, integration.id, attemptID]);

  const sendCode = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (attempt.kind !== 'oauth' || code.trim().length === 0 || sending) return;
    setSending(true);
    api.integrations.oauth
      .complete(directory, integration.id, attemptID, code.trim())
      .then(() => {
        // En mode « code », la réponse vaut succès ; en mode automatique, l'issue arrive par l'état.
        if (attempt.attempt.mode === 'code') onDone();
      })
      .catch((error: unknown) => useAppStore.getState().reportError('Code refusé', error))
      .finally(() => setSending(false));
  };

  if (!waiting) {
    return (
      <ErrorState
        compact
        title={attempt.state.phase === 'expired' ? 'Délai dépassé' : 'La connexion a échoué'}
        message={attempt.state.message ?? undefined}
      />
    );
  }

  if (attempt.kind === 'command') {
    return (
      <div className="settings-attempt" aria-live="polite">
        <p className="settings-attempt-status">
          <Scanner size="sm" />
          Commande lancée : suivez ce qu’elle vous demande.
        </p>
        {attempt.state.message ? <p className="settings-attempt-instructions selectable">{attempt.state.message}</p> : null}
      </div>
    );
  }

  const { url, instructions, mode, paste } = attempt.attempt;
  const askCode = mode === 'code' || paste === true;
  return (
    <div className="settings-attempt">
      {instructions.trim().length > 0 ? <p className="settings-attempt-instructions selectable">{instructions}</p> : null}
      <div className="settings-attempt-url">
        <code className="truncate selectable" title={url}>
          {url}
        </code>
        <CopyButton text={url} label="Copier l’adresse" />
      </div>
      <div className="settings-inline">
        <Button variant="primary" icon={<ExternalLink />} data-autofocus="" onClick={() => void openExternal(url)}>
          Ouvrir la page de connexion
        </Button>
      </div>
      {askCode ? (
        <form className="settings-form" noValidate onSubmit={sendCode}>
          <SettingsField
            id={codeID}
            label={mode === 'code' ? 'Code de connexion' : 'Adresse de retour'}
            help={
              mode === 'code'
                ? 'Collez le code affiché par le service une fois connecté.'
                : 'Si la page de retour ne s’ouvre pas, collez ici son adresse complète.'
            }
          >
            {(control) => (
              <div className="settings-inline">
                <TextInput
                  id={control.id}
                  className="settings-input-mono"
                  value={code}
                  aria-describedby={control.describedBy}
                  disabled={sending}
                  onChange={(event) => setCode(event.target.value)}
                />
                <Button type="submit" busy={sending} disabled={code.trim().length === 0}>
                  Valider
                </Button>
              </div>
            )}
          </SettingsField>
        </form>
      ) : null}
      <p className="settings-attempt-status" aria-live="polite">
        <Scanner size="sm" />
        En attente de la connexion…
      </p>
    </div>
  );
}
