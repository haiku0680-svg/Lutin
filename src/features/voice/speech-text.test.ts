import { describe, expect, it } from 'vitest';
import {
  abbreviateLocations,
  CODE_BLOCK_PLACEHOLDER,
  cleanForSpeech,
  pathTail,
  speechBlocks,
  speechChunks,
  splitSentences,
  stripInline,
  urlHost,
} from '@/features/voice/speech-text';

describe('mise en forme en ligne', () => {
  it('retire gras, italique et barré', () => {
    expect(stripInline('Un **mot** en *italique* et ~~barré~~.')).toBe('Un mot en italique et barré.');
    expect(stripInline('Un __gras__ et un _souligné_.')).toBe('Un gras et un souligné.');
  });

  it('garde les tirets bas à l’intérieur des identifiants', () => {
    expect(stripInline('La variable nom_de_fichier_long change.')).toBe('La variable nom_de_fichier_long change.');
  });

  it('réduit un lien à son texte et une image à sa description', () => {
    expect(stripInline('Voir [la doc](https://exemple.fr/doc) ici.')).toBe('Voir la doc ici.');
    expect(stripInline('![Schéma du flux](img.png)')).toBe('Schéma du flux');
    expect(stripInline('![](img.png)')).toBe('(image)');
  });

  it('lit le code en ligne court tel quel et résume le long', () => {
    expect(stripInline('Lancez `npm test`.')).toBe('Lancez npm test.');
    expect(stripInline(`Collez \`${'x'.repeat(60)}\`.`)).toBe('Collez (code).');
  });

  it('ne laisse ni dièse, ni astérisque, ni barre de tableau, ni balise HTML', () => {
    expect(stripInline('a * b # c | d <br/> e')).not.toMatch(/[*#|<>]/);
  });

  it('honore les échappements Markdown', () => {
    expect(stripInline('Trois \\* étoiles')).not.toContain('\\');
  });
});

describe('URL et chemins', () => {
  it('réduit une URL à son domaine', () => {
    expect(urlHost('https://www.github.com/sst/opencode/issues/12')).toBe('github.com');
    expect(urlHost('www.exemple.fr/page')).toBe('exemple.fr');
    expect(abbreviateLocations('Voir https://docs.exemple.fr/a/b?c=1.')).toBe('Voir lien vers docs.exemple.fr.');
  });

  it('réduit un chemin long à son dernier élément', () => {
    expect(pathTail('C:\\Users\\moi\\projet\\src\\app.tsx')).toBe('app.tsx');
    expect(abbreviateLocations('J’ai modifié src/features/voice/speech-text.ts hier.')).toBe(
      'J’ai modifié speech-text.ts hier.',
    );
    expect(abbreviateLocations('Ouvrez C:\\Users\\moi\\projet\\notes.md')).toBe('Ouvrez notes.md');
  });

  it('laisse les chemins courts, les « et/ou » et les dates', () => {
    expect(abbreviateLocations('Voir src/app.tsx et/ou le reste.')).toBe('Voir src/app.tsx et/ou le reste.');
    expect(abbreviateLocations('Le 03/12/2026.')).toBe('Le 03/12/2026.');
  });
});

describe('blocs Markdown', () => {
  it('lit les titres sans dièse, comme des phrases', () => {
    expect(speechBlocks('# Résumé\nTout va bien')).toEqual(['Résumé.', 'Tout va bien.']);
    expect(speechBlocks('## Étapes ##')).toEqual(['Étapes.']);
  });

  it('remplace les blocs de code par une mention', () => {
    const markdown = 'Voici le correctif :\n\n```ts\nconst a = 1;\n# pas un titre\n```\n\nC’est tout.';
    expect(speechBlocks(markdown)).toEqual(['Voici le correctif :', CODE_BLOCK_PLACEHOLDER, 'C’est tout.']);
  });

  it('n’annonce qu’une fois deux blocs de code consécutifs', () => {
    const markdown = '```\na\n```\n```\nb\n```';
    expect(speechBlocks(markdown)).toEqual([CODE_BLOCK_PLACEHOLDER]);
  });

  it('ignore une barrière plus courte à l’intérieur d’un bloc', () => {
    const markdown = '````md\n```\ncode\n```\n````\nFin';
    expect(speechBlocks(markdown)).toEqual([CODE_BLOCK_PLACEHOLDER, 'Fin.']);
  });

  it('fait de chaque élément de liste une phrase', () => {
    expect(speechBlocks('- premier\n- second\n1. troisième\n- [x] fait')).toEqual([
      'premier.',
      'second.',
      'troisième.',
      'fait.',
    ]);
  });

  it('lit les tableaux ligne par ligne, sans la ligne de séparation', () => {
    expect(speechBlocks('| Nom | Rôle |\n|---|:---:|\n| a | b |')).toEqual(['Nom, Rôle.', 'a, b.']);
  });

  it('retire citations et filets', () => {
    expect(speechBlocks('> Une citation\n\n---\n\nSuite')).toEqual(['Une citation.', 'Suite.']);
  });

  it('accepte les fins de ligne Windows', () => {
    expect(speechBlocks('Ligne un\r\n\r\nLigne deux')).toEqual(['Ligne un.', 'Ligne deux.']);
  });

  it('ne garde aucune syntaxe dans le texte complet', () => {
    const text = cleanForSpeech('# Titre\n\n**Gras**, [lien](https://a.b/c), `x`\n\n```\ncode\n```');
    expect(text).toBe('Titre. Gras, lien, x. (bloc de code)');
  });

  it('renvoie une liste vide pour un texte vide ou blanc', () => {
    expect(speechBlocks('')).toEqual([]);
    expect(speechBlocks('  \n\n ')).toEqual([]);
  });
});

describe('découpage', () => {
  it('coupe en phrases après la ponctuation finale', () => {
    expect(splitSentences('Bonjour. Ça va ? Oui ! Bien : parfait')).toEqual([
      'Bonjour.',
      'Ça va ?',
      'Oui !',
      'Bien :',
      'parfait',
    ]);
  });

  it('regroupe les phrases courtes d’un même paragraphe', () => {
    expect(speechChunks('Un. Deux. Trois.')).toEqual(['Un. Deux. Trois.']);
  });

  it('ne mélange pas deux paragraphes dans un même morceau', () => {
    expect(speechChunks('Premier.\n\nSecond.')).toEqual(['Premier.', 'Second.']);
  });

  it('respecte la taille maximale', () => {
    const sentence = 'Cette phrase compte une petite quarantaine de lettres.';
    const chunks = speechChunks(Array.from({ length: 12 }, () => sentence).join(' '), 120);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(120);
    expect(chunks.join(' ')).toBe(Array.from({ length: 12 }, () => sentence).join(' '));
  });

  it('coupe une phrase trop longue aux virgules, puis aux espaces', () => {
    const long = Array.from({ length: 30 }, (_, index) => `élément ${index}`).join(', ');
    const chunks = speechChunks(long, 80);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(80);
    expect(chunks.join(' ').replace(/\s+/g, ' ')).toContain('élément 29');
  });

  it('coupe net un mot plus long que la limite', () => {
    const chunks = speechChunks('a'.repeat(100), 40);
    expect(chunks.every((chunk) => chunk.length <= 40)).toBe(true);
    expect(chunks.join('')).toBe(`${'a'.repeat(100)}.`);
  });
});
