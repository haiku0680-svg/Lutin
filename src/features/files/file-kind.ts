/**
 * Nature d'un fichier d'après son nom : comment l'aperçu doit le montrer, quelle icône lui
 * donner dans l'arbre, comment le nommer. Le type MIME annoncé par le serveur n'est pas
 * fiable (`.ts` → vidéo, `.svg` → texte brut) : on ne s'appuie que sur le nom et le contenu.
 */
import { basename, extname } from '@/lib/path';

/** Façon dont l'aperçu traite un fichier. */
export type FileKind = 'text' | 'markdown' | 'image' | 'binary';

/** Famille d'icône d'une ligne de l'arbre. */
export type IconKind =
  | 'file'
  | 'code'
  | 'data'
  | 'config'
  | 'text'
  | 'image'
  | 'shell'
  | 'lock'
  | 'secret'
  | 'archive'
  | 'audio'
  | 'video'
  | 'font'
  | 'table'
  | 'binary';

const IMAGE_MIMES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

/**
 * Lecture d'une table indexée par extension. Une extension vient d'un nom de fichier
 * quelconque : `x.constructor` ne doit pas tomber sur les propriétés héritées d'`Object`.
 */
function own(table: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown']);

const ARCHIVE_EXTENSIONS = new Set(['zip', 'gz', 'tgz', 'tar', 'bz2', 'xz', 'zst', '7z', 'rar', 'jar', 'war', 'iso', 'dmg', 'msi', 'deb', 'rpm', 'apk', 'ipa', 'nupkg', 'crate', 'whl']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus', 'wma', 'mid', 'midi']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'mkv', 'mov', 'avi', 'webm', 'wmv', 'flv', 'mpg', 'mpeg']);
const FONT_EXTENSIONS = new Set(['ttf', 'otf', 'woff', 'woff2', 'eot']);
const OFFICE_EXTENSIONS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'epub']);
const RASTER_SOURCES = new Set(['psd', 'ai', 'sketch', 'fig', 'xcf', 'tif', 'tiff', 'heic', 'heif', 'raw', 'cur', 'icns']);
const COMPILED_EXTENSIONS = new Set(['exe', 'dll', 'so', 'dylib', 'bin', 'o', 'a', 'lib', 'obj', 'class', 'pyc', 'pyo', 'pyd', 'wasm', 'node', 'pdb', 'ilk', 'db', 'sqlite', 'sqlite3', 'lockb', 'dat', 'pack', 'idx']);

const TABLE_EXTENSIONS = new Set(['csv', 'tsv', 'xls', 'xlsx', 'ods']);
const DATA_EXTENSIONS = new Set(['json', 'jsonc', 'json5', 'jsonl', 'ndjson', 'geojson', 'xml', 'graphql', 'gql', 'proto', 'sql']);
const CONFIG_EXTENSIONS = new Set(['yaml', 'yml', 'toml', 'ini', 'conf', 'cfg', 'properties', 'plist', 'editorconfig']);
const TEXT_EXTENSIONS = new Set(['md', 'markdown', 'mdx', 'txt', 'rst', 'adoc', 'log', 'tex']);
const SHELL_EXTENSIONS = new Set(['sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'psd1', 'bat', 'cmd']);
const SECRET_EXTENSIONS = new Set(['pem', 'key', 'crt', 'cer', 'p12', 'pfx', 'pub', 'asc', 'gpg']);
const CODE_EXTENSIONS = new Set([
  'ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'astro', 'html', 'htm', 'css', 'scss', 'sass', 'less',
  'py', 'pyi', 'rb', 'php', 'java', 'kt', 'kts', 'scala', 'groovy', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'cs', 'fs',
  'swift', 'm', 'mm', 'dart', 'lua', 'pl', 'r', 'jl', 'ex', 'exs', 'erl', 'hs', 'ml', 'clj', 'zig', 'nim', 'v', 'sol', 'wat',
]);

const LOCK_NAMES = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'cargo.lock', 'composer.lock', 'gemfile.lock', 'poetry.lock', 'uv.lock', 'go.sum', 'flake.lock']);
const SHELL_NAMES = new Set(['makefile', 'dockerfile', 'justfile', 'procfile', 'rakefile', 'gemfile', 'brewfile']);
const TEXT_NAMES = new Set(['readme', 'license', 'licence', 'copying', 'notice', 'authors', 'contributors', 'changelog', 'todo']);

/** Comment l'aperçu doit aborder ce fichier, avant d'en avoir lu un octet. */
export function detectFileKind(path: string): FileKind {
  const extension = extname(path);
  if (own(IMAGE_MIMES, extension)) return 'image';
  if (MARKDOWN_EXTENSIONS.has(extension)) return 'markdown';
  if (basename(path).toLowerCase() === '.ds_store') return 'binary';
  const opaque =
    ARCHIVE_EXTENSIONS.has(extension) ||
    AUDIO_EXTENSIONS.has(extension) ||
    VIDEO_EXTENSIONS.has(extension) ||
    FONT_EXTENSIONS.has(extension) ||
    OFFICE_EXTENSIONS.has(extension) ||
    RASTER_SOURCES.has(extension) ||
    COMPILED_EXTENSIONS.has(extension);
  return opaque ? 'binary' : 'text';
}

/** Type MIME à donner au contenu d'une image pour que le navigateur accepte de l'afficher. */
export function imageMime(path: string): string {
  return own(IMAGE_MIMES, extname(path)) ?? 'application/octet-stream';
}

/** Une image vectorielle se lit aussi comme du texte : l'aperçu propose les deux. */
export function isVectorImage(path: string): boolean {
  return extname(path) === 'svg';
}

/** Icône d'un fichier dans l'arbre. */
export function iconKindFor(path: string): IconKind {
  const name = basename(path).toLowerCase();
  const extension = extname(path);
  if (LOCK_NAMES.has(name) || extension === 'lock') return 'lock';
  if (name === '.env' || name.startsWith('.env.') || SECRET_EXTENSIONS.has(extension)) return 'secret';
  if (SHELL_NAMES.has(name) || name.startsWith('dockerfile.') || SHELL_EXTENSIONS.has(extension)) return 'shell';
  if (own(IMAGE_MIMES, extension) || RASTER_SOURCES.has(extension)) return 'image';
  if (TABLE_EXTENSIONS.has(extension)) return 'table';
  if (ARCHIVE_EXTENSIONS.has(extension)) return 'archive';
  if (AUDIO_EXTENSIONS.has(extension)) return 'audio';
  if (VIDEO_EXTENSIONS.has(extension)) return 'video';
  if (FONT_EXTENSIONS.has(extension)) return 'font';
  if (COMPILED_EXTENSIONS.has(extension)) return 'binary';
  if (TEXT_EXTENSIONS.has(extension) || OFFICE_EXTENSIONS.has(extension)) return 'text';
  if (extension === '' && TEXT_NAMES.has(name)) return 'text';
  if (DATA_EXTENSIONS.has(extension)) return 'data';
  // Les fichiers pointés sans extension (`.gitignore`, `.npmrc`) règlent presque tous un outil.
  if (CONFIG_EXTENSIONS.has(extension) || (extension === '' && name.startsWith('.')) || /rc$/.test(name)) return 'config';
  if (/\.config\.[a-z]+$/.test(name)) return 'config';
  if (CODE_EXTENSIONS.has(extension)) return 'code';
  return 'file';
}

const TYPE_LABELS: Readonly<Record<string, string>> = {
  ts: 'TypeScript',
  mts: 'TypeScript',
  cts: 'TypeScript',
  tsx: 'TypeScript JSX',
  js: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  jsx: 'JavaScript JSX',
  json: 'JSON',
  jsonc: 'JSON',
  json5: 'JSON',
  md: 'Markdown',
  markdown: 'Markdown',
  mdx: 'MDX',
  html: 'HTML',
  htm: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  less: 'Less',
  vue: 'Vue',
  svelte: 'Svelte',
  py: 'Python',
  rb: 'Ruby',
  php: 'PHP',
  java: 'Java',
  kt: 'Kotlin',
  go: 'Go',
  rs: 'Rust',
  c: 'C',
  h: 'C',
  cpp: 'C++',
  hpp: 'C++',
  cs: 'C#',
  swift: 'Swift',
  lua: 'Lua',
  sql: 'SQL',
  sh: 'Shell',
  bash: 'Shell',
  zsh: 'Shell',
  ps1: 'PowerShell',
  psm1: 'PowerShell',
  bat: 'Batch',
  cmd: 'Batch',
  yaml: 'YAML',
  yml: 'YAML',
  toml: 'TOML',
  ini: 'INI',
  xml: 'XML',
  csv: 'CSV',
  txt: 'Texte',
  log: 'Journal',
  svg: 'Image SVG',
  png: 'Image PNG',
  jpg: 'Image JPEG',
  jpeg: 'Image JPEG',
  gif: 'Image GIF',
  webp: 'Image WebP',
  avif: 'Image AVIF',
  bmp: 'Image BMP',
  ico: 'Icône',
  pdf: 'Document PDF',
  zip: 'Archive ZIP',
  wasm: 'WebAssembly',
  exe: 'Exécutable',
  dll: 'Bibliothèque',
};

/** Nom lisible du type de fichier, pour le pied de l'aperçu et la fiche d'information. */
export function describeFileType(path: string): string {
  const name = basename(path).toLowerCase();
  const extension = extname(path);
  if (SHELL_NAMES.has(name)) return name.charAt(0).toUpperCase() + name.slice(1);
  const known = own(TYPE_LABELS, extension);
  if (known) return known;
  if (ARCHIVE_EXTENSIONS.has(extension)) return `Archive ${extension.toUpperCase()}`;
  if (AUDIO_EXTENSIONS.has(extension)) return `Audio ${extension.toUpperCase()}`;
  if (VIDEO_EXTENSIONS.has(extension)) return `Vidéo ${extension.toUpperCase()}`;
  if (FONT_EXTENSIONS.has(extension)) return `Police ${extension.toUpperCase()}`;
  return extension ? `Fichier ${extension.toUpperCase()}` : 'Fichier';
}

/** Nombre de caractères examinés pour juger si un contenu est du texte. */
const SNIFF_LENGTH = 8000;
/** Part de caractères illisibles au-delà de laquelle le contenu n'est plus du texte. */
const GARBAGE_RATIO = 0.1;

/**
 * Le texte décodé ressemble-t-il à du binaire ? Un octet nul le trahit à coup sûr ; sinon
 * on compte les caractères de remplacement (octets hors UTF-8) et de contrôle. Le seuil
 * laisse passer un texte accentué enregistré dans un vieil encodage.
 */
export function looksBinary(text: string): boolean {
  const sample = text.length > SNIFF_LENGTH ? text.slice(0, SNIFF_LENGTH) : text;
  if (sample.length === 0) return false;
  let garbage = 0;
  for (let index = 0; index < sample.length; index += 1) {
    const code = sample.charCodeAt(index);
    if (code === 0) return true;
    const control = code < 32 && code !== 9 && code !== 10 && code !== 12 && code !== 13 && code !== 27;
    if (control || code === 0xfffd) garbage += 1;
  }
  return garbage / sample.length > GARBAGE_RATIO;
}
