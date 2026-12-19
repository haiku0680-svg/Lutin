import type { ImportedConversation } from '@/platform/backend';

const DATABASE = 'lutin-conversation-archive';
const STORE = 'conversations';
const VERSION = 1;

export type ArchivedConversation = ImportedConversation & { key: string; importedAt: number };

function openArchive(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'key' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Ouverture de l’archive locale impossible.'));
  });
}

export async function listArchivedConversations(): Promise<ArchivedConversation[]> {
  const db = await openArchive();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      request.onsuccess = () => resolve((request.result as ArchivedConversation[]).sort((a, b) => b.importedAt - a.importedAt));
      request.onerror = () => reject(request.error ?? new Error('Lecture de l’archive locale impossible.'));
    });
  } finally { db.close(); }
}

export async function saveArchivedConversations(conversations: ImportedConversation[]): Promise<ArchivedConversation[]> {
  await storeArchivedConversations(conversations);
  return listArchivedConversations();
}

/** Enregistre un lot sans relire toute l’archive, utile pour les gros dossiers de sessions. */
export async function storeArchivedConversations(conversations: ImportedConversation[]): Promise<void> {
  const db = await openArchive();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      const store = transaction.objectStore(STORE);
      const importedAt = Date.now();
      for (const conversation of conversations) {
        store.put({ ...conversation, key: `${conversation.provider}:${conversation.id}`, importedAt } satisfies ArchivedConversation);
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Écriture de l’archive locale impossible.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Import annulé par le navigateur.'));
    });
  } finally { db.close(); }
}
