/**
 * Device sandbox file listing/reading for the file_management internal skill.
 * Read-only, bounded, and restricted to the app-private sandbox.
 */
import { sandboxUri, validateRelativePath, type SandboxFs } from './sandbox';

const MAX_LIST_ENTRIES = 200;
const MAX_READ_BYTES = 512 * 1024;
const MAX_READ_CHARS = 100_000;
const MAX_TEXT_PREVIEW_BYTES = 256 * 1024;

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
