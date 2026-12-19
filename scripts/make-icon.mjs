// Dessine l'icône source de Lutin (`src-tauri/app-icon.png`, 1024×1024, RGBA).
//
// Node pur, sans dépendance : l'icône est du pixel art, donc quelques rectangles et un
// encodeur PNG d'une trentaine de lignes suffisent. `tauri icon` décline ensuite ce fichier
// dans tous les formats attendus par le bundle (voir le script npm `icons`).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const SIZE = 1024;

// 1024 / 64 = 16 : à 16×16, chaque pixel de mascotte tombe pile sur un pixel d'écran.
const MASCOT_PIXEL = 64;

// Les marches des coins ont la taille d'un pixel de mascotte pour rester nettes aux petites
// tailles. Retrait de chaque rangée (en marches) depuis le bord : le profil 2-1 est le coin
// arrondi le plus courant du pixel art, symétrique par rapport à la diagonale, et il laisse
// au carré son allure de carré (un profil plus ample tire vers l'octogone).
const CORNER_STEP = MASCOT_PIXEL;
const CORNER_INSETS = [2, 1];

// Liseré intérieur : assez fin pour ne pas concurrencer la mascotte, assez clair pour
// détacher le carré sombre d'une barre des tâches sombre.
const BORDER_WIDTH = 16;

const COLORS = {
  background: '#0b0b0f',
  border: '#23232e',
};

const MASCOT_COLORS = {
  H: '#a593ff', // chapeau
  S: '#cfc4ff', // reflet du chapeau
  B: '#c5f53d', // corps
  E: '#0b0b0f', // œil
};

const MASCOT = [
  '......HH...',
  '.....HH....',
  '....HHH....',
  '...HSHHH...',
  '..HHHHHHH..',
  '.HHHHHHHHH.',
  '..BBBBBBB..',
  '.BBEBBBEBB.',
  '.BBEBBBEBB.',
  '.BBBBBBBBB.',
  '..BBBBBBB..',
  '..BB...BB..',
];

function parseHex(hex) {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) throw new Error(`Couleur invalide : ${hex}`);
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

/** Vrai si le pixel est dans le carré aux coins en escalier. */
function insideFrame(x, y) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return false;
  // Les quatre coins sont identiques : on raisonne en distance au bord le plus proche.
  const fromSide = Math.min(x, SIZE - 1 - x);
  const fromTop = Math.min(y, SIZE - 1 - y);
  const inset = CORNER_INSETS[Math.floor(fromTop / CORNER_STEP)] ?? 0;
  return fromSide >= inset * CORNER_STEP;
}

/** Vrai si le pixel est à moins de `BORDER_WIDTH` du contour, diagonales comprises. */
function onBorder(x, y) {
  for (const dy of [-BORDER_WIDTH, 0, BORDER_WIDTH]) {
    for (const dx of [-BORDER_WIDTH, 0, BORDER_WIDTH]) {
      if (!insideFrame(x + dx, y + dy)) return true;
    }
  }
  return false;
}

function drawIcon() {
  const pixels = Buffer.alloc(SIZE * SIZE * 4); // tout transparent au départ
  const put = (x, y, [r, g, b]) => {
    const offset = (y * SIZE + x) * 4;
    pixels[offset] = r;
    pixels[offset + 1] = g;
    pixels[offset + 2] = b;
    pixels[offset + 3] = 0xff;
  };

  const background = parseHex(COLORS.background);
  const border = parseHex(COLORS.border);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      if (insideFrame(x, y)) put(x, y, onBorder(x, y) ? border : background);
    }
  }

  const columns = MASCOT[0].length;
  const left = (SIZE - columns * MASCOT_PIXEL) / 2;
  const top = (SIZE - MASCOT.length * MASCOT_PIXEL) / 2;
  MASCOT.forEach((row, rowIndex) => {
    if (row.length !== columns) {
      throw new Error(`Ligne ${rowIndex} de la mascotte : ${row.length} colonnes au lieu de ${columns}`);
    }
    [...row].forEach((cell, columnIndex) => {
      if (cell === '.') return;
      const hex = MASCOT_COLORS[cell];
      if (!hex) throw new Error(`Symbole inconnu dans la mascotte : « ${cell} »`);
      const color = parseHex(hex);
      for (let dy = 0; dy < MASCOT_PIXEL; dy += 1) {
        for (let dx = 0; dx < MASCOT_PIXEL; dx += 1) {
          put(left + columnIndex * MASCOT_PIXEL + dx, top + rowIndex * MASCOT_PIXEL + dy, color);
        }
      }
    });
  });

  return pixels;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

function encodePng(pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header[8] = 8; // 8 bits par canal
  header[9] = 6; // RGBA
  // Octets 10 à 12 : compression, filtre et entrelacement, tous à 0 (seules valeurs utiles ici).

  // Chaque ligne est précédée de son type de filtre ; 0 (aucun) suffit pour des aplats.
  const stride = SIZE * 4;
  const scanlines = Buffer.alloc((stride + 1) * SIZE);
  for (let y = 0; y < SIZE; y += 1) {
    pixels.copy(scanlines, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(scanlines, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const output = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src-tauri', 'app-icon.png');
mkdirSync(dirname(output), { recursive: true });
const png = encodePng(drawIcon());
writeFileSync(output, png);
console.log(`Icône écrite : ${output} (${SIZE}×${SIZE}, ${png.length} octets)`);
