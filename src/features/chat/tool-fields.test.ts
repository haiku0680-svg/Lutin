/** Tests de `tool-fields.ts` : lecture prudente et arguments JSON incomplets. */
import { describe, expect, it } from 'vitest';
import type { ToolPart } from '@/api/types';
import {
  booleanField,
  isRecord,
  listField,
  numberField,
  parsePartialInput,
  textField,
  toolInput,
  toolMetadata,
} from '@/features/chat/tool-fields';

describe('lecture des champs', () => {
  it('ne reconnaît comme objet ni un tableau ni null', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord('texte')).toBe(false);
  });

  it('rend la première chaîne non vide parmi les clés demandées', () => {
    const input = { description: '', agent: 'explore', count: 3 };
    expect(textField(input, 'description', 'agent')).toBe('explore');
    expect(textField(input, 'count')).toBeUndefined();
    expect(textField(undefined, 'agent')).toBeUndefined();
    expect(textField('agent', 'length')).toBeUndefined();
  });

  it('refuse les nombres non finis et les types voisins', () => {
    expect(numberField({ n: 4 }, 'n')).toBe(4);
    expect(numberField({ n: '4' }, 'n')).toBeUndefined();
    expect(numberField({ n: Number.NaN }, 'n')).toBeUndefined();
    expect(booleanField({ ok: false }, 'ok')).toBe(false);
    expect(booleanField({ ok: 0 }, 'ok')).toBeUndefined();
  });

  it('rend un tableau vide quand la liste manque', () => {
    expect(listField({ todos: [1, 2] }, 'todos')).toEqual([1, 2]);
    expect(listField({ todos: 'non' }, 'todos')).toEqual([]);
    expect(listField(null, 'todos')).toEqual([]);
  });
});

describe('parsePartialInput', () => {
  it('lit tel quel un JSON complet', () => {
    expect(parsePartialInput('{"path":"src/a.ts","limit":40}')).toEqual({ path: 'src/a.ts', limit: 40 });
  });

  it('rend un objet vide tant que rien d’exploitable n’est écrit', () => {
    expect(parsePartialInput('')).toEqual({});
    expect(parsePartialInput('{')).toEqual({});
    expect(parsePartialInput('{"pa')).toEqual({});
    expect(parsePartialInput('{"path"')).toEqual({});
    expect(parsePartialInput('{"path":')).toEqual({});
    expect(parsePartialInput('[1, 2]')).toEqual({});
  });

  it('montre la chaîne en cours d’écriture', () => {
    expect(parsePartialInput('{"path":"src/fea')).toEqual({ path: 'src/fea' });
    expect(parsePartialInput('{"path": "src/a.ts", "content": "ligne 1\\nlig')).toEqual({
      path: 'src/a.ts',
      content: 'ligne 1\nlig',
    });
  });

  it('décode les échappements et s’arrête proprement sur un échappement coupé', () => {
    expect(parsePartialInput('{"command":"echo \\"salut\\" \\u00e9t\\u00e9')).toEqual({ command: 'echo "salut" été' });
    expect(parsePartialInput('{"command":"dir C:\\\\tmp\\')).toEqual({ command: 'dir C:\\tmp' });
    expect(parsePartialInput('{"command":"caf\\u00e')).toEqual({ command: 'caf' });
  });

  it('attend qu’un nombre soit terminé avant de le retenir', () => {
    expect(parsePartialInput('{"path":"a.ts","offset":12')).toEqual({ path: 'a.ts' });
    expect(parsePartialInput('{"path":"a.ts","offset":12,')).toEqual({ path: 'a.ts', offset: 12 });
    expect(parsePartialInput('{"replaceAll":true,"path":"a')).toEqual({ replaceAll: true, path: 'a' });
  });

  it('garde les valeurs composées complètes et ignore celle qui est en cours', () => {
    expect(parsePartialInput('{"todos":[{"content":"a","status":"pending"}],"note":"x')).toEqual({
      todos: [{ content: 'a', status: 'pending' }],
      note: 'x',
    });
    expect(parsePartialInput('{"agent":"explore","todos":[{"content":"a"')).toEqual({ agent: 'explore' });
  });

  it('ne se laisse pas tromper par des accolades dans une chaîne', () => {
    expect(parsePartialInput('{"meta":{"pattern":"a}b"},"path":"x')).toEqual({ meta: { pattern: 'a}b' }, path: 'x' });
  });
});

describe('toolInput et toolMetadata', () => {
  const time = { created: 1 };

  it('analyse les arguments partiels d’un appel en cours d’écriture', () => {
    const part: ToolPart = { type: 'tool', id: 't', name: 'read', state: { status: 'streaming', input: '{"path":"src/pr' }, time };
    expect(toolInput(part)).toEqual({ path: 'src/pr' });
    expect(toolMetadata(part)).toEqual({});
  });

  it('rend les arguments et métadonnées d’un appel lancé', () => {
    const part: ToolPart = {
      type: 'tool',
      id: 't',
      name: 'glob',
      state: { status: 'completed', input: { pattern: '**/*.ts' }, content: [], metadata: { count: 3 } },
      time,
    };
    expect(toolInput(part)).toEqual({ pattern: '**/*.ts' });
    expect(toolMetadata(part)).toEqual({ count: 3 });
  });

  it('tolère des arguments ou métadonnées absents ou mal formés', () => {
    const broken = {
      type: 'tool',
      id: 't',
      name: 'x',
      state: { status: 'completed', input: null, content: [], metadata: 'oups' },
      time,
    } as unknown as ToolPart;
    expect(toolInput(broken)).toEqual({});
    expect(toolMetadata(broken)).toEqual({});
  });
});
