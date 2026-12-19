import { Archive, Download, FileArchive, FileText, FileUp, FolderOpen, MessageSquareText } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { importConversationExport, listClaudeSessions, pickClaudeDirectory, pickConversationExport, type ImportedConversation } from '@/platform/backend';
import { listArchivedConversations, saveArchivedConversations, storeArchivedConversations, type ArchivedConversation } from '@/features/sessions/imported-conversation-store';
import { continuationContext } from '@/features/sessions/conversation-continuation';
import { archiveJson, conversationMarkdown, downloadExport, exportFilename } from '@/features/sessions/conversation-export';
import { chooseAutoModel } from '@/features/composer/auto-model';
import { useAppStore } from '@/state/app-store';
import { useSessionStore } from '@/state/session-store';
import { Button } from '@/ui/button';
import { Dialog } from '@/ui/dialog';
import { SearchInput } from '@/ui/field';
import '@/features/sessions/conversation-importer.css';

interface ConversationImporterProps {
  open: boolean;
  onClose: () => void;
}

/** Importe les exports Claude/ChatGPT comme archive locale consultable en lecture seule. */
export function ConversationImporter({ open, onClose }: ConversationImporterProps) {
  const [conversations, setConversations] = useState<ArchivedConversation[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resumeBusy, setResumeBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(200);
  const [previewCount, setPreviewCount] = useState(100);
  const selected = useMemo(() => conversations.find((item) => item.key === selectedKey) ?? null, [conversations, selectedKey]);
  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return conversations.filter((item) => !term || `${item.title} ${item.provider}`.toLocaleLowerCase().includes(term));
  }, [conversations, query]);
  const shownMessages = selected?.messages.slice(Math.max(0, selected.messages.length - previewCount)) ?? [];
  const directory = useAppStore((state) => state.directory);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void listArchivedConversations().then((items) => {
      if (active) setConversations(items);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { active = false; };
  }, [open]);

  async function importPath(path: string | null): Promise<void> {
    setError(null);
    setNotice('');
    try {
      if (!path) return;
      setBusy(true);
      const imported: ImportedConversation[] = await importConversationExport(path);
      const saved = await saveArchivedConversations(imported);
      setConversations(saved);
      setQuery('');
      setVisibleCount(200);
      setPreviewCount(100);
      setNotice(`${imported.length} conversation${imported.length === 1 ? '' : 's'} importée${imported.length === 1 ? '' : 's'} · ${imported.reduce((sum, item) => sum + item.messages.length, 0).toLocaleString('fr-FR')} messages texte`);
      const first = imported[0];
      if (first) setSelectedKey(`${first.provider}:${first.id}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setBusy(false); }
  }

  async function importFile(): Promise<void> {
    await importPath(await pickConversationExport());
  }

  async function importClaudeFolder(): Promise<void> {
    setError(null);
    setNotice('');
    const directoryPath = await pickClaudeDirectory();
    if (!directoryPath) return;
    setBusy(true);
    try {
      const paths = await listClaudeSessions(directoryPath);
      const batchSize = 20;
      let batch: ImportedConversation[] = [];
      let importedCount = 0;
      let skippedCount = 0;
      for (let index = 0; index < paths.length; index += 1) {
        try {
          batch.push(...await importConversationExport(paths[index]!));
        } catch {
          skippedCount += 1;
        }
        if (batch.length >= batchSize || index === paths.length - 1) {
          if (batch.length > 0) {
            importedCount += batch.length;
            await storeArchivedConversations(batch);
            batch = [];
          }
        }
        setNotice(`Import des sessions Claude Code · ${index + 1}/${paths.length} fichiers · ${importedCount + batch.length} conversations`);
      }
      const archived = await listArchivedConversations();
      setConversations(archived);
      setQuery('');
      setVisibleCount(200);
      setPreviewCount(100);
      if (archived[0]) setSelectedKey(archived[0].key);
      setNotice(`${importedCount} conversation${importedCount === 1 ? '' : 's'} Claude Code importée${importedCount === 1 ? '' : 's'}${skippedCount ? ` · ${skippedCount} fichier${skippedCount === 1 ? '' : 's'} ignoré${skippedCount === 1 ? '' : 's'}` : ''}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setBusy(false); }
  }

  async function resumeConversation(): Promise<void> {
    if (!selected || !directory || resumeBusy) return;
    setError(null);
    setResumeBusy(true);
    try {
      const context = continuationContext(selected);
      const app = useAppStore.getState();
      const recentContext = selected.messages.slice(-4).map((message) => message.text).join('\n');
      const auto = app.autoModelEnabled ? chooseAutoModel(app.catalog.models, `${selected.title}\n${recentContext}`) : null;
      if (app.autoModelEnabled && !auto) throw new Error('Auto est activé, mais aucun modèle gratuit actif ne peut reprendre cet historique.');
      const model = auto ? { id: auto.id, providerID: auto.providerID } : app.draft.model;
      const session = await useSessionStore.getState().sendToNew(directory, context.prompt, { model });
      await useSessionStore.getState().rename(session.id, `Reprise · ${selected.title.slice(0, 70)}`);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setResumeBusy(false);
    }
  }

  function exportSelected(format: 'json' | 'md'): void {
    if (!selected) return;
    try {
      const contents = format === 'json' ? archiveJson([selected]) : conversationMarkdown(selected);
      const filename = exportFilename(`${selected.title}-${selected.provider}`, format);
      downloadExport(filename, contents, format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8');
      setNotice(`Export ${format.toUpperCase()} prêt : ${filename}`);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  function exportAll(): void {
    if (conversations.length === 0) return;
    try {
      const filename = exportFilename('lutin-conversations-importees', 'json');
      downloadExport(filename, archiveJson(conversations), 'application/json;charset=utf-8');
      setNotice(`${conversations.length} conversations exportées dans ${filename}`);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Importer des conversations"
      description="Détecte un export Claude ou ChatGPT et le garde dans une archive locale, consultable sans appel à une IA."
      width={920}
      footer={<Button variant="ghost" onClick={onClose}>Fermer</Button>}
    >
      <div className="conversation-importer">
        <div className="conversation-importer-toolbar">
          <div className="conversation-importer-note"><FileArchive aria-hidden="true" /> Claude Code, Claude, ChatGPT ou Lutin</div>
          <Button icon={<FileUp aria-hidden="true" />} onClick={() => void importFile()} busy={busy}>
            Choisir ZIP, JSON ou JSONL
          </Button>
          <Button variant="secondary" icon={<FolderOpen aria-hidden="true" />} onClick={() => void importClaudeFolder()} busy={busy}>
            Importer un dossier .claude
          </Button>
          <Button variant="secondary" icon={<Download aria-hidden="true" />} disabled={conversations.length === 0} onClick={exportAll}>
            Tout exporter en JSON
          </Button>
        </div>
        {error ? <div className="conversation-importer-error" role="alert">{error}</div> : null}
        {notice ? <p className="conversation-importer-muted" role="status">{notice}</p> : null}
        {conversations.length > 0 ? <SearchInput value={query} onChange={(value) => { setQuery(value); setVisibleCount(200); }} label="Rechercher dans les conversations importées" placeholder="Titre ou source…" /> : null}
        <div className="conversation-importer-content">
          <div className="conversation-importer-list" aria-label="Conversations archivées">
            {conversations.length === 0 ? (
              <div className="conversation-importer-empty"><Archive aria-hidden="true" /><span>Aucune archive importée</span><small>Choisis un export, un fichier de session JSONL ou le dossier .claude.</small></div>
            ) : filtered.length === 0 ? <div className="conversation-importer-empty"><Archive aria-hidden="true" /><span>Aucun résultat</span><small>Essaie un autre titre ou une autre source.</small></div> : filtered.slice(0, visibleCount).map((item) => (
              <button
                key={item.key}
                type="button"
                className="conversation-importer-item"
                data-selected={item.key === selectedKey || undefined}
                onClick={() => setSelectedKey(item.key)}
              >
                <span className="conversation-importer-provider">{item.provider}</span>
                <strong>{item.title}</strong>
                <small>{item.messages.length} messages</small>
              </button>
            ))}
            {filtered.length > visibleCount ? <Button size="sm" onClick={() => setVisibleCount((value) => value + 200)}>Afficher {Math.min(200, filtered.length - visibleCount)} autres conversations</Button> : null}
          </div>
          <div className="conversation-importer-preview" aria-live="polite">
            {selected ? (
              <>
                <div className="conversation-importer-preview-head"><MessageSquareText aria-hidden="true" /><strong>{selected.title}</strong><span>{selected.provider}</span><Button size="sm" icon={<Download aria-hidden="true" />} onClick={() => exportSelected('json')}>JSON</Button><Button size="sm" icon={<FileText aria-hidden="true" />} onClick={() => exportSelected('md')}>Markdown</Button><Button size="sm" disabled={!directory || resumeBusy} busy={resumeBusy} title="Envoie l’historique texte au modèle sélectionné pour créer une nouvelle conversation" onClick={() => void resumeConversation()}>Reprendre dans Lutin</Button></div>
                <p className="conversation-importer-muted">« Reprendre » crée une nouvelle conversation et lui transmet jusqu’aux 48 000 derniers caractères de l’historique texte. Les pièces jointes d’origine ne sont pas incluses. {!directory ? 'Ouvre d’abord un projet.' : ''}</p>
                {selected.messages.length ? <>
                  {selected.messages.length > shownMessages.length ? <Button size="sm" onClick={() => setPreviewCount((value) => value + 100)}>Afficher les messages précédents</Button> : null}
                  {shownMessages.map((message, index) => (
                  <article className="conversation-importer-message" data-role={message.role} key={`${selected.key}-${selected.messages.length - shownMessages.length + index}`}>
                    <small>{message.role === 'user' ? 'Vous' : selected.provider}</small>
                    <p>{message.text}</p>
                  </article>
                  ))}
                  {selected.messages.length > shownMessages.length ? <p className="conversation-importer-muted">Affichage des {shownMessages.length.toLocaleString('fr-FR')} derniers messages sur {selected.messages.length.toLocaleString('fr-FR')}.</p> : null}
                </> : <p className="conversation-importer-muted">Aucun message texte lisible dans cette conversation.</p>}
              </>
            ) : <p className="conversation-importer-muted">Sélectionne une conversation importée pour la lire.</p>}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
