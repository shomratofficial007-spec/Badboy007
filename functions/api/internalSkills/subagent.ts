/**
 * Internal sub-agent skill: a self-contained, bounded multi-step research
 * orchestrator. It never calls an external sub-agent service and never
 * mutates state; it plans, optionally gathers public sources through the
 * existing guarded search/fetch path, and summarizes deterministically.
 */
import { guardedFetchText } from "../capabilityGuard.ts";
import { omniSearch } from "../omniSearch.ts";
import { classifyText } from "./contentClassification.ts";
import { extractReadableText } from "./webInformation.ts";
import { optionalBoolean, optionalNumber, optionalString, requireString } from "./validation.ts";
import type { InternalSkillContext, InternalSkillDefinition } from "./types.ts";

const MAX_SOURCES = 4;
const MAX_URLS = 3;

interface SubagentSource {
  url: string;
  title: string;
  excerpt: string;
  classification?: ReturnType<typeof classifyText>;
}

function parseUrls(raw: string | undefined): string[] {
  if (!raw) return [];
  const parts = raw.split(/[\s,]+/).map((part) => part.trim()).filter(Boolean);
  if (parts.length > MAX_URLS) throw new Error(`At most ${MAX_URLS} URLs are supported.`);
  return parts;
}

function summarize(sources: SubagentSource[]): string {
  if (sources.length === 0) {
    return "No external sources were gathered; the plan below is based only on the task text.";
  }
  return sources
    .map((source, index) => {
      const sentences = source.excerpt
        .replace(/\s+/g, " ")
        .split(/(?<=[.!?।])\s+/)
        .filter((sentence) => sentence.length > 20)
        .slice(0, 2)
        .join(" ");
      return `[${index + 1}] ${source.title || source.url}: ${(sentences || source.excerpt.slice(0, 240)).slice(0, 300)}`;
    })
    .join("\n")
    .slice(0, 4000);
}

async function gatherFromUrls(
  urls: string[],
  context: InternalSkillContext,
): Promise<SubagentSource[]> {
  const sources: SubagentSource[] = [];
  for (const url of urls.slice(0, MAX_URLS)) {
    const fetched = await guardedFetchText(context.fetcher, url, {
      method: "GET",
      timeoutMs: 12_000,
      maxBytes: 384 * 1024,
    });
    if (fetched.status < 200 || fetched.status >= 300) {
      throw new Error(`Source fetch returned HTTP ${fetched.status}.`);
    }
    const text = extractReadableText(fetched.text, fetched.headers.get("content-type") ?? "");
    sources.push({ url: fetched.url, title: fetched.url, excerpt: text.slice(0, 1200) });
  }
  return sources;
}

async function gatherFromSearch(
  task: string,
  context: InternalSkillContext,
): Promise<SubagentSource[]> {
  const result = await omniSearch(task, "web", context.env, context.fetcher);
  if (!result.ok) return [];
  const items = "results" in result.data ? result.data.results.slice(0, MAX_SOURCES) : [];
  return items.map((item) => ({
    url: item.url,
    title: item.title || item.url,
    excerpt: (item.content || item.title || "").slice(0, 1200),
  }));
}

export const subagentSkill: InternalSkillDefinition = {
  id: "subagent",
  name: "Sub-agent",
  nameBn: "সাবএজেন্ট",
  description: "Bounded internal multi-step research orchestrator with plan, source gathering and deterministic summary.",
  risk: "side_effect",
  requiresApproval: true,
  configured: () => true,
  notes: "Self-contained deterministic orchestrator; it does not call an external LLM or hidden sub-agent service. Output is untrusted data.",
  tools: [
    {
      name: "subagent_run",
      label: "Run research sub-agent",
      description: "Plan and execute a bounded multi-step research task using public sources.",
      sideEffecting: true,
      inputs: [
        { name: "task", type: "string", required: true, maxLength: 2000, description: "Research task (max 2,000 chars)" },
        { name: "urls", type: "string", required: false, maxLength: 4000, description: "Optional comma/newline separated public https URLs" },
        { name: "max_sources", type: "number", required: false, description: "1-4 search sources to use" },
        { name: "classify", type: "boolean", required: false, description: "Classify each gathered source" },
      ],
      async execute(inputs, context) {
        if (context.depth > 1) throw new Error("Sub-agent recursion limit reached.");
        const task = requireString(inputs, "task", { maxLength: 2000 });
        const urls = parseUrls(optionalString(inputs, "urls", { maxLength: 4000 }));
        const maxSources = optionalNumber(inputs, "max_sources", { integer: true, min: 1, max: MAX_SOURCES }) ?? 3;
        const shouldClassify = optionalBoolean(inputs, "classify") ?? false;
        const steps: string[] = ["plan", "gather", "summarize"];
        let sources = urls.length > 0
          ? await gatherFromUrls(urls, context)
          : await gatherFromSearch(task, context);
        if (urls.length > 0) sources = sources.slice(0, MAX_SOURCES);
        else sources = sources.slice(0, maxSources);
        if (shouldClassify) {
          steps.push("classify");
          sources = sources.map((source) => ({ ...source, classification: classifyText(source.excerpt) }));
        }
        const result = {
          task,
          steps,
          method: "internal_deterministic_orchestrator",
          sourceCount: sources.length,
          sources,
          summary: summarize(sources),
          limitations: [
            "No external LLM or hidden sub-agent service was called.",
            "If no search provider is configured and no URLs were supplied, no live sources were gathered.",
          ],
        };
        return { output: JSON.stringify(result), source: "internal:subagent/subagent_run", raw: result };
      },
    },
    {
      name: "subagent_status",
      label: "Sub-agent status",
      description: "Report the internal orchestrator's bounds and search configuration status.",
      sideEffecting: false,
      inputs: [],
      async execute(_inputs, context) {
        const result = {
          available: true,
          method: "internal_deterministic_orchestrator",
          maxSteps: 4,
          maxSources: MAX_SOURCES,
          maxUrls: MAX_URLS,
          webSearchConfigured: Boolean(context.env.TAVILY_API_KEY?.trim() || context.env.SERPER_API_KEY?.trim()),
          note: "Current limits and whether server-side web search is configured.",
        };
        return { output: JSON.stringify(result), source: "internal:subagent/subagent_status", raw: result, trusted: true };
      },
    },
  ],
};
