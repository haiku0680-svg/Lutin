/** État des serveurs MCP, tel que la section « Serveurs MCP » le présente. Logique pure. */
import { plural } from '@/lib/format';
import type { Tone } from '@/ui/badge';

export type McpKind = 'connected' | 'pending' | 'disabled' | 'failed' | 'needs_auth' | 'unknown';

export interface McpRow {
  /** Nom du serveur dans la configuration : c'est son identifiant. */
  name: string;
  /** Intitulé lisible fourni par le serveur, s'il diffère du nom. */
  title: string | null;
  kind: McpKind;
  /** Message du serveur pour un échec ou une authentification manquante. */
  error: string | null;
  /** Intégration à connecter quand le serveur demande une authentification. */
  integrationID: string | null;
}

const KINDS: readonly McpKind[] = ['connected', 'pending', 'disabled', 'failed', 'needs_auth'];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const nonEmpty = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

function readStatus(value: unknown): { kind: McpKind; error: string | null } {
  if (!isRecord(value)) return { kind: 'unknown', error: null };
  const kind = KINDS.find((candidate) => candidate === value.status) ?? 'unknown';
  // Seuls ces deux états portent un message ; ailleurs un champ `error` serait un reliquat.
  const error = kind === 'failed' || kind === 'needs_auth' ? nonEmpty(value.error) : null;
  return { kind, error };
}

/** Lit la réponse de `GET /api/mcp` sans rien supposer de sa forme. L'ordre du serveur est gardé. */
export function readMcpServers(data: unknown): McpRow[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const rows: McpRow[] = [];
  for (const item of data) {
    if (!isRecord(item)) continue;
    const name = nonEmpty(item.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const title = nonEmpty(item.title);
    rows.push({
      name,
      title: title && title !== name ? title : null,
      ...readStatus(item.status),
      integrationID: nonEmpty(item.integrationID),
    });
  }
  return rows;
}

export interface McpFacts {
  label: string;
  tone: Tone;
  /** Ce que cet état veut dire, quand le serveur n'a pas donné de message. */
  hint: string;
}

const FACTS: Record<McpKind, McpFacts> = {
  connected: { label: 'Connecté', tone: 'ok', hint: 'Les outils de ce serveur sont disponibles pour l’agent.' },
  pending: { label: 'En attente', tone: 'info', hint: 'La connexion est en cours.' },
  disabled: { label: 'Désactivé', tone: 'neutral', hint: 'Ce serveur est désactivé (par la configuration ou à la main) : ses outils ne sont pas proposés à l’agent.' },
  failed: { label: 'En échec', tone: 'err', hint: 'La connexion a échoué.' },
  needs_auth: { label: 'À authentifier', tone: 'warn', hint: 'Ce serveur attend que vous vous connectiez.' },
  unknown: { label: 'État inconnu', tone: 'neutral', hint: 'Le serveur n’a pas communiqué l’état de cette connexion.' },
};

export function mcpFacts(kind: McpKind): McpFacts {
  return FACTS[kind];
}

/**
 * Action proposée à côté d'un serveur. Un serveur connecté (ou en train de se connecter)
 * se déconnecte ; les autres se (re)connectent. Un serveur qui attend une authentification
 * et dont l'intégration est connue se connecte par elle : le relancer seul n'y changerait rien.
 */
export type McpAction = 'connect' | 'disconnect' | 'authenticate';

export function mcpAction(row: Pick<McpRow, 'kind' | 'integrationID'>): McpAction {
  if (row.kind === 'connected' || row.kind === 'pending') return 'disconnect';
  if (row.kind === 'needs_auth' && row.integrationID !== null) return 'authenticate';
  return 'connect';
}

export interface McpSummary {
  total: number;
  connected: number;
  /** Serveurs qui demandent une intervention : en échec ou à authentifier. */
  attention: number;
  /** Résumé en une phrase : « 3 serveurs connectés sur 4 · 1 à vérifier ». */
  sentence: string;
}

function connectedSentence(connected: number, total: number): string {
  if (total === 0) return 'Aucun serveur';
  const accord = connected > 1 ? 'connectés' : 'connecté';
  if (connected === total) return `${plural(connected, 'serveur')} ${accord}`;
  if (connected === 0) return total === 1 ? 'Le serveur n’est pas connecté' : `Aucun des ${total} serveurs n’est connecté`;
  return `${plural(connected, 'serveur')} ${accord} sur ${total}`;
}

export function summarizeMcp(rows: readonly McpRow[]): McpSummary {
  const total = rows.length;
  const connected = rows.filter((row) => row.kind === 'connected').length;
  const attention = rows.filter((row) => row.kind === 'failed' || row.kind === 'needs_auth').length;
  const sentence = attention > 0 ? `${connectedSentence(connected, total)} · ${attention} à vérifier` : connectedSentence(connected, total);
  return { total, connected, attention, sentence };
}
