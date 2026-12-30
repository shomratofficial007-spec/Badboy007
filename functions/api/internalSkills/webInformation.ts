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

const BLOCK_TAGS = new Set([
  "p", "div", "section", "article", "header", "footer", "main", "aside",
  "li", "ol", "ul", "tr", "table", "br", "h1", "h2", "h3", "h4", "h5", "h6",
]);
const RAW_TEXT_TAGS = new Set(["script", "style", "noscript", "template", "svg"]);

/** Find a tag's closing `>` while respecting quoted attribute values. */
function findTagEnd(raw: string, start: number): number {
  let quote = "";
  for (let index = start; index < raw.length; index += 1) {
    const char = raw[index];
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ">") {
      return index;
    }
  }
  return -1;
}

/**
 * Quote-aware HTML tokenizer that drops markup/comments/raw-text elements
 * without breaking on `<` or `>` inside quoted attributes.
 */
function stripHtmlMarkup(raw: string): string {
  let output = "";
  let index = 0;
  while (index < raw.length) {
    const lt = raw.indexOf("<", index);
    if (lt === -1) {
      output += raw.slice(index);
      break;
    }
    output += raw.slice(index, lt);
    if (raw.startsWith("<!--", lt)) {
      const end = raw.indexOf("-->", lt + 4);
      index = end === -1 ? raw.length : end + 3;
      output += " ";
      continue;
    }
    const next = raw[lt + 1] ?? "";
    if (next === "!" || next === "?") {
      const end = findTagEnd(raw, lt + 2);
      if (end === -1) {
        output += " ";
        break;
      }
      index = end + 1;
      output += " ";
      continue;
    }
    const closing = next === "/";
    const nameStart = closing ? lt + 2 : lt + 1;
    if (!/[A-Za-z]/.test(raw[nameStart] ?? "")) {
      output += "<";
      index = lt + 1;
      continue;
    }
    const end = findTagEnd(raw, nameStart);
    if (end === -1) {
      // Unterminated tag: the rest is not renderable text.
      output += " ";
      break;
    }
    let nameEnd = nameStart;
    while (nameEnd < end && /[A-Za-z0-9:-]/.test(raw[nameEnd])) nameEnd += 1;
    const tagName = raw.slice(nameStart, nameEnd).toLowerCase();
    index = end + 1;
    if (!closing && RAW_TEXT_TAGS.has(tagName)) {
      const close = new RegExp(`</${tagName}\\s*>`, "i").exec(raw.slice(index));
      index = close ? index + close.index + close[0].length : raw.length;
      output += " ";
      continue;
    }
    output += BLOCK_TAGS.has(tagName) ? "\n" : " ";
  }
  return output;
}

export function extractReadableText(raw: string, contentType = ""): string {
  const isHtml = /html|xml/i.test(contentType) || /<(?:!doctype|html|head|body|main|div|p|article)\b/i.test(raw.slice(0, 2000));
  if (!isHtml) return raw.trim().slice(0, 12_000);
  const stripped = stripHtmlMarkup(raw)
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
        { name: "query", type: "string", required: true, maxLength: 400, description: "Search query (max 400 chars)" },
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
        { name: "url", type: "string", required: true, maxLength: 2000, description: "Public https URL" },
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
        { name: "url", type: "string", required: true, maxLength: 2000, description: "Public https URL" },
      ],
      async execute(inputs, context) {
        const url = requireString(inputs, "url", { maxLength: 2000 });
        const text = await fetchPublicPage(url, context);
        return { output: text, source: url, raw: text };
      },
    },
  ],
};
