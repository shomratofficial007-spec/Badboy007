/**
 * Device-side bounded package inspection for the reverse_engineering skill.
 * Reads a file from the app-private sandbox, never executes it, and returns
 * a redacted static summary. Output is untrusted data for the Worker/chat.
 */
import { base64Decode, sha256Bytes, toHex } from './hash';
import { sandboxUri, validateRelativePath, type SandboxFs } from './sandbox';

const MAX_INSPECT_BYTES = 512 * 1024;
const MAX_STRING_SAMPLES = 20;

export interface DevicePackageReport {
  kind: string;
  path: string;
  fileBytes: number;
  sha256: string | null;
  magic: string;
  frameworks: string[];
  indicators: string[];
  riskSignals: string[];
  stringCount: number;
  sampleStrings: string[];
  limitations: string[];
}

function redact(value: string): string {
  return value
    .replace(/bearer\s+[A-Za-z0-9._~+/-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password)\s*[:=]\s*\S+/gi, '[REDACTED_SECRET]')
    .replace(/\b(?:sk|pk|ghp|gho|xox[baprs])_[A-Za-z0-9]{8,}\b/g, '[REDACTED_TOKEN]')
    .slice(0, 120);
}

function detectMagic(bytes: Uint8Array): string {
  if (bytes.length >= 4) {
    if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return 'zip/apk';
    if (bytes[0] === 0x64 && bytes[1] === 0x65 && bytes[2] === 0x78 && bytes[3] === 0x0a) return 'dex';
    if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return 'elf';
  }
  if (bytes.length >= 4 && bytes[0] === 0xcf && bytes[1] === 0xfa && bytes[2] === 0xed && bytes[3] === 0xfe) return 'macho';
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return 'gzip';
  return 'unknown';
}

function toLatin1(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const chunkSize = 8192;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize));
    chunks.push(String.fromCharCode(...slice));
  }
  return chunks.join('');
}

export function analyzePackageBytes(bytes: Uint8Array, kind: string, filePath: string): DevicePackageReport {
  const text = toLatin1(bytes);
  const lower = text.toLowerCase();
  const frameworks: string[] = [];
  if (/libflutter\.so|flutter_assets|io\.flutter|flutteractivity/.test(lower)) frameworks.push('Flutter');
  if (/libreactnativejni\.so|index\.android\.bundle|com\.facebook\.react|react-native/.test(lower)) frameworks.push('React Native');
  if (/libunity\.so|unityplayer|assets\/bin\/data/.test(lower)) frameworks.push('Unity');
  if (/cordova|capacitor|ionic/.test(lower)) frameworks.push('Cordova/Capacitor');
  if (/classes\.dex|androidmanifest\.xml|application\/vnd\.android\.package-archive/.test(lower)) frameworks.push('Android');
  if (/package\.json|node_modules|electron\.asar/.test(lower)) frameworks.push('Node/Electron');
  if (frameworks.length === 0 && /class |interface |extends |public |private |#include|\bdef \b/.test(text)) {
    frameworks.push('Source/Text');
  }

  const indicators: string[] = [];
  const riskSignals: string[] = [];
  const add = (regex: RegExp, label: string, list: string[]) => {
    if (regex.test(text) && !list.includes(label)) list.push(label);
  };
  add(/AndroidManifest\.xml/i, 'Android manifest present', indicators);
  add(/classes\.dex/i, 'DEX bytecode present', indicators);
  add(/assets\/index\.android\.bundle|index\.android\.bundle/i, 'React Native JS bundle present', indicators);
  add(/libflutter\.so/i, 'Flutter native library present', indicators);
  add(/libunity\.so/i, 'Unity native library present', indicators);
  add(/https?:\/\/[^\s"'<>]+/i, 'Embedded URL strings present', indicators);
  add(/\b(?:api[_-]?key|access[_-]?token|secret|password)\b/i, 'Secret-like keyword present (values not extracted)', indicators);
  add(/usescleartexttraffic\s*=\s*["']?true|cleartext/i, 'Cleartext traffic enabled', riskSignals);
  add(/android:debuggable\s*=\s*["']?true|debuggable/i, 'Debuggable flag present', riskSignals);
  add(/android:allowbackup\s*=\s*["']?true|allowbackup/i, 'Backup allowed', riskSignals);
  add(/exported\s*=\s*["']?true/i, 'Exported component declared', riskSignals);
  add(/webView\.addJavascriptInterface|setJavaScriptEnabled\(\s*true\s*\)/i, 'WebView JavaScript bridge usage', riskSignals);

  const strings = text.match(/[\x20-\x7e]{6,}/g) ?? [];
  const sampleStrings: string[] = [];
  const seen = new Set<string>();
  for (const raw of strings) {
    const safe = redact(raw.trim());
    if (!safe || seen.has(safe) || safe.includes('REDACTED')) continue;
    seen.add(safe);
    sampleStrings.push(safe);
    if (sampleStrings.length >= MAX_STRING_SAMPLES) break;
  }

  return {
    kind,
    path: filePath,
    fileBytes: bytes.byteLength,
    sha256: toHex(sha256Bytes(bytes)),
    magic: detectMagic(bytes),
    frameworks: [...new Set(frameworks)],
    indicators,
    riskSignals,
    stringCount: strings.length,
    sampleStrings,
    limitations: [
      'Static local inspection of a bounded file only; nothing is executed, decompiled or uploaded.',
      'Binary formats were scanned as raw bytes/strings; absence of a signal is not proof of absence.',
    ],
  };
}

export async function inspectPackageFile(
  args: Record<string, unknown>,
  fs: SandboxFs,
): Promise<string> {
  const relative = validateRelativePath(args.path);
  const kindRaw = typeof args.kind === 'string' && args.kind.trim() ? args.kind.trim() : 'auto';
  if (kindRaw.length > 40) throw new Error('Package kind is too long.');
  const uri = sandboxUri(fs, 'files', relative);
  if (!(await fs.exists(uri))) throw new Error(`Sandbox file not found: ${relative}`);
  if (await fs.isDirectory(uri)) throw new Error(`Sandbox path is a directory: ${relative}`);
  const size = await fs.size(uri);
  if (size > MAX_INSPECT_BYTES) {
    throw new Error(`Package file exceeds the ${MAX_INSPECT_BYTES}-byte inspection limit.`);
  }
  const base64 = await fs.readBase64(uri);
  const bytes = base64Decode(base64);
  const kind = kindRaw === 'auto' ? 'package' : kindRaw;
  return JSON.stringify(analyzePackageBytes(bytes, kind, relative));
}
