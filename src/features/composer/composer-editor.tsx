import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
  type SyntheticEvent,
  type TextareaHTMLAttributes,
} from 'react';
import type { InboxUserItem, SessionID, SessionMessage } from '@/api/types';
import { AttachButton } from '@/features/composer/attach-button';
import { addToDraft, gatherBlobs, gatherPaths, watchPreviews } from '@/features/composer/attachment-sources';
import { AttachmentChips } from '@/features/composer/attachment-chips';
import { completionEdit } from '@/features/composer/completion';
import { CompletionPopup } from '@/features/composer/completion-popup';
import { ComposerFooter } from '@/features/composer/composer-footer';
import { FIELD_LABELS, MODE_LABELS, placeholderText } from '@/features/composer/composer-text';
import { ComposerToolbar } from '@/features/composer/composer-toolbar';
import { DictationButton } from '@/features/composer/dictation-button';
import { draftKey, EMPTY_DRAFT, useDraftStore } from '@/features/composer/draft-store';
import { DropOverlay } from '@/features/composer/drop-overlay';
import { pasteTakesFiles, withoutFile, type AttachedFile } from '@/features/composer/file-attachments';
import { FileTray } from '@/features/composer/file-tray';
import { placeCaret, replaceInField } from '@/features/composer/field-edit';
import { recallDirection, recallNewer, recallOlder, sentHistory, type Recall } from '@/features/composer/history';
import {
  fileUri,
  mentionRemovalEdit,
  mentionText,
  resolveAttachments,
  withAttachment,
  type Attachment,
} from '@/features/composer/mentions';
import { sendDraft, type ComposerDelivery } from '@/features/composer/send';
import { inputMode, parseSubmission } from '@/features/composer/submission';
import { applyEdit, insertionEdit, type TextEdit, type TextRange } from '@/features/composer/text-edit';
import { useAgentStop } from '@/features/composer/use-agent-stop';
import { useAutosize } from '@/features/composer/use-autosize';
import { useFileDrop } from '@/features/composer/use-file-drop';
import { completionAnnouncement, useCompletion, type Suggestion } from '@/features/composer/use-completion';
import { runGoalCommand } from '@/features/goals/goal-commands';
import { GOAL_COMMANDS, goalCommand } from '@/features/goals/goal-model';
import { pauseGoal, useGoalStore } from '@/features/goals/goal-store';
import { useAppStore } from '@/state/app-store';
import { useIsBusy, useSession, useSessionStore, useThread } from '@/state/session-store';

interface ComposerEditorProps {
  /** Conversation ouverte, ou `null` : le premier envoi en crée une dans `directory`. */
  sessionID: SessionID | null;
  directory: string | null;
}

const NO_MESSAGES: readonly SessionMessage[] = [];
const NO_PENDING: readonly InboxUserItem[] = [];
const LOCAL_COMMANDS = GOAL_COMMANDS.map((name) => ({ name }));
const MODIFIER_KEYS: readonly string[] = ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock'];

// Les vignettes `blob:` des fichiers joints sont libérées quand plus aucun brouillon ne les porte.
watchPreviews();

const fieldSelection = (field: HTMLTextAreaElement): TextRange => ({ start: field.selectionStart, end: field.selectionEnd });

/**
 * Le champ de saisie et ce qui l'entoure : pièces jointes, complétions, sélecteurs, envoi.
 * Le texte vit dans le magasin des brouillons, un par conversation : ce composant n'est
 * pas recréé quand on change de conversation, c'est la clé du brouillon qui change.
 */
export function ComposerEditor({ sessionID, directory }: ComposerEditorProps) {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const listId = `${baseId}-suggestions`;
  const optionId = useCallback((index: number): string => `${baseId}-suggestion-${index}`, [baseId]);

  const key = draftKey(sessionID, directory);
  const draft = useDraftStore((state) => state.drafts[key] ?? EMPTY_DRAFT);
  const sending = useDraftStore((state) => state.sending[key] === true);
  const catalogCommands = useAppStore((state) => state.catalog.commands);
  const commands = useMemo(
    () => [...LOCAL_COMMANDS, ...catalogCommands.filter((command) => goalCommand('/' + command.name) === null)],
    [catalogCommands],
  );
  const insert = useAppStore((state) => state.composerInsert);
  const session = useSession(sessionID);
  const thread = useThread(sessionID);
  const busy = useIsBusy(sessionID);
  const awaiting = useSessionStore(
    (state) =>
      sessionID !== null &&
      ((state.permissions[sessionID]?.length ?? 0) > 0 || (state.forms[sessionID]?.length ?? 0) > 0),
  );
  const text = draft.text;
  // Une conversation peut vivre dans un autre dossier que le projet affiché (sous-dossier,
  // autre arbre de travail) : c'est le sien qui compte pour chercher et joindre des fichiers.
  const workDirectory = session?.location.directory ?? directory;

  const [selection, setSelection] = useState<TextRange>({ start: text.length, end: text.length });
  const [focused, setFocused] = useState(false);
  const [recall, setRecall] = useState<Recall | null>(null);
  const [delivery, setDelivery] = useState<ComposerDelivery>('interrupt');

  // Autre conversation, autre brouillon : ce qui tenait au texte précédent repart de zéro.
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    setSelection({ start: text.length, end: text.length });
    setRecall(null);
    setDelivery('interrupt');
  }

  const mode = inputMode(text, commands);
  const canSend = !sending && parseSubmission(text, commands).kind !== 'empty';
  const stop = useAgentStop(sessionID, busy);
  const completion = useCompletion({
    text,
    selection,
    enabled: focused && !sending,
    commands,
    directory: workDirectory,
  });

  const messages = thread?.messages ?? NO_MESSAGES;
  const pending = thread?.pending ?? NO_PENDING;
  const history = useMemo(() => sentHistory(messages, pending), [messages, pending]);
  // Commandes et shell partent sans pièces jointes : inutile de les montrer.
  const attachments = useMemo(
    () => (mode.kind === 'prompt' ? resolveAttachments(text, draft.attachments) : []),
    [mode.kind, text, draft.attachments],
  );

  useAutosize(fieldRef, text);

  // ── Fichiers glissés, collés ou choisis ──────────────────────────────────────────────
  // Commandes et shell partent sans pièces jointes : on n'en ajoute que pour un message.
  const canAttach = !sending && mode.kind === 'prompt';
  // La lecture peut prendre du temps : les fichiers vont au brouillon d'où ils sont partis,
  // même si l'on a changé de conversation entre-temps.
  const attachPaths = (paths: string[]): void => {
    const target = key;
    gatherPaths(paths)
      .then((gathered) => addToDraft(target, gathered))
      .catch((error: unknown) => useAppStore.getState().reportError('Impossible de joindre ces fichiers', error));
  };
  const attachBlobs = (files: File[], skippedFolders = 0): void => {
    const target = key;
    gatherBlobs(files)
      .then((gathered) => {
        if (skippedFolders > 0) {
          gathered.problems.unshift(
            skippedFolders > 1
              ? `${skippedFolders} dossiers ignorés : un dossier ne peut être joint que depuis l’application de bureau.`
              : 'Dossier ignoré : un dossier ne peut être joint que depuis l’application de bureau.',
          );
        }
        addToDraft(target, gathered);
      })
      .catch((error: unknown) => useAppStore.getState().reportError('Impossible de joindre ces fichiers', error));
  };
  const drop = useFileDrop(boxRef, canAttach, { onPaths: attachPaths, onBlobs: attachBlobs });
  const files = mode.kind === 'prompt' ? draft.files : [];
  const removeFile = (file: AttachedFile): void => {
    const drafts = useDraftStore.getState();
    drafts.setFiles(key, withoutFile((drafts.drafts[key] ?? EMPTY_DRAFT).files, file.uri));
    fieldRef.current?.focus({ preventScroll: true });
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    const data = event.clipboardData;
    if (!canAttach || !pasteTakesFiles([...data.types], data.files.length, data.getData('text/plain'))) return;
    // Une image collée n'a rien à faire dans le texte : elle devient une pièce jointe.
    event.preventDefault();
    attachBlobs([...data.files]);
  };

  // Curseur à placer une fois le texte remplacé par le programme rendu dans le champ.
  const pendingCaret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const field = fieldRef.current;
    const caret = pendingCaret.current;
    if (!field || caret === null) return;
    pendingCaret.current = null;
    placeCaret(field, caret);
  });

  const replaceText = (next: string, caret: number): void => {
    useDraftStore.getState().setText(key, next);
    pendingCaret.current = caret;
    setSelection({ start: caret, end: caret });
  };

  // Vrai le temps d'une édition faite par le programme : elle arrive par le même événement
  // `input` qu'une frappe, mais ne doit pas ouvrir le menu des complétions.
  const programmatic = useRef(false);
  const edit = (change: TextEdit): void => {
    const field = fieldRef.current;
    if (!field) return;
    programmatic.current = true;
    const done = replaceInField(field, change);
    programmatic.current = false;
    if (done) return;
    // Champ figé (envoi en cours) ou commande refusée : on modifie le brouillon directement.
    const result = applyEdit(field.value, change);
    replaceText(result.text, result.caret);
  };

  // Texte « venu d'ailleurs » (idée de départ, Mod+L, nouvelle conversation) : à chaque
  // nouveau numéro, on l'insère au curseur et le champ prend le focus.
  const handleInsert = useEffectEvent((request: { text: string; nonce: number }): void => {
    const field = fieldRef.current;
    const drafts = useDraftStore.getState();
    if (!field || request.nonce <= drafts.handledInsert) return;
    drafts.markInsertHandled(request.nonce);
    if (request.text.length > 0) edit(insertionEdit(field.value, fieldSelection(field), request.text));
    field.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (insert) handleInsert(insert);
  }, [insert]);

  const onChange = (event: ChangeEvent<HTMLTextAreaElement>): void => {
    const field = event.currentTarget;
    const next = fieldSelection(field);
    useDraftStore.getState().setText(key, field.value);
    setSelection(next);
    const native = event.nativeEvent;
    const inputType = native instanceof InputEvent ? native.inputType : '';
    const typed = !programmatic.current && (inputType === 'insertText' || inputType === 'insertCompositionText');
    completion.track(field.value, next, typed);
  };

  const onSelect = (event: SyntheticEvent<HTMLTextAreaElement>): void => {
    const field = event.currentTarget;
    const next = fieldSelection(field);
    setSelection((previous) => (previous.start === next.start && previous.end === next.end ? previous : next));
    completion.track(field.value, next, false);
  };

  const attach = (attachment: Attachment): void => {
    const drafts = useDraftStore.getState();
    drafts.setAttachments(key, withAttachment((drafts.drafts[key] ?? EMPTY_DRAFT).attachments, attachment));
  };

  const accept = (suggestion: Suggestion): void => {
    const field = fieldRef.current;
    const trigger = completion.trigger;
    if (!field || !trigger) return;
    switch (suggestion.kind) {
      case 'retry':
        completion.retry();
        return;
      case 'command':
        edit(completionEdit(field.value, trigger, `/${suggestion.command.name}`, true));
        return;
      case 'directory':
        // Pas d'espace après un dossier : le menu reste ouvert sur son contenu.
        edit(completionEdit(field.value, trigger, `${mentionText(suggestion.path)}/`, false));
        return;
      case 'file':
      case 'agent': {
        const written = mentionText(suggestion.kind === 'file' ? suggestion.path : suggestion.agent.id);
        const mention = { start: trigger.range.start, end: trigger.range.start + written.length, text: written };
        if (suggestion.kind === 'agent') attach({ kind: 'agent', agent: suggestion.agent.id, mention });
        else if (workDirectory !== null) {
          attach({ kind: 'file', uri: fileUri(workDirectory, suggestion.path), path: suggestion.path, mention });
        }
        edit(completionEdit(field.value, trigger, written, true));
      }
    }
  };

  const submit = (): void => {
    if (!canSend) return;
    setRecall(null);
    stop.disarm();
    completion.dismiss();
    // `sendDraft` ne lève jamais : il notifie lui-même l'échec et garde le texte.
    const local = goalCommand(text);
    const goal = sessionID ? useGoalStore.getState().goals[sessionID] : undefined;
    if (!local && (!sessionID || (!goal?.pendingId && goal?.status !== 'running'))) {
      void sendDraft({ sessionID, directory, delivery });
      return;
    }
    const drafts = useDraftStore.getState();
    if (drafts.sending[key]) return;
    drafts.setSending(key, true);
    const handled = local ? runGoalCommand(local, sessionID, directory) : pauseGoal(sessionID ?? '');
    handled
      .then(() => {
        if (local) drafts.clear(key);
        else {
          drafts.setSending(key, false);
          return sendDraft({ sessionID, directory, delivery });
        }
      })
      .catch((error: unknown) => useAppStore.getState().reportError('Action impossible', error))
      .finally(() => drafts.setSending(key, false));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // Pendant une composition (IME), Entrée et les flèches appartiennent à la méthode de
    // saisie. Le code 229 couvre les moteurs qui n'annoncent pas `isComposing` sur la
    // touche qui valide la composition.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const bare = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;

    if (event.key === 'Escape') {
      // Menu de complétion ouvert : c'est lui qui reçoit Échap, pas ce champ.
      if (bare && busy) {
        event.preventDefault();
        stop.pressEscape();
      }
      return;
    }
    // Toute autre touche vaut renoncement : la confirmation d'arrêt ne traîne pas.
    if (stop.armed && !MODIFIER_KEYS.includes(event.key)) stop.disarm();

    if (completion.open && bare) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        completion.move(event.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        const target = completion.suggestions[completion.activeIndex];
        if (target) {
          event.preventDefault();
          accept(target);
          return;
        }
        // Recherche en cours : Entrée attend ses résultats plutôt que d'envoyer le message.
        if (event.key === 'Enter' && completion.files === 'loading') {
          event.preventDefault();
          return;
        }
      }
    }

    // Entrée envoie (Mod+Entrée aussi, par habitude d'autres outils) ; Maj+Entrée va à la ligne.
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      submit();
      return;
    }

    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && bare) {
      const field = event.currentTarget;
      const direction = recallDirection(event.key, field.value, fieldSelection(field), recall);
      if (direction === null) return;
      const next = direction === 'older' ? recallOlder(history, recall) : recall ? recallNewer(history, recall) : null;
      // Rien de plus ancien : la flèche garde son rôle ordinaire.
      if (direction === 'older' && next === recall) return;
      event.preventDefault();
      setRecall(next);
      const recalled = next?.text ?? '';
      replaceText(recalled, recalled.length);
    }
  };

  // Le champ ne se présente comme une liste déroulante que le temps où le menu est ouvert :
  // le reste du temps c'est une zone de texte ordinaire, et annoncée comme telle.
  const comboboxProps: TextareaHTMLAttributes<HTMLTextAreaElement> = completion.open
    ? {
        role: 'combobox',
        'aria-expanded': true,
        'aria-haspopup': 'listbox',
        'aria-autocomplete': 'list',
        'aria-controls': listId,
        'aria-activedescendant': completion.suggestions.length > 0 ? optionId(completion.activeIndex) : undefined,
      }
    : {};
  const modeLabel = MODE_LABELS[mode.kind];
  const announcement = completionAnnouncement(completion);

  return (
    <>
      <div
        ref={boxRef}
        className="composer-box"
        data-mode={mode.kind}
        data-sending={sending || undefined}
        // Un clic dans le cadre, hors de tout contrôle, vaut un clic dans le champ.
        onMouseDown={(event) => {
          if (!(event.target instanceof Element) || event.target.closest('button, textarea') !== null) return;
          event.preventDefault();
          fieldRef.current?.focus();
        }}
      >
        {modeLabel ? <span className="composer-mode label">{modeLabel}</span> : null}
        <AttachmentChips
          attachments={attachments}
          disabled={sending}
          // La pastille part avec sa mention : le texte reste la seule source de vérité, et
          // Ctrl+Z ramène l'une et l'autre.
          onRemove={(attachment) => edit(mentionRemovalEdit(text, attachment.mention))}
        />
        <FileTray files={files} disabled={sending} onRemove={removeFile} />
        <textarea
          ref={fieldRef}
          className="composer-input selectable"
          rows={1}
          value={text}
          placeholder={placeholderText({ open: sessionID !== null, started: messages.length > 0, busy, awaiting, delivery })}
          readOnly={sending}
          // Le correcteur n'a rien à dire d'une commande.
          spellCheck={mode.kind === 'prompt'}
          aria-label={FIELD_LABELS[mode.kind]}
          {...comboboxProps}
          onChange={onChange}
          onSelect={onSelect}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            stop.disarm();
          }}
        />
        <ComposerToolbar
          sessionID={sessionID}
          mode={mode.kind}
          canSend={canSend}
          sending={sending}
          busy={busy}
          demoted={awaiting}
          stop={stop}
          attach={<AttachButton disabled={!canAttach} onPaths={attachPaths} onBlobs={attachBlobs} />}
          dictate={<DictationButton disabled={sending} />}
          onSend={() => {
            submit();
            // Le clic a pris le focus au champ : on le lui rend pour enchaîner.
            fieldRef.current?.focus({ preventScroll: true });
          }}
        />
      </div>
      <ComposerFooter
        busy={busy}
        escapeArmed={stop.armed}
        sending={sending}
        delivery={busy && mode.kind === 'prompt' ? delivery : null}
        onDeliveryChange={setDelivery}
      />
      <DropOverlay zone={drop.over ? drop.zone : null} />
      <CompletionPopup completion={completion} anchor={boxRef} listId={listId} optionId={optionId} onAccept={accept} />
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </>
  );
}
