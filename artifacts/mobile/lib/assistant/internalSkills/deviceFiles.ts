/**
 * Device sandbox file listing/reading for the file_management internal skill,
 * plus document-picker import into the same app-private sandbox.
 * Bounded and restricted to the sandbox root.
 */
import { sandboxUri, validateRelativePath, type SandboxFs } from './sandbox';

const MAX_LIST_ENTRIES = 200;
const MAX_READ_BYTES = 512 * 1024;
const MAX_READ_CHARS = 100_000;
const MAX_TEXT_PREVIEW_BYTES = 256 * 1024;
const MAX_IMPORT_BYTES = 512 * 1024;
const DEFAULT_IMPORT_DIRECTORY = 'imports';
const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'csv', 'json', 'log', 'xml', 'html', 'htm', 'yaml', 'yml', 'js', 'ts', 'css',
]);
const TEXT_MIME_TYPES = new Set([
  'application/json', 'application/xml', 'application/javascript', 'application/x-yaml', 'image/svg+xml',
]);

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(max, Math.max(min, parsed));
}

export async function listDeviceFiles(
  args: Record<string, unknown>,
  fs: SandboxFs,
): Promise<string> {
  const relative = validateRelativePath(args.path ?? '', { allowEmpty: true });
  const baseUri = sandboxUri(fs, 'files', relative);
  const dirUri = baseUri.endsWith('/') ? baseUri : `${baseUri}/`;
  if (!(await fs.isDirectory(dirUri))) {
    return JSON.stringify({ path: relative, entries: [], count: 0, exists: false });
  }
  const names = await fs.list(dirUri);
  const entries: Array<{ name: string; type: 'file' | 'directory'; size: number | null }> = [];
  for (const name of names.slice(0, MAX_LIST_ENTRIES)) {
    const childUri = `${dirUri}${name}`;
    const isDir = await fs.isDirectory(childUri);
    entries.push({
      name,
      type: isDir ? 'directory' : 'file',
      size: isDir ? null : await fs.size(childUri).catch(() => 0),
    });
  }
  return JSON.stringify({
    path: relative || '.',
    entries,
    count: entries.length,
    truncated: names.length > MAX_LIST_ENTRIES,
  });
}

export async function readDeviceFile(
  args: Record<string, unknown>,
  fs: SandboxFs,
): Promise<string> {
  const relative = validateRelativePath(args.path);
  const maxChars = clampInteger(args.max_chars, 20_000, 1, MAX_READ_CHARS);
  const uri = sandboxUri(fs, 'files', relative);
  if (!(await fs.exists(uri))) throw new Error(`Sandbox file not found: ${relative}`);
  if (await fs.isDirectory(uri)) throw new Error(`Sandbox path is a directory: ${relative}`);
  const size = await fs.size(uri);
  if (size > MAX_READ_BYTES) {
    throw new Error(`Sandbox file exceeds the ${MAX_READ_BYTES}-byte read limit.`);
  }
  const content = await fs.readText(uri);
  const truncated = content.length > maxChars;
  return JSON.stringify({
    path: relative,
    content: truncated ? content.slice(0, maxChars) : content,
    truncated,
    size,
  });
}


export interface PickedDocumentAsset {
  uri: string;
  name?: string | null;
  size?: number | null;
  mimeType?: string | null;
}

export interface DocumentImportReader {
  readText(uri: string): Promise<string>;
  readBase64(uri: string): Promise<string>;
  getSize?(uri: string): Promise<number | null>;
}

export interface DocumentImportOptions {
  /** Optional sandbox-relative target path. Defaults to a unique path under imports/. */
  path?: string;
  maxBytes?: number;
  reader?: DocumentImportReader;
}

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) { bytes += 4; index += 1; }
    else bytes += 3;
  }
  return bytes;
}

function isTextDocument(asset: PickedDocumentAsset): boolean {
  const mime = (asset.mimeType ?? '').split(';')[0].trim().toLowerCase();
  if (mime.startsWith('text/') || TEXT_MIME_TYPES.has(mime)) return true;
  const name = asset.name ?? '';
  const extension = name.includes('.') ? name.toLowerCase().split('.').pop() ?? '' : '';
  return TEXT_EXTENSIONS.has(extension);
}

function sanitizeImportedFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  let cleaned = base
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 120);
  if (!cleaned || cleaned === '.' || cleaned === '..') cleaned = 'imported-file';
  return cleaned;
}

async function uniqueImportPath(fs: SandboxFs, fileName: string): Promise<string> {
  const base = `${DEFAULT_IMPORT_DIRECTORY}/${fileName}`;
  if (!(await fs.exists(sandboxUri(fs, 'files', base)))) return base;
  const dot = fileName.lastIndexOf('.');
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const suffix = dot > 0 ? fileName.slice(dot) : '';
  for (let index = 1; index <= 1000; index += 1) {
    const candidate = `${DEFAULT_IMPORT_DIRECTORY}/${stem}-${index}${suffix}`;
    if (!(await fs.exists(sandboxUri(fs, 'files', candidate)))) return candidate;
  }
  throw new Error('Sandbox import destination is full.');
}

async function defaultDocumentReader(): Promise<DocumentImportReader> {
  const mod = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
  return {
    async readText(uri) {
      return mod.readAsStringAsync(uri, { encoding: mod.EncodingType.UTF8 });
    },
    async readBase64(uri) {
      return mod.readAsStringAsync(uri, { encoding: mod.EncodingType.Base64 });
    },
    async getSize(uri) {
      const info = await mod.getInfoAsync(uri);
      return info.exists && typeof info.size === 'number' ? info.size : null;
    },
  };
}

/**
 * Copy one user-picked document into the app-private `files/` sandbox using
 * text or base64 content, with path confinement and a bounded size limit.
 */
export async function importDocumentFile(
  asset: PickedDocumentAsset,
  fs: SandboxFs,
  options: DocumentImportOptions = {},
): Promise<string> {
  if (!asset || typeof asset.uri !== 'string' || !asset.uri.trim()) {
    throw new Error('Selected document has no readable URI.');
  }
  const maxBytes = options.maxBytes ?? MAX_IMPORT_BYTES;
  if (!Number.isFinite(maxBytes) || maxBytes < 1) throw new Error('Document import size limit is invalid.');
  const reader = options.reader ?? await defaultDocumentReader();
  const kind = isTextDocument(asset) ? 'text' : 'binary';

  let knownSize = typeof asset.size === 'number' && Number.isFinite(asset.size) && asset.size >= 0
    ? asset.size
    : null;
  if (knownSize === null && reader.getSize) {
    try { knownSize = await reader.getSize(asset.uri); } catch { knownSize = null; }
  }
  if (knownSize !== null && knownSize > maxBytes) {
    throw new Error(`Document exceeds the ${maxBytes}-byte sandbox import limit.`);
  }

  const targetPath = options.path
    ? validateRelativePath(options.path)
    : await uniqueImportPath(fs, sanitizeImportedFileName(asset.name ?? 'imported-file'));
  const uri = sandboxUri(fs, 'files', targetPath);

  let size: number;
  if (kind === 'text') {
    const content = await reader.readText(asset.uri);
    size = utf8ByteLength(content);
    if (size > maxBytes) throw new Error(`Document exceeds the ${maxBytes}-byte sandbox import limit.`);
    await fs.writeText(uri, content);
  } else {
    const base64 = await reader.readBase64(asset.uri);
    const compact = base64.replace(/\s+/g, '');
    const padding = compact.endsWith('==') ? 2 : compact.endsWith('=') ? 1 : 0;
    size = Math.max(0, Math.floor((compact.length * 3) / 4) - padding);
    if (size > maxBytes) throw new Error(`Document exceeds the ${maxBytes}-byte sandbox import limit.`);
    await fs.writeBase64(uri, compact);
  }
  return JSON.stringify({
    imported: true,
    path: targetPath,
    kind,
    size,
    sourceName: sanitizeImportedFileName(asset.name ?? 'imported-file'),
  });
}

/** Open the system document picker and import the chosen file into `files/`. */
export async function pickAndImportDocument(
  fs: SandboxFs,
  options: DocumentImportOptions = {},
): Promise<string | null> {
  const DocumentPicker = require('expo-document-picker') as typeof import('expo-document-picker');
  const picked = await DocumentPicker.getDocumentAsync({
    multiple: false,
    copyToCacheDirectory: true,
  });
  if (picked.canceled || !Array.isArray(picked.assets) || picked.assets.length === 0) return null;
  const asset = picked.assets[0] as PickedDocumentAsset;
  return importDocumentFile(asset, fs, options);
}

/** Best-effort check that a file looks like UTF-8 text before previewing it. */
export function looksLikeText(content: string): boolean {
  if (content.length === 0) return true;
  const sample = content.slice(0, Math.min(content.length, 2048));
  let control = 0;
  for (let i = 0; i < sample.length; i += 1) {
    const code = sample.charCodeAt(i);
    if (code === 0) return false;
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) control += 1;
  }
  return control / sample.length < 0.2 && sample.length <= MAX_TEXT_PREVIEW_BYTES;
}
