/**
 * Outbound network guard shared by the Universal Capability Layer.
 *
 * Extracted from capabilities.ts so internal skills can reuse the exact same
 * SSRF/redirect/size/time/rate-limit protections without creating a circular
 * module dependency.
 */
import { fetchWithTimeout } from "./providerHttp.ts";

function parseIpv4(host: string): number[] | null {
  const parts = host.split(".");
  if (parts.length !== 4) {
    // Single numeric forms (decimal / hex) — URL parsing normally normalizes
    // these, but reject them here too so no encoding slips through.
    if (/^\d+$/.test(host)) {
      const n = Number(host);
      if (n > 0xffffffff) return null;
      return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    }
    if (/^0x[0-9a-f]+$/i.test(host)) {
      const n = Number.parseInt(host, 16);
      if (!Number.isFinite(n) || n > 0xffffffff) return null;
      return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    }
    return null;
  }
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    nums.push(n);
  }
  return nums;
}

function isPrivateIpv4([a, b]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local incl. cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // multicast / reserved / broadcast
  return false;
}

function isPrivateIpv6(host: string): boolean {
  const h = host.toLowerCase();
  if (h === "::1" || h === "::") return true;
  if (/^f[cd]/.test(h)) return true; // fc00::/7 unique-local
  if (/^fe[89ab]/.test(h)) return true; // fe80::/10 link-local
  const mapped = h.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) {
    const v4 = parseIpv4(mapped[1]);
    return v4 ? isPrivateIpv4(v4) : true;
  }
  // URL serialization turns ::ffff:127.0.0.1 into ::ffff:7f00:1 — decode that form too.
  const mappedHex = h.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = Number.parseInt(mappedHex[1], 16);
    const lo = Number.parseInt(mappedHex[2], 16);
    return isPrivateIpv4([(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255]);
  }
  return false;
}

/** Throws if the URL is not a safe public https target. Returns the URL. */
export function assertSafeOutboundUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid outbound URL.");
  }
  if (url.protocol !== "https:") throw new Error("Only https outbound URLs are allowed.");
  if (url.username || url.password) throw new Error("Outbound URLs with embedded credentials are not allowed.");
  if (url.port && url.port !== "443") throw new Error("Only the default https port is allowed.");

  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (!host) throw new Error("Outbound URL host is required.");
  if (host === "localhost" || host.endsWith(".localhost")) throw new Error("Localhost targets are blocked.");
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home") || host.endsWith(".lan") || host.endsWith(".intranet")) {
    throw new Error("Internal hostnames are blocked.");
  }

  const v4 = parseIpv4(host);
  if (v4) {
    if (isPrivateIpv4(v4)) throw new Error("Private, loopback, or link-local IP targets are blocked.");
    return url;
  }
  if (host.includes(":")) {
    if (isPrivateIpv6(host)) throw new Error("Private, loopback, or link-local IPv6 targets are blocked.");
    return url;
  }
  // DNS names: require at least one dot (rejects bare internal hostnames).
  // Note: resolution-time rebinding is mitigated by the redirect revalidation
  // and https-only policy; Workers cannot pin DNS results, so a public name
  // that resolves privately at connect time remains a documented residual risk.
  if (!host.includes(".")) throw new Error("Bare internal hostnames are blocked.");
  if (!/^[a-z0-9.-]+$/.test(host)) throw new Error("Invalid outbound hostname.");
  return url;
}

// Simple per-isolate rate limiter: max 60 outbound calls / host / minute.
const rateBuckets = new Map<string, number[]>();
export function checkOutboundRateLimit(host: string, now = Date.now(), limit = 60, windowMs = 60_000): boolean {
  const key = host.toLowerCase();
  // Bound the per-isolate map so stale host buckets cannot grow without limit.
  if (rateBuckets.size > 500 && !rateBuckets.has(key)) {
    for (const [bucketHost, bucket] of rateBuckets) {
      if (!bucket.some((t) => now - t < windowMs)) rateBuckets.delete(bucketHost);
    }
  }
  const stamps = (rateBuckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (stamps.length >= limit) {
    rateBuckets.set(key, stamps);
    return false;
  }
  stamps.push(now);
  rateBuckets.set(key, stamps);
  return true;
}

export interface GuardedFetchResult {
  status: number;
  text: string;
  headers: Headers;
  url: string;
}

export async function guardedFetchText(
  fetcher: typeof fetch,
  rawUrl: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number; maxBytes?: number } = {},
): Promise<GuardedFetchResult> {
  const maxBytes = init.maxBytes ?? 256 * 1024;
  const timeoutMs = init.timeoutMs ?? 10_000;
  let url = assertSafeOutboundUrl(rawUrl);
  let method = (init.method ?? "GET").toUpperCase();
  // Sensitive headers must not follow redirects to a different origin (token leak / CWE-201).
  const SENSITIVE_HEADER = /^(authorization|proxy-authorization|cookie|set-cookie|mcp-session-id|x-[\w-]*(?:auth|token|key|session)[\w-]*)$/i;
  let headers = init.headers ? { ...init.headers } : undefined;

  for (let hop = 0; hop <= 3; hop++) {
    if (!checkOutboundRateLimit(url.hostname)) throw new Error("Outbound rate limit exceeded for this host.");
    const response = await fetchWithTimeout(
      fetcher,
      url.toString(),
      {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : init.body,
        redirect: "manual",
      },
      "Capability",
      timeoutMs,
      maxBytes,
    );
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        return { status: response.status, text: "", headers: response.headers, url: url.toString() };
      }
      if (hop === 3) throw new Error("Too many redirects.");
      const next = assertSafeOutboundUrl(new URL(location, url).toString());
      if (next.origin !== url.origin) {
        const hasSensitiveHeaders = headers && Object.keys(headers).some((name) => SENSITIVE_HEADER.test(name));
        if (hasSensitiveHeaders || (method !== "GET" && method !== "HEAD")) {
          throw new Error("Cross-origin redirects are blocked for authenticated or non-read-only requests.");
        }
      }
      if (next.origin !== url.origin && headers) {
        const stripped: Record<string, string> = {};
        for (const [k, v] of Object.entries(headers)) {
          if (!SENSITIVE_HEADER.test(k)) stripped[k] = v;
        }
        headers = Object.keys(stripped).length > 0 ? stripped : undefined;
      }
      url = next;
      if (response.status === 303) method = "GET";
      continue;
    }
    return { status: response.status, text: await response.text(), headers: response.headers, url: url.toString() };
  }
  throw new Error("Too many redirects.");
}
