/** Pose du surlignage fin dans une ligne de HTML coloré. */
import { describe, expect, it } from 'vitest';
import { markRanges } from '@/features/diff/mark-html';

const mark = (html: string, ...ranges: [number, number][]): string =>
  markRanges(
    html,
    ranges.map(([start, end]) => ({ start, end })),
    'm',
  );

describe('markRanges', () => {
  it('rend le HTML tel quel sans portion à marquer', () => {
    expect(mark('<span class="hljs-keyword">const</span> a')).toBe('<span class="hljs-keyword">const</span> a');
  });

  it('marque une portion de texte brut', () => {
    expect(mark('abcdef', [1, 3])).toBe('a<mark class="m">bc</mark>def');
  });

  it('marque jusqu’à la fin de la ligne', () => {
    expect(mark('abcdef', [4, 6])).toBe('abcd<mark class="m">ef</mark>');
    expect(mark('abcdef', [4, 99])).toBe('abcd<mark class="m">ef</mark>');
  });

  it('marque plusieurs portions', () => {
    expect(mark('abcdef', [0, 1], [3, 5])).toBe('<mark class="m">a</mark>bc<mark class="m">de</mark>f');
  });

  it('réunit deux portions qui se touchent', () => {
    expect(mark('abcdef', [1, 2], [2, 4])).toBe('a<mark class="m">bcd</mark>ef');
  });

  it('compte une entité pour un seul caractère', () => {
    expect(mark('a &lt; b &amp;&amp; c', [2, 3])).toBe('a <mark class="m">&lt;</mark> b &amp;&amp; c');
    expect(mark('a &lt; b &amp;&amp; c', [6, 8])).toBe('a &lt; b <mark class="m">&amp;&amp;</mark> c');
    expect(mark('dire(&#x27;oui&#x27;)', [6, 9])).toBe('dire(&#x27;<mark class="m">oui</mark>&#x27;)');
  });

  it('prend tel quel un « & » qui n’ouvre pas une entité', () => {
    expect(mark('a & b; c', [4, 5])).toBe('a & <mark class="m">b</mark>; c');
  });

  it('ne compte pas les balises dans les positions', () => {
    expect(mark('<span class="hljs-keyword">const</span> total', [6, 11])).toBe(
      '<span class="hljs-keyword">const</span> <mark class="m">total</mark>',
    );
  });

  it('referme la marque avant une balise et la rouvre après', () => {
    expect(mark('<span class="hljs-keyword">const</span> a', [3, 7])).toBe(
      '<span class="hljs-keyword">con<mark class="m">st</mark></span><mark class="m"> a</mark>',
    );
  });

  it('traverse des balises imbriquées sans les croiser', () => {
    const html = '<span class="hljs-string">&quot;a<span class="hljs-subst">${b}</span>c&quot;</span>';
    expect(mark(html, [1, 7])).toBe(
      '<span class="hljs-string">&quot;<mark class="m">a</mark><span class="hljs-subst"><mark class="m">${b}</mark></span><mark class="m">c</mark>&quot;</span>',
    );
  });

  it('ne laisse pas de marque vide autour d’une balise', () => {
    expect(mark('ab<span class="x">cd</span>ef', [0, 2])).toBe('<mark class="m">ab</mark><span class="x">cd</span>ef');
  });
});
