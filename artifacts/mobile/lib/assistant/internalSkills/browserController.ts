/**
 * In-app browser controller for the browser_control internal skill.
 *
 * The Worker only validates a public https URL and queues a job. On the
 * device, the job is executed against a real WebView host attached to this
 * controller. When no host is mounted, commands fail honestly instead of
 * pretending a page was opened, clicked or captured.
 */

export interface BrowserHostAdapter {
  load(url: string): Promise<void>;
  read(maxChars: number): Promise<string>;
  click(selector: string): Promise<void>;
  fill(selector: string, text: string): Promise<void>;
}

function parseIpv4(host: string): number[] | null {
  const dotted = host.split('.');
  if (dotted.length === 4) {
    const parts = dotted.map((part) => Number(part));
    if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
    return parts;
  }
  // Hermes/URL implementations can preserve numeric or hexadecimal hosts;
  // parse the same forms as the Worker SSRF guard for parity.
  if (/^\d+$/.test(host)) {
    const value = Number(host);
    if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) return null;
    return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  }
  if (/^0x[0-9a-f]+$/i.test(host)) {
    const value = Number.parseInt(host, 16);
    if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) return null;
    return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  }
  return null;
}

function isPrivateIpv4([a, b]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpv6(host: string): boolean {
  const normalized = host.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (/^f[cd]/.test(normalized)) return true;
  if (/^fe[89ab]/.test(normalized)) return true;
  if (normalized.startsWith('ff')) return true;
  const mappedDotted = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedDotted) {
    const v4 = parseIpv4(mappedDotted[1]);
    return v4 ? isPrivateIpv4(v4) : true;
  }
  const mappedHex = normalized.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const high = Number.parseInt(mappedHex[1], 16);
    const low = Number.parseInt(mappedHex[2], 16);
    return isPrivateIpv4([(high >> 8) & 255, high & 255, (low >> 8) & 255, low & 255]);
  }
  return false;
}

/** Device-side mirror of the Worker's SSRF guard for job args arriving over the bridge. */
export function assertSafeBrowserUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Browser URL is invalid.');
  }
  if (parsed.protocol !== 'https:') throw new Error('Only https URLs are allowed.');
  if (parsed.username || parsed.password) throw new Error('Browser URL must not contain credentials.');
  if (parsed.port && parsed.port !== '443') throw new Error('Only the default https port is allowed.');
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) throw new Error('Browser URL host is missing.');
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new Error('Browser URL targets a local/private host.');
  }
  if (
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home') ||
    host.endsWith('.lan') ||
    host.endsWith('.intranet')
  ) {
    throw new Error('Browser URL targets a local/private host.');
  }
  if (host === 'metadata.google.internal' || host === 'metadata') {
    throw new Error('Browser URL targets a blocked metadata host.');
  }
  const ipv4 = parseIpv4(host);
  if (ipv4) {
    if (isPrivateIpv4(ipv4)) throw new Error('Browser URL targets a private or reserved address.');
    return parsed.toString();
  }
  if (host.includes(':')) {
    if (isPrivateIpv6(host)) throw new Error('Browser URL targets a private or reserved address.');
    return parsed.toString();
  }
  // DNS names must be public-looking and use the same conservative charset as
  // the Worker guard; bare internal names are rejected.
  if (!host.includes('.')) throw new Error('Browser URL host must be a public DNS name.');
  if (!/^[a-z0-9.-]+$/.test(host)) throw new Error('Browser URL host contains invalid characters.');
  return parsed.toString();
}

export interface BrowserController {
  attach(adapter: BrowserHostAdapter): void;
  detach(adapter: BrowserHostAdapter): void;
  isAttached(): boolean;
  open(rawUrl: string): Promise<string>;
  read(maxChars: number): Promise<string>;
  click(selector: string): Promise<string>;
  fill(selector: string, text: string): Promise<string>;
  screenshot(): Promise<string>;
  getCurrentUrl(): string | null;
}

export function createBrowserController(): BrowserController {
  let adapter: BrowserHostAdapter | null = null;
  let currentUrl: string | null = null;

  const requireAdapter = (): BrowserHostAdapter => {
    if (!adapter) {
      throw new Error('The in-app browser host is not attached. Open Badboy before running browser actions.');
    }
    return adapter;
  };

  return {
    attach(next) {
      adapter = next;
    },
    detach(current) {
      if (!adapter || adapter === current) adapter = null;
    },
    isAttached() {
      return adapter !== null;
    },
    async open(rawUrl) {
      const safe = assertSafeBrowserUrl(rawUrl);
      await requireAdapter().load(safe);
      currentUrl = safe;
      return JSON.stringify({ opened: true, url: safe });
    },
    async read(maxChars) {
      const text = await requireAdapter().read(maxChars);
      return JSON.stringify({ url: currentUrl, text, truncated: text.length >= maxChars });
    },
    async click(selector) {
      const clean = selector.trim();
      if (!clean || clean.length > 300) throw new Error('Selector must be 1-300 characters.');
      await requireAdapter().click(clean);
      return JSON.stringify({ clicked: true, selector: clean, url: currentUrl });
    },
    async fill(selector, text) {
      const clean = selector.trim();
      if (!clean || clean.length > 300) throw new Error('Selector must be 1-300 characters.');
      if (text.length > 2000) throw new Error('Field text must be 2000 characters or fewer.');
      await requireAdapter().fill(clean, text);
      return JSON.stringify({ filled: true, selector: clean, url: currentUrl, textLength: text.length });
    },
    async screenshot() {
      requireAdapter();
      throw new Error('Screenshot capture is not available in this WebView build.');
    },
    getCurrentUrl() {
      return currentUrl;
    },
  };
}

/** Shared singleton used by the device job handlers and the mounted WebView host. */
export const browserController = createBrowserController();
