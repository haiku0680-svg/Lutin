import { describe, expect, it } from 'vitest';
import { linkToPath, safeExternalUrl } from '@/lib/links';

describe('safeExternalUrl', () => {
  it('laisse passer le web et le courriel', () => {
    expect(safeExternalUrl('https://opencode.ai/docs')).toBe('https://opencode.ai/docs');
    expect(safeExternalUrl('http://exemple.fr/a?b=1#c')).toBe('http://exemple.fr/a?b=1#c');
    expect(safeExternalUrl('mailto:equipe@exemple.fr')).toBe('mailto:equipe@exemple.fr');
  });

  it('normalise ce que le backend refuserait sous sa forme brute', () => {
    // La portée Tauri est sensible à la casse et exige « // » : ces deux formes échouaient.
    expect(safeExternalUrl('HTTPS://Exemple.FR/Page')).toBe('https://exemple.fr/Page');
    expect(safeExternalUrl('http:exemple.fr')).toBe('http://exemple.fr/');
    expect(safeExternalUrl('  https://exemple.fr  ')).toBe('https://exemple.fr/');
  });

  it('refuse les schémas qui exécutent ou ouvrent autre chose qu’une page', () => {
    for (const url of ['javascript:alert(1)', 'file:///C:/Windows/system32', 'ms-settings:privacy', 'data:text/html,x', 'vbscript:x', 'tel:112']) {
      expect(safeExternalUrl(url)).toBeNull();
    }
  });

  it('refuse ce qui n’est pas une URL absolue', () => {
    for (const url of ['', 'docs/guide.md', '#ancre', 'C:\\projet\\a.ts', 'https://', 'http://[']) {
      expect(safeExternalUrl(url)).toBeNull();
    }
  });
});

describe('linkToPath', () => {
  it('décode les caractères échappés d’un lien relatif', () => {
    expect(linkToPath('docs/mon%20fichier.md')).toBe('docs/mon fichier.md');
    expect(linkToPath('src/%C3%A9t%C3%A9.ts')).toBe('src/été.ts');
  });

  it('retire le fragment, qui ne fait pas partie du chemin', () => {
    expect(linkToPath('README.md#installation')).toBe('README.md');
  });

  it('rend tel quel un lien mal encodé au lieu de lever', () => {
    expect(linkToPath('rapport-100%.md')).toBe('rapport-100%.md');
    expect(linkToPath('%E0%A4%A')).toBe('%E0%A4%A');
  });
});
