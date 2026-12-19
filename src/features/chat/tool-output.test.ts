/** Tests de `tool-output.ts`, sur les formats de résultat relevés chez OpenCode 2.4.2. */
import { describe, expect, it } from 'vitest';
import {
  cleanTerminalText,
  contentFiles,
  contentText,
  contentTexts,
  parseGlobOutput,
  parseGrepOutput,
  parseQuestions,
  parseReadOutput,
  parseShellResult,
  parseTodos,
  parseWebResults,
  subagentSessionID,
} from '@/features/chat/tool-output';

const ESC = String.fromCharCode(27);

describe('contenu brut', () => {
  it('ne garde que les blocs de texte bien formés', () => {
    const content = [{ type: 'text', text: 'un' }, { type: 'file', uri: 'data:image/png;base64,AAAA', mime: 'image/png' }, { type: 'text' }, null, { type: 'text', text: 'deux' }];
    expect(contentTexts(content)).toEqual(['un', 'deux']);
    expect(contentText(content)).toBe('un\ndeux');
    expect(contentTexts(undefined)).toEqual([]);
    expect(contentText('texte')).toBe('');
  });

  it('ne garde une adresse que pour une petite image raster encodée en data URI', () => {
    const content = [
      { type: 'text', text: 'Image read successfully' },
      { type: 'file', uri: 'data:image/png;base64,AAAA', mime: 'image/png', name: 'logo.png' },
      { type: 'file', uri: 'data:application/pdf;base64,BBBB' },
    ];
    const files = contentFiles(content);
    expect(files).toEqual([
      { name: 'logo.png', mime: 'image/png', src: 'data:image/png;base64,AAAA' },
      { name: null, mime: 'fichier', src: null },
    ]);
    expect(contentFiles([{ type: 'file', uri: 'data:image/png;base64,' + 'A'.repeat(9 * 1024 * 1024), mime: 'image/png' }])[0]?.src).toBeNull();
    expect(contentFiles([{ type: 'file', uri: 'renders/preview.png', mime: 'image/png' }])[0]?.src).toBe('renders/preview.png');
    expect(contentFiles([{ type: 'file', uri: 'https://example.test/preview.png', mime: 'image/png' }])[0]?.src).toBeNull();
  });
});

describe('cleanTerminalText', () => {
  it('retire les couleurs et les déplacements de curseur', () => {
    expect(cleanTerminalText(`${ESC}[1;32mPASS${ESC}[0m src/prix.test.ts${ESC}[K`)).toBe('PASS src/prix.test.ts');
    expect(cleanTerminalText(`${ESC}]0;titre de fenêtre${String.fromCharCode(7)}prêt`)).toBe('prêt');
  });

  it('applique les retours chariot des barres de progression', () => {
    expect(cleanTerminalText('10 %\r50 %\r100 %\nfini')).toBe('100 %\nfini');
  });

  it('unifie les fins de ligne Windows sans y voir une réécriture', () => {
    expect(cleanTerminalText('un\r\ndeux\r\n')).toBe('un\ndeux\n');
  });
});

describe('parseShellResult', () => {
  it('sépare la sortie du code de sortie', () => {
    const content = [
      { type: 'text', text: 'erreur TS2322\r\n' },
      { type: 'text', text: 'Exit code: 2' },
    ];
    expect(parseShellResult(content, {})).toEqual({ output: 'erreur TS2322', exit: 2 });
  });

  it('préfère le code des métadonnées et tolère son absence', () => {
    expect(parseShellResult([{ type: 'text', text: 'ok' }], { exit: 0 })).toEqual({ output: 'ok', exit: 0 });
    expect(parseShellResult([{ type: 'text', text: 'en cours' }], { status: 'running' })).toEqual({ output: 'en cours', exit: null });
    expect(parseShellResult(undefined, undefined)).toEqual({ output: '', exit: null });
  });

  it('ne prend pas une ligne de la sortie pour le code de sortie', () => {
    const content = [{ type: 'text', text: 'Résultat\nExit code: 1 attendu par le test' }];
    expect(parseShellResult(content, { exit: 0 })).toEqual({ output: 'Résultat\nExit code: 1 attendu par le test', exit: 0 });
  });

  it('retire les lignes blanches de fin laissées par PowerShell, pas l’indentation du début', () => {
    const content = [{ type: 'text', text: '  indenté\r\n    + CategoryInfo : ParserError\r\n \r\n' }];
    expect(parseShellResult(content, { exit: 1 })).toEqual({ output: '  indenté\n    + CategoryInfo : ParserError', exit: 1 });
  });
});

describe('parseReadOutput', () => {
  it('lit les lignes numérotées d’un fichier', () => {
    const text = 'Read file C:\\projet\\src\\prix.ts, lines 3-5\n3: export const TAUX = 0.2;\n4: \n5:   return ht;';
    expect(parseReadOutput(text)).toEqual({
      kind: 'file',
      path: 'C:\\projet\\src\\prix.ts',
      lines: [
        { number: 3, text: 'export const TAUX = 0.2;' },
        { number: 4, text: '' },
        { number: 5, text: '  return ht;' },
      ],
      entries: [],
      truncated: false,
    });
  });

  it('repère la coupure annoncée par l’outil', () => {
    const text = 'Read file src/long.ts, lines 1-2\n1: a\n2: b\n\n[Output truncated. Continue reading with offset: 3]';
    const output = parseReadOutput(text);
    expect(output?.truncated).toBe(true);
    expect(output?.lines).toHaveLength(2);
  });

  it('liste les entrées d’un dossier', () => {
    const output = parseReadOutput('Read directory src, entries 1-3\nprix.ts\nstock.ts\ntests/\n');
    expect(output).toMatchObject({ kind: 'directory', path: 'src', entries: ['prix.ts', 'stock.ts', 'tests/'], lines: [] });
  });

  it('accepte un fichier vide et un décalage hors limites', () => {
    expect(parseReadOutput('Read file vide.txt, 0 lines')).toMatchObject({ kind: 'file', lines: [] });
    expect(parseReadOutput('Read file a.ts, 0 lines (offset 90 is past the end; the file has 12 lines)')).toMatchObject({ path: 'a.ts', lines: [] });
  });

  it('renonce quand le texte n’a pas la forme attendue', () => {
    expect(parseReadOutput('Image read successfully')).toBeNull();
    expect(parseReadOutput('Read file a.ts, lines 1-2\n1: a\nligne sans numéro')).toBeNull();
    expect(parseReadOutput('')).toBeNull();
  });
});

describe('parseGlobOutput', () => {
  it('rend un chemin par ligne', () => {
    expect(parseGlobOutput('C:\\projet\\src\\prix.ts\r\nC:\\projet\\src\\stock.ts\n')).toEqual({
      paths: ['C:\\projet\\src\\prix.ts', 'C:\\projet\\src\\stock.ts'],
      truncated: false,
    });
  });

  it('reconnaît l’absence de résultat et la liste coupée', () => {
    expect(parseGlobOutput('No files found')).toEqual({ paths: [], truncated: false });
    expect(parseGlobOutput('a.ts\nb.ts\n\n(Results are truncated: showing first 2 results. Use a more specific pattern.)')).toEqual({
      paths: ['a.ts', 'b.ts'],
      truncated: true,
    });
  });
});

describe('parseGrepOutput', () => {
  const text = [
    'Found 3 matches',
    'C:\\projet\\src\\prix.ts:',
    '  Line 4: export const TAUX = 0.2;',
    '  Line 18:   return ht * TAUX;',
    '',
    'C:\\projet\\src\\stock.ts:',
    '  Line 2: import { TAUX } from "./prix";',
  ].join('\n');

  it('regroupe les correspondances par fichier', () => {
    expect(parseGrepOutput(text)).toEqual({
      total: 3,
      truncated: false,
      files: [
        {
          path: 'C:\\projet\\src\\prix.ts',
          matches: [
            { line: 4, text: 'export const TAUX = 0.2;' },
            { line: 18, text: '  return ht * TAUX;' },
          ],
        },
        { path: 'C:\\projet\\src\\stock.ts', matches: [{ line: 2, text: 'import { TAUX } from "./prix";' }] },
      ],
    });
  });

  it('reconnaît l’absence de résultat et la liste coupée', () => {
    expect(parseGrepOutput('No matches found')).toEqual({ files: [], total: null, truncated: false });
    expect(parseGrepOutput(`${text}\n\n(Results are truncated: showing first 3 matches.)`).truncated).toBe(true);
  });

  it('ne prend pas une ligne trouvée finissant par « : » pour un fichier', () => {
    const output = parseGrepOutput('Found 1 match\nsrc/a.ts:\n  Line 9: switch (kind) { default:');
    expect(output.files).toHaveLength(1);
    expect(output.files[0]?.matches).toEqual([{ line: 9, text: 'switch (kind) { default:' }]);
  });
});

describe('parseWebResults', () => {
  it('lit titre, adresse, date et extrait de chaque résultat', () => {
    const text = [
      '## [Vitest [guide] officiel](https://vitest.dev/guide/)',
      'Published: 2026-01-12T00:00:00.000Z',
      '',
      'Un cadre de test rapide.',
      'Compatible avec Vite.',
      '',
      '## [Jest](https://jestjs.io/)',
      '',
      'Published: ceci est le début de l’extrait',
    ].join('\n');
    expect(parseWebResults(text)).toEqual([
      {
        title: 'Vitest [guide] officiel',
        url: 'https://vitest.dev/guide/',
        published: '2026-01-12T00:00:00.000Z',
        snippet: 'Un cadre de test rapide.\nCompatible avec Vite.',
      },
      { title: 'Jest', url: 'https://jestjs.io/', published: null, snippet: 'Published: ceci est le début de l’extrait' },
    ]);
  });

  it('rend une liste vide quand la recherche n’a rien donné', () => {
    expect(parseWebResults('No search results found. Please try a different query.')).toEqual([]);
  });
});

describe('tâches, sous-agents, questions', () => {
  it('lit la liste de tâches et ramène un statut inconnu à « à faire »', () => {
    const todos = [
      { content: 'Lire le code', status: 'completed' },
      { content: 'Écrire les tests', status: 'in_progress' },
      { content: 'Publier', status: 'bientôt' },
      { status: 'pending' },
      'pas une tâche',
    ];
    expect(parseTodos({ todos })).toEqual([
      { content: 'Lire le code', status: 'completed' },
      { content: 'Écrire les tests', status: 'in_progress' },
      { content: 'Publier', status: 'pending' },
    ]);
    expect(parseTodos({})).toEqual([]);
    expect(parseTodos(undefined)).toEqual([]);
  });

  it('retrouve la sous-conversation dans les métadonnées, les arguments ou le résultat', () => {
    expect(subagentSessionID({}, { sessionID: 'ses_meta' }, '')).toBe('ses_meta');
    expect(subagentSessionID({ sessionID: 'ses_input' }, {}, '')).toBe('ses_input');
    expect(subagentSessionID({}, {}, 'Terminé.\n(sessionID: ses_abc-123)')).toBe('ses_abc-123');
    expect(subagentSessionID({}, {}, 'Terminé.')).toBeUndefined();
  });

  it('associe chaque question à ses options et à sa réponse', () => {
    const input = {
      questions: [
        { header: 'Tests', question: 'Quel cadre ?', options: [{ label: 'Vitest', description: 'Rapide' }, { label: 'Jest' }, {}] },
        { question: 'Quelles cibles ?', options: [], multiple: true },
        { header: 'sans question' },
      ],
    };
    expect(parseQuestions(input, { answers: [['Vitest'], ['web', 'bureau', 3]] })).toEqual([
      {
        header: 'Tests',
        question: 'Quel cadre ?',
        options: [
          { label: 'Vitest', description: 'Rapide' },
          { label: 'Jest', description: null },
        ],
        multiple: false,
        answers: ['Vitest'],
      },
      { header: null, question: 'Quelles cibles ?', options: [], multiple: true, answers: ['web', 'bureau'] },
    ]);
    expect(parseQuestions(input, {})[0]?.answers).toEqual([]);
  });
});
