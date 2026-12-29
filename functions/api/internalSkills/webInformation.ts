/**
 * Internal web information skill:
 * - websearch uses the existing owner-configured search provider keys
 *   (TAVILY_API_KEY / SERPER_API_KEY) through omniSearch.
 * - webfetch/open_page use the shared SSRF guard (https only, public targets,
 *   redirect re-validation, size/time limits) and return extracted text.
 */
import { guardedFetchText } from "../capabilityGuard.ts";
import { omniSearch } from "../omniSearch.ts";
import { requireString } from "./validation.ts";
import type { InternalSkillContext, InternalSkillDefinition } from "./types.ts";

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  "#x27": "'",
};

function decodeEntities(text: string): string {
  // Single pass so "&amp;lt;" becomes "&lt;" rather than being double-decoded.
  return text.replace(
    /&(nbsp|amp|lt|gt|quot|#39|#x27|#x[0-9a-f]{1,6}|#[0-9]{1,7});/gi,
    (match, body: string) => {
      const lower = body.toLowerCase();
      if (lower === "#39" || lower === "#x27") return "'";
      if (lower.startsWith("#x")) {
        const code = Number.parseInt(lower.slice(2), 16);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      if (lower.startsWith("#")) {
        const code = Number.parseInt(lower.slice(1), 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      return NAMED_ENTITIES[lower] ?? match;
    },
  );
}

export function extractReadableText(raw: string, contentType = ""): string {
  const isHtml = /html|xml/i.test(contentType) || /<(?:!doctype|html|head|body|main|div|p|article)\b/i.test(raw.slice(0, 2000));
  if (!isHtml) return raw.trim().slice(0, 12_000);
  const stripped = raw
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/?(?:p|div|section|article|header|footer|main|aside|li|tr|br|h[1-6])[^>]*>/gi, "\n")
    .replace(/<[^<>]*>/g, " ")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ");
  return decodeEntities(stripped).trim().slice(0, 12_000);
}

async function fetchPublicPage(rawUrl: string, context: InternalSkillContext): Promise<string> {
  const result = await guardedFetchText(context.fetcher, rawUrl, {
    method: "GET",
    timeoutMs: 12_000,
    maxBytes: 512 * 1024,
  });
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`Web fetch returned HTTP ${result.status}.`);
  }
  return extractReadableText(result.text, result.headers.get("content-type") ?? "");
}

export const webInformationSkill: InternalSkillDefinition = {
  id: "web_information",
  name: "Web & Information Gathering",
  nameBn: "ওয়েব ও তথ্য সংগ্রহ",
  description: "Guarded public web search and page fetch/extract with untrusted-data framing.",
  risk: "read_only",
  requiresApproval: false,
  configured: () => true,
  notes: "websearch needs TAVILY_API_KEY or SERPER_API_KEY on the Worker; webfetch works without a search key.",
  tools: [
    {
      name: "websearch",
      label: "Web search",
      description: "Search public web sources with the configured server-side search provider.",
      sideEffecting: false,
      inputs: [
        { name: "query", type: "string", required: true, description: "Search query (max 400 chars)" },
      ],
      async execute(inputs, context) {
        const query = requireString(inputs, "query", { maxLength: 400 });
        const payload = await omniSearch(query, "web", context.env, context.fetcher);
        if (!payload.ok) {
          throw new Error(payload.error?.message ?? "Web search is unavailable or not configured.");
        }
        return { output: JSON.stringify(payload.data), source: "internal:web_information/websearch", raw: payload.data };
      },
    },
    {
      name: "webfetch",
      label: "Fetch public page",
      description: "Fetch a public https URL through the SSRF guard and return readable text.",
      sideEffecting: false,
      inputs: [
        { name: "url", type: "string", required: true, description: "Public https URL" },
      ],
      async execute(inputs, context) {
        const url = requireString(inputs, "url", { maxLength: 2000 });
        const text = await fetchPublicPage(url, context);
        return { output: text, source: url, raw: text };
      },
    },
    {
      name: "open_page",
      label: "Open public page",
      description: "Alias of webfetch for public page text extraction.",
      sideEffecting: false,
      inputs: [
        { name: "url", type: "string", required: true, description: "Public https URL" },
      ],
      async execute(inputs, context) {
        const url = requireString(inputs, "url", { maxLength: 2000 });
        const text = await fetchPublicPage(url, context);
        return { output: text, source: url, raw: text };
      },
    },
  ],
};
