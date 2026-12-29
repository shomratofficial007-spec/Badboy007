/**
 * Local Badboy mini-app management (create/validate/run/sign/install) in the
 * app-private sandbox. This is Badboy's own sandbox registry, not Android APK
 * installation and not a system package manager.
 */
import { hmacSha256Hex, sha256Hex, toHex } from './hash';
import { sandboxUri, slugifyName, type SandboxFs } from './sandbox';

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/;
const MAX_HTML_CHARS = 40_000;
const SIGNING_KEY_SECURE_STORE = 'badboy-mini-app-signing-key-v1';

export interface MiniAppDependencies {
  fs: SandboxFs;
  getSigningKey?: () => Promise<string>;
  now?: () => Date;
  randomBytes?: (length: number) => Uint8Array;
}

interface MiniAppManifest {
  name: string;
  description: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

interface MiniAppSignature {
  algorithm: 'HMAC-SHA256';
  digest: string;
  signature: string;
  signedAt: string;
}

function validateAppName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Mini-app name is invalid.');
  const trimmed = raw.trim();
  if (!NAME_PATTERN.test(trimmed)) throw new Error('Mini-app name must be 1-60 letters, numbers, spaces, _ or -.');
  return trimmed;
}

function optString(raw: unknown, max: number): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') throw new Error('Expected a string value.');
  if (raw.length > max) throw new Error(`Value exceeds ${max} characters.`);
  return raw;
}

function appUris(fs: SandboxFs, name: string) {
  const slug = slugifyName(name);
  const base = `${sandboxUri(fs, 'miniapps', slug)}/`;
  return {
    slug,
    base,
    manifest: `${base}manifest.json`,
    html: `${base}index.html`,
    signature: `${base}signature.json`,
    registry: sandboxUri(fs, 'miniapps', 'registry.json'),
  };
}

function defaultHtml(name: string, description: string): string {
  const safeName = name.replace(/[<>&"]/g, '');
  const safeDescription = description.replace(/[<>&"]/g, '');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeName}</title>
<style>
  body { margin: 0; font-family: system-ui, sans-serif; background: #071426; color: #e6f1ff; display: grid; place-items: center; min-height: 100vh; }
  main { max-width: 420px; padding: 24px; text-align: center; }
  h1 { font-size: 22px; margin: 0 0 8px; }
  p { color: #9fb3c8; line-height: 1.5; }
</style>
</head>
<body>
<main>
  <h1>${safeName}</h1>
  <p>${safeDescription || 'Local Badboy mini-app'}</p>
</main>
</body>
</html>`;
}

export interface MiniAppValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateMiniAppHtml(html: string): MiniAppValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!html.trim()) errors.push('HTML entry is empty.');
  if (html.length > MAX_HTML_CHARS) errors.push(`HTML entry exceeds ${MAX_HTML_CHARS} characters.`);
  if (!/<[a-z][\s\S]*>/i.test(html)) errors.push('HTML entry must contain at least one tag.');
  if (/<script[^>]+\bsrc\s*=\s*["']\s*(?:https?:)?\/\//i.test(html)) {
    errors.push('Remote script sources are not allowed in local mini-apps.');
  }
  if (/\b(?:javascript|vbscript|data:text\/html)\s*:/i.test(html)) {
    errors.push('Script/data URLs are not allowed in local mini-apps.');
  }
  if (/<iframe\b/i.test(html)) warnings.push('Mini-app contains an iframe; nested remote content is untrusted.');
  if (/<script\b/i.test(html)) warnings.push('Mini-app contains inline script; keep it self-contained and local.');
  return { valid: errors.length === 0, errors, warnings };
}

function randomHex(length: number): string {
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (array: Uint8Array) => Uint8Array } }).crypto;
  const bytes = new Uint8Array(length);
  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256) ^ ((Date.now() >>> (i % 24)) & 0xff);
    }
  }
  return toHex(bytes);
}

async function defaultSigningKey(): Promise<string> {
  const SecureStore = await import('expo-secure-store');
  const existing = await SecureStore.getItemAsync(SIGNING_KEY_SECURE_STORE);
  if (existing && existing.length >= 32) return existing;
  const created = randomHex(32);
  await SecureStore.setItemAsync(SIGNING_KEY_SECURE_STORE, created);
  return created;
}

async function readJson<T>(fs: SandboxFs, uri: string): Promise<T | null> {
  if (!(await fs.exists(uri))) return null;
  try {
    return JSON.parse(await fs.readText(uri)) as T;
  } catch {
    return null;
  }
}

async function requireApp(deps: MiniAppDependencies, name: string) {
  const uris = appUris(deps.fs, name);
  const manifest = await readJson<MiniAppManifest>(deps.fs, uris.manifest);
  if (!manifest) throw new Error(`Mini-app not found: ${name}`);
  const html = await deps.fs.readText(uris.html);
  return { uris, manifest, html };
}

export async function miniAppCreate(args: Record<string, unknown>, deps: MiniAppDependencies): Promise<string> {
  const name = validateAppName(args.name);
  const description = optString(args.description, 300) ?? '';
  const provided = optString(args.html, MAX_HTML_CHARS);
  const uris = appUris(deps.fs, name);
  const existing = await readJson<MiniAppManifest>(deps.fs, uris.manifest);
  const now = (deps.now?.() ?? new Date()).toISOString();
  const html = provided ?? (existing ? await deps.fs.readText(uris.html) : defaultHtml(name, description));
  const validation = validateMiniAppHtml(html);
  if (!validation.valid) throw new Error(validation.errors.join(' '));
  const manifest: MiniAppManifest = {
    name,
    description,
    version: existing ? existing.version + 1 : 1,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await deps.fs.writeText(uris.manifest, JSON.stringify(manifest, null, 2));
  await deps.fs.writeText(uris.html, html);
  if (existing && (await deps.fs.exists(uris.signature))) {
    await deps.fs.deleteFile(uris.signature);
  }
  return JSON.stringify({
    created: true,
    name,
    version: manifest.version,
    htmlChars: html.length,
    path: `miniapps/${uris.slug}/`,
    signingRequired: true,
    validation,
  });
}

export async function miniAppValidate(args: Record<string, unknown>, deps: MiniAppDependencies): Promise<string> {
  const name = validateAppName(args.name);
  const uris = appUris(deps.fs, name);
  const provided = optString(args.html, MAX_HTML_CHARS);
  const manifest = await readJson<MiniAppManifest>(deps.fs, uris.manifest);
  const storedHtml = manifest && (await deps.fs.exists(uris.html)) ? await deps.fs.readText(uris.html) : null;
  const html = provided ?? storedHtml;
  if (!html) throw new Error(`Mini-app not found: ${name}`);
  const validation = validateMiniAppHtml(html);
  const errors = [...validation.errors];
  if (!manifest && !provided) errors.push('Mini-app manifest is missing.');
  if (manifest) {
    if (manifest.name !== name) errors.push('Mini-app manifest name does not match.');
    if (typeof manifest.version !== 'number' || manifest.version < 1) errors.push('Mini-app manifest version is invalid.');
  }
  const signature = await readJson<MiniAppSignature>(deps.fs, uris.signature);
  return JSON.stringify({
    name,
    valid: errors.length === 0,
    errors,
    warnings: validation.warnings,
    manifest: manifest ?? null,
    signed: Boolean(signature),
    storage: `miniapps/${uris.slug}/`,
  });
}

export async function miniAppRun(args: Record<string, unknown>, deps: MiniAppDependencies): Promise<string> {
  const name = validateAppName(args.name);
  const { uris, manifest, html } = await requireApp(deps, name);
  const validation = validateMiniAppHtml(html);
  if (!validation.valid) throw new Error(validation.errors.join(' '));
  const signature = await readJson<MiniAppSignature>(deps.fs, uris.signature);
  return JSON.stringify({
    name,
    status: signature ? 'preview-ready' : 'preview-ready-unsigned',
    previewPath: `miniapps/${uris.slug}/index.html`,
    manifest,
    signed: Boolean(signature),
    note: 'Local sandbox HTML entry is ready for Badboy in-app preview; no Android package was installed.',
  });
}

export async function miniAppSign(args: Record<string, unknown>, deps: MiniAppDependencies): Promise<string> {
  const name = validateAppName(args.name);
  const { uris, manifest, html } = await requireApp(deps, name);
  const validation = validateMiniAppHtml(html);
  if (!validation.valid) throw new Error(validation.errors.join(' '));
  const digest = sha256Hex(JSON.stringify({ manifest, html }));
  const key = deps.getSigningKey ? await deps.getSigningKey() : await defaultSigningKey();
  const signatureValue = hmacSha256Hex(key, digest);
  const signature: MiniAppSignature = {
    algorithm: 'HMAC-SHA256',
    digest,
    signature: signatureValue,
    signedAt: (deps.now?.() ?? new Date()).toISOString(),
  };
  await deps.fs.writeText(uris.signature, JSON.stringify(signature, null, 2));
  return JSON.stringify({
    signed: true,
    name,
    algorithm: signature.algorithm,
    digest,
    signaturePrefix: signatureValue.slice(0, 12),
    signedAt: signature.signedAt,
    note: 'Signed locally with the device-held Badboy sandbox key; this is not an Android APK signature.',
  });
}

export async function miniAppInstall(args: Record<string, unknown>, deps: MiniAppDependencies): Promise<string> {
  const name = validateAppName(args.name);
  const { uris, manifest, html } = await requireApp(deps, name);
  const signature = await readJson<MiniAppSignature>(deps.fs, uris.signature);
  if (!signature) throw new Error('Mini-app must be signed before installation.');
  const digest = sha256Hex(JSON.stringify({ manifest, html }));
  if (signature.digest !== digest) throw new Error('Mini-app changed after signing; sign it again.');
  const key = deps.getSigningKey ? await deps.getSigningKey() : await defaultSigningKey();
  const expected = hmacSha256Hex(key, digest);
  if (expected !== signature.signature) throw new Error('Mini-app signature is invalid for this device.');
  const registry = (await readJson<Record<string, { name: string; slug: string; digest: string; installedAt: string }>>(
    deps.fs,
    uris.registry,
  )) ?? {};
  registry[uris.slug] = {
    name,
    slug: uris.slug,
    digest,
    installedAt: (deps.now?.() ?? new Date()).toISOString(),
  };
  await deps.fs.writeText(uris.registry, JSON.stringify(registry, null, 2));
  return JSON.stringify({
    installed: true,
    name,
    scope: 'badboy-mini-app-sandbox',
    installedCount: Object.keys(registry).length,
    note: 'Installed into the Badboy local mini-app sandbox registry (not Android system packages).',
  });
}
