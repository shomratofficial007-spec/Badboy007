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

function isPrivateIpv4(host: string): boolean {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false;
  const parts = host.split('.').map((part) => Number(part));
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && parts[2] === 2) return true;
  if (a >= 224) return true;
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
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) throw new Error('Browser URL host is missing.');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Browser URL targets a local/private host.');
  }
  if (host === 'metadata.google.internal' || host === 'metadata') {
    throw new Error('Browser URL targets a blocked metadata host.');
  }
  if (isPrivateIpv4(host)) throw new Error('Browser URL targets a private or reserved address.');
  if (host.includes(':')) {
    if (
      host === '::1' ||
      host === '::' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80') ||
      host.startsWith('ff') ||
      host.startsWith('::ffff:')
    ) {
      throw new Error('Browser URL targets a private or reserved address.');
    }
  }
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
