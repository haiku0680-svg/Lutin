/** Surlignage fin : comparaison de deux lignes au mot près, et appariement des lignes d'un bloc. */
import { describe, expect, it } from 'vitest';
import { diffWords, pairChangedLines } from '@/features/diff/word-diff';

/** Texte couvert par les portions, pour des attentes lisibles. */
const pick = (text: string, ranges: { start: number; end: number }[]): string[] =>
  ranges.map((range) => text.slice(range.start, range.end));

describe('diffWords', () => {
  it('ne surligne rien entre deux lignes identiques', () => {
    expect(diffWords('const a = 1;', 'const a = 1;')).toBeNull();
  });

  it('isole le mot remplacé', () => {
    const oldText = 'const taux = 0.2;';
    const newText = 'const taux = 0.055;';
    const words = diffWords(oldText, newText);
    expect(words).not.toBeNull();
    expect(pick(oldText, words?.removed ?? [])).toEqual(['2']);
    expect(pick(newText, words?.added ?? [])).toEqual(['055']);
  });

  it('ne marque que l’ajout quand la ligne est enrichie', () => {
    const oldText = '    return brut;';
    const newText = '    return appliquerRemise(brut);';
    const words = diffWords(oldText, newText);
    expect(words?.removed).toEqual([]);
    expect(words?.added).toEqual([
      { start: 11, end: 27 },
      { start: 31, end: 32 },
    ]);
    expect(pick(newText, words?.added ?? [])).toEqual(['appliquerRemise(', ')']);
  });

  it('ne marque que le retrait quand la ligne est allégée', () => {
    const oldText = 'ajouter(produit, quantite, remise);';
    const newText = 'ajouter(produit, quantite);';
    const words = diffWords(oldText, newText);
    expect(pick(oldText, words?.removed ?? [])).toEqual([', remise']);
    expect(words?.added).toEqual([]);
  });

  it('réunit les mots modifiés que seul un blanc sépare', () => {
    const oldText = 'const total = prix * quantite;';
    const newText = 'const total = tarif + remise;';
    const words = diffWords(oldText, newText);
    expect(words?.removed).toEqual([{ start: 14, end: 29 }]);
    expect(words?.added).toEqual([{ start: 14, end: 28 }]);
  });

  it('garde séparées deux modifications éloignées', () => {
    const oldText = 'let total = calculer(panier, remise);';
    const newText = 'const total = calculer(panier, taxe);';
    const words = diffWords(oldText, newText);
    expect(pick(oldText, words?.removed ?? [])).toEqual(['let', 'remise']);
    expect(pick(newText, words?.added ?? [])).toEqual(['const', 'taxe']);
  });

  it('montre un changement d’indentation', () => {
    const words = diffWords('  total();', '      total();');
    expect(words?.removed).toEqual([{ start: 0, end: 2 }]);
    expect(words?.added).toEqual([{ start: 0, end: 6 }]);
  });

  it('montre un blanc final supprimé', () => {
    const words = diffWords('total();  ', 'total();');
    expect(words?.removed).toEqual([{ start: 8, end: 10 }]);
    expect(words?.added).toEqual([]);
  });

  it('renonce quand la ligne a été réécrite', () => {
    expect(diffWords('const prix = lire(catalogue);', 'if (!panier.vide) vider();')).toBeNull();
  });

  it('renonce quand seule la ponctuation est commune', () => {
    expect(diffWords('charger(fichier);', 'vider(panier);')).toBeNull();
  });

  it('renonce face à une ligne vide', () => {
    expect(diffWords('', 'const a = 1;')).toBeNull();
    expect(diffWords('const a = 1;', '   ')).toBeNull();
  });

  it('renonce sur les lignes démesurées', () => {
    const long = `const donnees = "${'a'.repeat(1300)}";`;
    expect(diffWords(long, `${long} // fin`)).toBeNull();
  });

  it('traite les lettres accentuées comme des lettres', () => {
    const oldText = 'const libellé = "crème";';
    const newText = 'const libellé = "café";';
    const words = diffWords(oldText, newText);
    expect(pick(oldText, words?.removed ?? [])).toEqual(['crème']);
    expect(pick(newText, words?.added ?? [])).toEqual(['café']);
  });

  it('ne coupe jamais un caractère codé sur deux unités', () => {
    const oldText = 'const humeur = "\u{1F600}";';
    const newText = 'const humeur = "\u{1F634}";';
    const words = diffWords(oldText, newText);
    expect(pick(oldText, words?.removed ?? [])).toEqual(['\u{1F600}']);
    expect(pick(newText, words?.added ?? [])).toEqual(['\u{1F634}']);
  });

  it('reste juste sur deux longues lignes proches', () => {
    const base = Array.from({ length: 100 }, (_, index) => `champ${index}`);
    const oldText = base.join(', ');
    const newText = [...base.slice(0, 50), 'intrus', ...base.slice(50)].join(', ');
    const words = diffWords(oldText, newText);
    expect(words?.removed).toEqual([]);
    expect(pick(newText, words?.added ?? [])).toEqual(['intrus, ']);
  });
});

describe('pairChangedLines', () => {
  it('ne rend rien si un des côtés est vide', () => {
    expect(pairChangedLines([], ['a'])).toEqual([]);
    expect(pairChangedLines(['a'], [])).toEqual([]);
  });

  it('apparie d’office une ligne seule à sa remplaçante', () => {
    expect(pairChangedLines(['return brut;'], ['tout autre chose'])).toEqual([[0, 0]]);
  });

  it('apparie ligne à ligne un bloc retouché', () => {
    const removed = ['const a = lire(1);', 'const b = lire(2);', 'return a + b;'];
    const added = ['const a = lire(10);', 'const b = lire(20);', 'return a * b;'];
    expect(pairChangedLines(removed, added)).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
    ]);
  });

  it('saute une ligne insérée au début du bloc', () => {
    const removed = ['const prix = lire(catalogue, produit);', 'return prix * quantite;'];
    const added = ['verifier(quantite);', 'const prix = lire(catalogue, produit, date);', 'return prix * quantite * taux;'];
    expect(pairChangedLines(removed, added)).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });

  it('saute une ligne supprimée au milieu du bloc', () => {
    const removed = ['ouvrir(tiroir);', 'compter(pieces, billets);', 'fermer(tiroir);'];
    const added = ['ouvrir(tiroir, cle);', 'fermer(tiroir, cle);'];
    expect(pairChangedLines(removed, added)).toEqual([
      [0, 0],
      [2, 1],
    ]);
  });

  it('laisse seules les lignes sans équivalent', () => {
    const removed = ['const prix = lire(catalogue);', 'afficher(prix);'];
    const added = ['if (!panier.vide) vider();', 'journal.ecrire("fin");', 'quitter(0);'];
    expect(pairChangedLines(removed, added)).toEqual([]);
  });

  it('aligne ligne à ligne un très gros bloc de même taille, et renonce sinon', () => {
    const removed = Array.from({ length: 80 }, (_, index) => `ancienne(${index});`);
    const added = Array.from({ length: 80 }, (_, index) => `nouvelle(${index});`);
    const pairs = pairChangedLines(removed, added);
    expect(pairs).toHaveLength(80);
    expect(pairs[79]).toEqual([79, 79]);
    expect(pairChangedLines(removed, added.slice(0, 60))).toEqual([]);
  });
});
