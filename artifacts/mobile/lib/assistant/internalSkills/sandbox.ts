/**
 * App-private sandbox storage used by device-side internal skills.
 *
 * All paths are relative to `internal-skills/` under Expo's document
 * directory. Paths are validated before joining so a queued job can never
 * escape the sandbox. FileSystem is loaded lazily so Node unit tests and
 * non-native builds never require the native module.
 */

export interface SandboxFs {
  rootUri: string;
  exists(uri: string): Promise<boolean>;
  isDirectory(uri: string): Promise<boolean>;
  size(uri: string): Promise<number>;
  readText(uri: string): Promise<string>;
  readBase64(uri: string): Promise<string>;
  writeText(uri: string, content: string): Promise<void>;
  writeBase64(uri: string, base64: string): Promise<void>;
  list(uri: string): Promise<string[]>;
  ensureDir(uri: string): Promise<void>;
  deleteFile(uri: string): Promise<void>;
}

interface ExpoFileSystemLegacy {
  documentDirectory: string | null;
  EncodingType: { UTF8: string; Base64: string };
  getInfoAsync(uri: string): Promise<{ exists: boolean; isDirectory?: boolean; size?: number }>;
  readAsStringAsync(uri: string, options?: { encoding?: string }): Promise<string>;
  writeAsStringAsync(uri: string, contents: string, options?: { encoding?: string }): Promise<void>;
  readDirectoryAsync(uri: string): Promise<string[]>;
  makeDirectoryAsync(uri: string, options?: { intermediates?: boolean }): Promise<void>;
  deleteAsync(uri: string, options?: { idempotent?: boolean }): Promise<void>;
}

function loadFileSystem(): ExpoFileSystemLegacy {
  const mod = require('expo-file-system/legacy') as ExpoFileSystemLegacy;
  if (!mod || !mod.documentDirectory) {
    throw new Error('Device sandbox storage is unavailable on this device.');
  }
  return mod;
}

export function createExpoSandboxFs(): SandboxFs {
  const mod = loadFileSystem();
  const rootUri = `${mod.documentDirectory}internal-skills/`;
  const ensureDir = async (uri: string) => {
    const info = await mod.getInfoAsync(uri);
    if (info.exists) {
      if (!info.isDirectory) throw new Error('Sandbox path is not a directory.');
      return;
    }
    await mod.makeDirectoryAsync(uri, { intermediates: true });
  };
  return {
    rootUri,
    async exists(uri) {
      const info = await mod.getInfoAsync(uri);
      return info.exists;
    },
    async isDirectory(uri) {
      const info = await mod.getInfoAsync(uri);
      return info.exists && info.isDirectory === true;
    },
    async size(uri) {
      const info = await mod.getInfoAsync(uri);
      return info.exists ? (info.size ?? 0) : 0;
    },
    async readText(uri) {
      return mod.readAsStringAsync(uri, { encoding: mod.EncodingType.UTF8 });
    },
    async readBase64(uri) {
      return mod.readAsStringAsync(uri, { encoding: mod.EncodingType.Base64 });
    },
    async writeText(uri, content) {
      await ensureDir(uri.slice(0, uri.lastIndexOf('/') + 1));
      await mod.writeAsStringAsync(uri, content, { encoding: mod.EncodingType.UTF8 });
    },
    async writeBase64(uri, base64) {
      await ensureDir(uri.slice(0, uri.lastIndexOf('/') + 1));
      await mod.writeAsStringAsync(uri, base64, { encoding: mod.EncodingType.Base64 });
    },
    async list(uri) {
      return mod.readDirectoryAsync(uri);
    },
    ensureDir,
    async deleteFile(uri) {
      await mod.deleteAsync(uri, { idempotent: true });
    },
  };
}

const ALLOWED_PATH = /^[A-Za-z0-9._/-]+$/;

/** Mirrors the Worker's device path rules: relative, no traversal, bounded. */
export function validateRelativePath(raw: unknown, options: { allowEmpty?: boolean } = {}): string {
  if (typeof raw !== 'string') throw new Error('Device file path is invalid.');
  const trimmed = raw.trim();
  if (!trimmed && options.allowEmpty) return '';
  if (!trimmed || trimmed.length > 240) throw new Error('Device file path is invalid.');
  if (trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes('..')) {
    throw new Error("Device file path must be a relative sandbox path without '..'.");
  }
  if (!ALLOWED_PATH.test(trimmed)) throw new Error('Device file path contains unsupported characters.');
  if (trimmed.split('/').some((segment) => segment === '' || segment === '.')) {
    throw new Error('Device file path contains an empty or invalid segment.');
  }
  return trimmed;
}

/** Safe directory slug for user-provided names that were already validated. */
export function slugifyName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .split('-')
    .filter(Boolean)
    .join('-');
  if (!slug || slug.length > 60) throw new Error('Name cannot be used as a sandbox folder.');
  return slug;
}

export function sandboxUri(fs: SandboxFs, folder: string, relative = ''): string {
  const base = `${fs.rootUri}${folder}/`;
  if (!relative) return base;
  const clean = validateRelativePath(relative);
  return `${base}${clean}`;
}

/** Build a fake in-memory SandboxFs for unit tests. */
export function createMemorySandboxFs(rootUri = 'memory://internal-skills/'): SandboxFs & {
  files: Map<string, string | Uint8Array>;
} {
  const files = new Map<string, string | Uint8Array>();
  const dirs = new Set<string>();
  const addAncestors = (uri: string) => {
    let cursor = uri.slice(0, uri.lastIndexOf('/') + 1);
    while (cursor.length >= rootUri.length) {
      dirs.add(cursor);
      dirs.add(cursor.slice(0, -1));
      if (cursor === rootUri) break;
      cursor = cursor.slice(0, cursor.length - 1);
      cursor = cursor.slice(0, cursor.lastIndexOf('/') + 1);
    }
  };
  return {
    rootUri,
    files,
    async exists(uri) {
      return files.has(uri) || dirs.has(uri) || dirs.has(`${uri}/`);
    },
    async isDirectory(uri) {
      return dirs.has(uri) || dirs.has(`${uri}/`);
    },
    async size(uri) {
      const value = files.get(uri);
      if (typeof value === 'string') return value.length;
      return value ? value.byteLength : 0;
    },
    async readText(uri) {
      const value = files.get(uri);
      if (typeof value !== 'string') throw new Error('File not found.');
      return value;
    },
    async readBase64(uri) {
      const value = files.get(uri);
      if (typeof value !== 'string') throw new Error('File not found.');
      return value.startsWith('base64:') ? value.slice('base64:'.length) : value;
    },
    async writeText(uri, content) {
      files.set(uri, content);
      addAncestors(uri);
    },
    async writeBase64(uri, base64) {
      files.set(uri, `base64:${base64}`);
      addAncestors(uri);
    },
    async list(uri) {
      const prefix = uri.endsWith('/') ? uri : `${uri}/`;
      const names = new Set<string>();
      for (const key of [...files.keys(), ...dirs]) {
        if (!key.startsWith(prefix) || key === prefix) continue;
        const rest = key.slice(prefix.length);
        const name = rest.split('/')[0];
        if (name) names.add(name);
      }
      if (names.size === 0 && !dirs.has(uri)) throw new Error('Directory not found.');
      return [...names].sort((a, b) => a.localeCompare(b));
    },
    async ensureDir(uri) {
      dirs.add(uri);
      addAncestors(uri.endsWith('/') ? `${uri}placeholder` : uri);
    },
    async deleteFile(uri) {
      files.delete(uri);
    },
  };
}
