import { useEffect, useId, useState } from 'react';
import { Flag, GitBranch, ListTodo, Pause, Play, RotateCcw, Target, Trash2 } from 'lucide-react';
import type { SessionID } from '@/api/types';
import { clearGoal, completeGoal, isolateGoal, openGoalEditor, pauseGoal, reviewGoal, saveGoal, startGoal, useGoalStore } from '@/features/goals/goal-store';
import type { Goal } from '@/features/goals/goal-model';
import { projectGoalMemory, projectGoalModel, saveProjectGoalMemory, saveProjectGoalModel } from '@/features/goals/project-goal-memory';
import { useAppStore } from '@/state/app-store';
import { useIsBusy, useSessionStore } from '@/state/session-store';
import { Button, IconButton } from '@/ui/button';
import { Dialog } from '@/ui/dialog';
import { TextInput } from '@/ui/field';
import '@/features/goals/goal-panel.css';

const STATUS: Record<Goal['status'], string> = {
  ready: 'Prêt', running: 'En cours', paused: 'En pause', review: 'À valider', done: 'Terminé', blocked: 'Bloqué',
};

export function goalAction(action: () => void | Promise<void>): void {
  void Promise.resolve().then(action).catch((error: unknown) => useAppStore.getState().reportError('Action impossible', error));
}

function GoalEditor({ id, initial, goal }: { id: SessionID; initial?: string; goal?: Goal }) {
  const formId = useId();
  const directory = useSessionStore((state) => state.sessions[id]?.location.directory);
  const catalog = useAppStore((state) => state.catalog);
  const auto = useAppStore((state) => state.autoModelEnabled);
  const models = catalog.directory === directory ? catalog.models.filter((model) => model.enabled) : [];
  const valueOf = (model: Goal['model']): string => model ? JSON.stringify({ id: model.id, providerID: model.providerID }) : '';
  const [objective, setObjective] = useState(initial ?? goal?.objective ?? '');
  const [criteria, setCriteria] = useState(goal?.criteria ?? '');
  const [model, setModel] = useState(valueOf(goal?.model ?? (directory ? projectGoalModel(directory, 'autonomous') : null)));
  const [reviewModel, setReviewModel] = useState(valueOf(directory ? projectGoalModel(directory, 'review') : null));
  const [memory, setMemory] = useState(() => directory ? projectGoalMemory(directory) : '');
  const [maxTurns, setMaxTurns] = useState(goal?.maxTurns ?? 20);
  const [minutes, setMinutes] = useState(goal?.minutes ?? 120);
  const [maxCost, setMaxCost] = useState(goal?.maxCost ?? 0);
  const editable = goal?.status !== 'running' && !goal?.pendingId;
  const close = (): void => useGoalStore.setState({ editor: null });

  return <Dialog open onClose={close} title={goal ? 'Objectif actif' : 'Que veux-tu accomplir ?'}
    description="Décris un résultat mesurable. Lutin avance par étapes et un évaluateur indépendant vérifie les preuves après chaque tour."
    width={720} footer={editable ? <><Button form={formId} type="submit" value="save" variant="ghost">Enregistrer</Button>
      <Button form={formId} type="submit" value="launch" variant="primary">{goal ? 'Enregistrer et reprendre' : 'Démarrer l’objectif'}</Button></> : undefined}>
    {editable ? <form id={formId} className="goal-fields" onSubmit={(event) => {
      event.preventDefault();
      const launch = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'launch';
      if (!objective.trim()) return;
      goalAction(() => {
        const selected = models.find((item) => valueOf(item) === model);
        const reviewer = models.find((item) => valueOf(item) === reviewModel);
        const modelRef = selected ? { id: selected.id, providerID: selected.providerID } : model ? goal?.model ?? null : null;
        saveGoal(id, { objective: objective.trim(), criteria: criteria.trim(), mode: 'autonomous', maxTurns, minutes, model: modelRef, maxCost: maxCost > 0 ? maxCost : null });
        if (directory) {
          saveProjectGoalMemory(directory, memory);
          saveProjectGoalModel(directory, 'autonomous', modelRef);
          if (catalog.directory === directory) saveProjectGoalModel(directory, 'review', reviewer ? { id: reviewer.id, providerID: reviewer.providerID } : null);
        }
        close();
        if (launch) startGoal(id);
      });
    }}>
      <label>Objectif<textarea className="ui-input goal-objective-input" value={objective} rows={3} maxLength={4000} required
        placeholder="Ex. Réparer la dictée vocale, ajouter les tests nécessaires et vérifier le parcours complet."
        onChange={(event) => setObjective(event.target.value)} /><span className="goal-hint">Un seul objectif clair. Ajoute des critères si le résultat peut être interprété de plusieurs façons.</span></label>
      <label>Critères de réussite <span className="goal-optional">Facultatif</span><textarea className="ui-input" value={criteria} rows={2} maxLength={4000}
        placeholder="Ex. La dictée fonctionne dans une conversation et les tests passent."
        onChange={(event) => setCriteria(event.target.value)} /></label>
      <details className="goal-settings"><summary className="goal-settings-heading"><Target /><div><strong>Options avancées</strong><span>Modèles, budgets et mémoire du projet</span></div></summary>
        <div className="goal-settings-grid">
          {auto && <p className="goal-hint">Auto utilise un modèle gratuit pour le travail et la vérification. Pour choisir les modèles, désactive Auto dans le chat.</p>}
          <label>Modèle de travail<select disabled={auto} className="ui-input" value={model} onChange={(event) => setModel(event.target.value)}>
            <option value="">Modèle de la conversation</option>{models.map((item) => <option key={item.providerID + '/' + item.id} value={valueOf(item)}>{item.name} — {item.providerID}</option>)}
          </select></label>
          {directory && models.length > 0 ? <label>Modèle évaluateur<select disabled={auto} className="ui-input" value={reviewModel} onChange={(event) => setReviewModel(event.target.value)}>
            <option value="">Même modèle de la conversation</option>{models.map((item) => <option key={item.providerID + '/' + item.id} value={valueOf(item)}>{item.name} — {item.providerID}</option>)}
          </select></label> : null}
          <label>Tours maximum<TextInput type="number" min={1} max={1_000_000} required value={maxTurns} onChange={(event) => setMaxTurns(event.target.valueAsNumber || 1)} /></label>
          <label>Durée maximum (minutes)<TextInput type="number" min={1} max={1440} required value={minutes} onChange={(event) => setMinutes(event.target.valueAsNumber || 1)} /></label>
          <label>Budget maximum (USD)<TextInput type="number" min={0} step="0.01" value={maxCost || ''} placeholder="Sans limite" onChange={(event) => setMaxCost(event.target.valueAsNumber || 0)} /></label>
          {directory ? <label>Mémoire du projet<textarea className="ui-input" value={memory} rows={2} maxLength={4000} onChange={(event) => setMemory(event.target.value)} /></label> : null}
        </div>
      </details>
    </form> : <p>Mets l’objectif en pause avant de le modifier.</p>}
    {goal?.checkpoints?.length ? <details className="goal-history" open={!editable}>
      <summary>Journal des étapes · {goal.checkpoints.length} dernières évaluations</summary>
      <ol>{goal.checkpoints.slice().reverse().map((entry) => <li key={entry.turn}>
        <strong>Tour {entry.turn} · {{ continue: 'À poursuivre', blocked: 'Bloqué', complete: 'Critères satisfaits' }[entry.verdict]}</strong>
        <p>{entry.reason}</p>
      </li>)}</ol>
    </details> : null}
    {goal?.detail ? <p className="goal-hint">{goal.detail}</p> : null}
    {goal?.tokens ? <p>Jetons traités par le modèle de travail : {goal.tokens.toLocaleString('fr-FR')}</p> : null}
    {goal?.result ? <section className="goal-output"><h3>{goal.status === 'done' ? 'Dernier résultat' : 'Dernière étape'}</h3><pre className="goal-result">{goal.result}</pre></section> : null}
    {goal?.review ? <section className="goal-output" aria-label="Relecture"><h3>Relecture</h3><pre className="goal-result">{goal.review}</pre></section> : null}
    {goal?.cost ? <p>Coût cumulé : {goal.cost.toLocaleString('fr-FR', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 })}</p> : null}
  </Dialog>;
}

function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} min ${seconds % 60} s` : `${seconds} s`;
}

export function GoalPanel({ id }: { id: SessionID | null }) {
  const [queueOpen, setQueueOpen] = useState(false);
  const [isolatingFor, setIsolatingFor] = useState<SessionID | null>(null);
  const goals = useGoalStore((state) => state.goals);
  const sessions = useSessionStore((state) => state.sessions);
  const goal = id ? goals[id] : undefined;
  const projectId = id ? sessions[id]?.projectID : undefined;
  const git = useAppStore((state) => state.projects.some((project) => project.id === projectId && project.vcs === 'git'));
  const queue = Object.entries(goals).filter(([sessionId]) => sessions[sessionId] && !sessions[sessionId]?.time.archived);
  const editor = useGoalStore((state) => state.editor);
  const busy = useIsBusy(id);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (goal?.status !== 'running') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [goal?.status]);
  if (!id) return null;
  return <>
    {goal ? <section className="goal-strip" aria-label="Objectif de la conversation">
      <div className="goal-summary"><Button icon={<Flag />} size="sm" onClick={() => openGoalEditor(id)}>{goal.objective}</Button>
        <div className="goal-state"><span role="status"><i data-status={goal.status} />{STATUS[goal.status]} · {goal.turns}/{goal.maxTurns} tours</span>
          <progress aria-label="Tours utilisés" max={goal.maxTurns} value={goal.turns} />
          {goal.detail ? <small className="goal-detail">{goal.detail}</small> : null}
          {goal.status === 'running' && goal.lastReason ? <small className="goal-detail">Dernière évaluation : {goal.lastReason}</small> : null}
          {goal.startedAt && goal.status === 'running' ? <small className="goal-detail">Temps restant {formatDuration(Math.max(0, goal.minutes * 60_000 - (now - goal.startedAt)))}</small> : null}
          {goal.cost ? <small className="goal-detail">Coût cumulé {goal.cost.toLocaleString('fr-FR', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 })}</small> : null}
          {goal.tokens ? <small className="goal-detail">{goal.tokens.toLocaleString('fr-FR')} jetons de travail</small> : null}
        </div>
      </div>
      {goal.status === 'running' || goal.pendingId ? <IconButton label="Mettre l’objectif en pause" size="sm" onClick={() => goalAction(() => pauseGoal(id))}><Pause /></IconButton>
        : <><IconButton label={goal.status === 'ready' ? 'Lancer l’objectif' : 'Reprendre l’objectif'} size="sm" disabled={busy || goal.status === 'done'} onClick={() => goalAction(() => startGoal(id))}><Play /></IconButton>
          {goal.status === 'review' ? <Button size="sm" onClick={() => completeGoal(id)}>Valider</Button> : null}
          {goal.result ? <IconButton label="Relancer la vérification" size="sm" disabled={busy} onClick={() => goalAction(() => reviewGoal(id))}><RotateCcw /></IconButton> : null}
          <IconButton label="Effacer l’objectif" size="sm" onClick={() => goalAction(() => clearGoal(id))}><Trash2 /></IconButton></>}
    </section> : <Button size="sm" variant="ghost" icon={<Flag />} onClick={() => openGoalEditor(id)}>Objectif</Button>}
    {goal && git ? <IconButton label="Copier cet objectif dans un worktree Git séparé" size="sm" disabled={isolatingFor !== null} aria-busy={isolatingFor === id || undefined}
      onClick={() => { setIsolatingFor(id); goalAction(async () => { try { await isolateGoal(id); } finally { setIsolatingFor(null); } }); }}><GitBranch /></IconButton> : null}
    {queue.length > 0 ? <IconButton label="Liste des objectifs" size="sm" onClick={() => setQueueOpen(true)}><ListTodo /></IconButton> : null}
    <Dialog open={queueOpen} onClose={() => setQueueOpen(false)} title="Objectifs enregistrés"><ul className="goal-fields">{queue.map(([sessionId, item]) => <li key={sessionId}><Button size="sm" onClick={() => { useSessionStore.getState().select(sessionId); setQueueOpen(false); }}>{item.objective} · {STATUS[item.status]}</Button></li>)}</ul></Dialog>
    {editor?.id === id ? <GoalEditor key={id} id={id} initial={editor.objective} goal={goal} /> : null}
  </>;
}
