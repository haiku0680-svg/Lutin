/** HTML des lignes d'un bloc : coloration par côté, surlignage fin, lignes démesurées. */
import { describe, expect, it } from 'vitest';
import { MAX_LINE_LENGTH, renderHunkLines } from '@/features/diff/line-html';
import { parsePatch, type PatchHunk } from '@/features/diff/patch';

function hunkOf(...body: string[]): PatchHunk {
  const oldLines = body.filter((line) => !line.startsWith('+')).length;
  const newLines = body.filter((line) => !line.startsWith('-')).length;
  const patch = ['--- a/a.ts', '+++ b/a.ts', `@@ -1,${oldLines} +1,${newLines} @@`, ...body, ''].join('\n');
  const hunk = parsePatch(patch).hunks[0];
  if (!hunk) throw new Error('patch de test sans bloc');
  return hunk;
}

/** Texte lu à l'écran : le HTML sans ses balises, entités décodées. */
const textOf = (html: string): string =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&');

describe('renderHunkLines', () => {
  it('échappe le texte quand le langage est inconnu', () => {
    const { html } = renderHunkLines(hunkOf(' si a < b && c > d', '+<script>alert("x")</script>'), undefined);
    expect(html).toEqual(['si a &lt; b &amp;&amp; c &gt; d', '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;']);
  });

  it('colore selon le langage sans changer le texte', () => {
    const hunk = hunkOf(' const taux = 0.2;', "+export const libelle = 'TVA <réduite>';");
    const { html } = renderHunkLines(hunk, 'typescript');
    expect(html[0]).toContain('<span class="hljs-keyword">const</span>');
    expect(html[1]).toContain('hljs-string');
    expect(html.map(textOf)).toEqual(hunk.lines.map((line) => line.text));
  });

  it('garde la couleur d’un commentaire ouvert plusieurs lignes plus haut', () => {
    const { html } = renderHunkLines(hunkOf(' /*', '+ * ligne ajoutée au milieu du commentaire', '  */', ' const a = 1;'), 'typescript');
    expect(html[1]).toMatch(/^<span class="hljs-comment">.*<\/span>$/);
    expect(html[3]).toContain('hljs-keyword');
  });

  it('colore une ligne supprimée d’après l’ancien fichier', () => {
    // Côté ancien, la ligne est dans un commentaire ; côté nouveau, le commentaire a disparu.
    const { html } = renderHunkLines(hunkOf('-/*', '- const a = 1;', '-*/', '+const b = 2;'), 'typescript');
    expect(html[1]).toMatch(/^<span class="hljs-comment">/);
    expect(html[3]).toContain('<span class="hljs-keyword">const</span>');
  });

  it('surligne ce qui change entre une ligne supprimée et sa remplaçante', () => {
    const hunk = hunkOf('-    return brut;', '+    return appliquerRemise(brut);');
    const { html } = renderHunkLines(hunk, undefined);
    expect(html[0]).toBe('    return brut;');
    expect(html[1]).toBe('    return <mark class="diff-word">appliquerRemise(</mark>brut<mark class="diff-word">)</mark>;');
  });

  it('surligne par-dessus la coloration sans abîmer le texte', () => {
    const hunk = hunkOf("-const libelle = 'TVA';", "+const libelle = 'TVA réduite';");
    const { html } = renderHunkLines(hunk, 'typescript');
    expect(html[1]).toContain('<mark class="diff-word">');
    expect(html.map(textOf)).toEqual(["const libelle = 'TVA';", "const libelle = 'TVA réduite';"]);
  });

  it('ne surligne pas deux lignes sans rapport', () => {
    const { html } = renderHunkLines(hunkOf('-const prix = lire(catalogue);', '+if (!panier.vide) vider();'), undefined);
    expect(html.join('')).not.toContain('<mark');
  });

  it('ne surligne pas une ligne ajoutée sans ligne supprimée devant elle', () => {
    const { html } = renderHunkLines(hunkOf(' const a = 1;', '+const a = 2;', '-const a = 3;'), undefined);
    expect(html.join('')).not.toContain('<mark');
  });

  it('coupe les lignes démesurées et le signale', () => {
    const long = 'x'.repeat(MAX_LINE_LENGTH + 500);
    const { html, clipped } = renderHunkLines(hunkOf(' courte', `+${long}`), undefined);
    expect(clipped).toEqual([false, true]);
    expect(html[1]).toHaveLength(MAX_LINE_LENGTH);
  });

  it('ne coupe pas au milieu d’un caractère codé sur deux unités', () => {
    const long = `${'x'.repeat(MAX_LINE_LENGTH - 1)}\u{1F600}suite`;
    const { html, clipped } = renderHunkLines(hunkOf(`+${long}`), undefined);
    expect(clipped).toEqual([true]);
    expect(html[0]).toBe('x'.repeat(MAX_LINE_LENGTH - 1));
  });

  it('rend un bloc vide sans erreur', () => {
    const hunk: PatchHunk = { oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, section: '', lines: [], incomplete: true };
    expect(renderHunkLines(hunk, 'typescript')).toEqual({ html: [], clipped: [] });
  });
});
