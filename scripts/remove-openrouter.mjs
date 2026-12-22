#!/usr/bin/env node
/**
 * remove-openrouter.mjs
 *
 * Removes the OpenRouter provider from the badboy-vs-versel-ai Worker and
 * promotes Groq into the slot OpenRouter occupied.
 *
 * Why this is safe to automate:
 *   - Every edit is an exact-string replacement anchored to real code that was
 *     read out of the deployed bundle's embedded source map.
 *   - Nothing is silently skipped. If a pattern does not match, the run aborts
 *     with a non-zero exit code and lists the misses, so a drifted repo can
 *     never produce a half-applied patch.
 *
 * Usage:
 *   node scripts/remove-openrouter.mjs --check     # dry run, report only
 *   node scripts/remove-openrouter.mjs --apply     # write the changes
 *
 * Run from the repository root.
 */

import {
  readFileSync,
  writeFileSync,
  existsSync,
  unlinkSync,
  readdirSync,
  statSync,
} from "node:fs";
import { join } from "node:path";

const MODE = process.argv.includes("--apply") ? "apply" : "check";
const ROOT = process.cwd();

/** @typedef {{file: string, find: string, replace: string, note: string}} Edit */

/** @type {Edit[]} */
const EDITS = [
  // ─────────────────────────────────────────────────────────────
  // functions/api/providerProxy.ts
  // ─────────────────────────────────────────────────────────────
  {
    file: "functions/api/providerProxy.ts",
    note: "drop openrouter from the ProviderId union",
    find: `type ProviderId = "groq" | "openrouter" | "gemini" | "together" | "cerebras" | "sambanova" | "mistral" | "cloudflare" | "cohere" | "nvidia" | "custom";`,
    replace: `type ProviderId = "groq" | "gemini" | "together" | "cerebras" | "sambanova" | "mistral" | "cloudflare" | "cohere" | "nvidia" | "custom";`,
  },
  {
    file: "functions/api/providerProxy.ts",
    note: "drop the openrouter base URL",
    find: `  openrouter: "https://openrouter.ai/api/v1",\n`,
    replace: ``,
  },
  {
    file: "functions/api/providerProxy.ts",
    note: "drop openrouter from providerIdFrom()",
    find: `  return value === "groq" ||\n    value === "openrouter" ||\n    value === "gemini" ||`,
    replace: `  return value === "groq" ||\n    value === "gemini" ||`,
  },
  {
    file: "functions/api/providerProxy.ts",
    note: "drop the OpenRouter-only attribution headers",
    find: `  if (providerId === "openrouter") {\n    headers.set("HTTP-Referer", "https://badboy-vs-versel-ai.app");\n    headers.set("X-Title", "Badboy AI");\n  }\n`,
    replace: ``,
  },

  // ─────────────────────────────────────────────────────────────
  // functions/api/agenticAssistant.ts
  // ─────────────────────────────────────────────────────────────
  {
    file: "functions/api/agenticAssistant.ts",
    note: "import the Groq model chain instead of the OpenRouter one",
    find: `import { OPENROUTER_FREE_MODELS, OPENROUTER_FREE_ROUTER } from "./openrouterModels.ts";`,
    replace: `import { GROQ_CHAT_FALLBACK_MODELS, GROQ_CHAT_ROUTER } from "./chatModels.ts";`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "point the default completions URL at Groq",
    find: `const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";`,
    replace: `const CHAT_COMPLETIONS_URL = "https://api.groq.com/openai/v1/chat/completions";`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "re-point the model destructuring at Groq, tolerating a short chain",
    find: `const [FREE_LIGHTNING, FREE_ULTRA, FREE_FLINT, FREE_PARTICLE] = OPENROUTER_FREE_MODELS;`,
    replace: `const [FREE_LIGHTNING, FREE_ULTRA = FREE_LIGHTNING, FREE_FLINT = FREE_LIGHTNING, FREE_PARTICLE = FREE_LIGHTNING] = GROQ_CHAT_FALLBACK_MODELS;`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "re-point FREE_MODELS at Groq",
    find: `const FREE_MODELS = [\n  OPENROUTER_FREE_ROUTER,\n  ...OPENROUTER_FREE_MODELS,\n] as const;`,
    replace: `const FREE_MODELS = [\n  GROQ_CHAT_ROUTER,\n  ...GROQ_CHAT_FALLBACK_MODELS,\n] as const;`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "drop openrouter from the FinalAnswerProvider union",
    find: `export type FinalAnswerProvider = "groq" | "gemini" | "openrouter" | "badboy-native";`,
    replace: `export type FinalAnswerProvider = "groq" | "gemini" | "badboy-native";`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "replace the OpenRouter free-model guard with a provider-agnostic guard",
    find: `/** Only the dynamic free router and explicitly free model IDs are allowed on OpenRouter. */\nfunction isAllowedOpenRouterModel(model: string): boolean {\n  return model === OPENROUTER_FREE_ROUTER || model.endsWith(":free");\n}`,
    replace: `/** Reject retired and OpenRouter-era IDs; accept plain Groq model IDs. */\nfunction isAllowedChatModel(model: string): boolean {\n  if (!model || model.includes(":free") || model.startsWith("openrouter/")) return false;\n  return /^[a-zA-Z0-9._/-]{1,120}$/.test(model);\n}`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "drop the openRouterModels input from buildFinalAnswerCandidates",
    find: `export function buildFinalAnswerCandidates(input: {\n  groqModel?: string;\n  geminiModel?: string;\n  openRouterModels?: string[];\n}): FinalAnswerCandidate[] {`,
    replace: `export function buildFinalAnswerCandidates(input: {\n  groqModel?: string;\n  geminiModel?: string;\n}): FinalAnswerCandidate[] {`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "drop the OpenRouter candidate loop",
    find: `  for (const model of input.openRouterModels ?? []) {\n    if (!isAllowedOpenRouterModel(model)) continue;\n    candidates.push({ provider: "openrouter", model });\n  }\n`,
    replace: ``,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "drop openrouter from allowedProviders",
    find: `    const allowedProviders = ["openrouter", "gemini", "groq", "together", "cerebras", "sambanova", "mistral", "cloudflare", "cohere", "nvidia", "custom"];`,
    replace: `    const allowedProviders = ["gemini", "groq", "together", "cerebras", "sambanova", "mistral", "cloudflare", "cohere", "nvidia", "custom"];`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "generic error text",
    find: `  return payload.error?.message?.slice(0, 300) || \`OpenRouter returned HTTP \${status}.\`;`,
    replace: `  return payload.error?.message?.slice(0, 300) || \`Provider returned HTTP \${status}.\`;`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "default URL fallback",
    find: `      : OPENROUTER_URL;`,
    replace: `      : CHAT_COMPLETIONS_URL;`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "model guard call site",
    find: `    if (!provider && !options.groq && !isAllowedOpenRouterModel(model)) continue;`,
    replace: `    if (!provider && !options.groq && !isAllowedChatModel(model)) continue;`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "drop the OpenRouter referer header",
    find: `      ...(provider?.providerId === "openrouter" ? { "HTTP-Referer": "https://badboy-vs-versel-ai.app" } : {}),\n`,
    replace: ``,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "rename the SSE delta parser",
    find: `function parseOpenRouterDeltas(event: string): {`,
    replace: `function parseChatDeltas(event: string): {`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "rename the SSE delta parser call site",
    find: `            const parsed = parseOpenRouterDeltas(event);`,
    replace: `            const parsed = parseChatDeltas(event);`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "rename the enable flag on FinalAnswerProviders",
    find: `  /** False when the deployment has no OpenRouter key, so OpenRouter candidates are skipped. */\n  openRouterEnabled?: boolean;`,
    replace: `  /** False when the deployment has no Groq key, so Groq fallback candidates are skipped. */\n  groqFallbackEnabled?: boolean;`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "drop OPENROUTER_API_KEY from the Env interface",
    find: `  OPENROUTER_API_KEY?: string;\n`,
    replace: ``,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "drop the OpenRouter key read",
    find: `  const openRouterKey = env.OPENROUTER_API_KEY?.trim() ?? "";\n`,
    replace: ``,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "no server-side key is used for the default chain any more",
    find: `  const apiKey = provider ? suppliedProviderKey : openRouterKey;`,
    replace: `  const apiKey = provider ? suppliedProviderKey : "";`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "update the not-configured message",
    find: `    return jsonResponse({ code: "AI_NOT_CONFIGURED", error: "Configure at least one server-side AI provider (OpenRouter, Gemini, or Groq)." }, 503);`,
    replace: `    return jsonResponse({ code: "AI_NOT_CONFIGURED", error: "Configure at least one server-side AI provider (Groq or Gemini)." }, 503);`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "tool / multi-agent modes now require Groq instead of OpenRouter",
    find: `  if (!useNative && !apiKey && validation.value.mode !== "single") {\n    // Planner/executor/reviewer and tool calling keep the OpenRouter chain, so\n    // those modes still require its key; ordinary chat can run on Groq/Gemini.\n    return jsonResponse({ code: "AI_NOT_CONFIGURED", error: "OpenRouter is required for tool and multi-agent modes." }, 503);\n  }`,
    replace: `  if (!useNative && !apiKey && !groqKey && validation.value.mode !== "single") {\n    // Planner/executor/reviewer and tool calling run on the Groq chain, so\n    // those modes require a Groq key; ordinary chat can also use Gemini.\n    return jsonResponse({ code: "AI_NOT_CONFIGURED", error: "Groq is required for tool and multi-agent modes." }, 503);\n  }`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "flag name at the call site",
    find: `        openRouterEnabled: Boolean(openRouterKey),`,
    replace: `        groqFallbackEnabled: Boolean(groqKey),`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "candidate list construction without OpenRouter ranking",
    find: `        openRouterModels: answerProviders?.openRouterEnabled === false\n          ? []\n          : rankFastModelCandidates(selectAgentModels(messages).slice(0, 3), recentModelLatency),`,
    replace: `        groqModels: answerProviders?.groqFallbackEnabled === false\n          ? []\n          : rankFastModelCandidates(selectAgentModels(messages).slice(0, 3), recentModelLatency),`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "explicit provider path now reports groq",
    find: `    ? [{ provider: "openrouter", model: provider.model }]`,
    replace: `    ? [{ provider: "groq", model: provider.model }]`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "latency label no longer special-cases openrouter",
    find: `        const modelLabel = candidate.provider === "openrouter" ? model : \`\${candidate.provider}:\${model}\`;`,
    replace: `        const modelLabel = \`\${candidate.provider}:\${model}\`;`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "comment cleanup",
    find: `    // OpenRouter only serves the dynamic free router and explicitly free model IDs.`,
    replace: `    // Only live Groq model IDs are attempted.`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "comment cleanup",
    find: `    // Keep OpenRouter's latency bookkeeping keyed by model id exactly as\n        // before; other providers get a namespaced label so the ranking of\n        // OpenRouter free models is never polluted by Groq/Gemini timings.`,
    replace: `    // Latency bookkeeping is keyed per provider+model so one provider's\n        // timings never pollute another's ranking.`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "comment cleanup",
    find: `    // Groq is the fastest candidate, so it gets a shorter connect deadline; a\n    // provider that has not answered by then is skipped for Gemini/OpenRouter.`,
    replace: `    // Groq is the fastest candidate, so it gets a shorter connect deadline; a\n    // provider that has not answered by then is skipped for Gemini.`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "comment cleanup",
    find: `          // Fast/quiet chat and Voice may use Groq → Gemini → OpenRouter.`,
    replace: `          // Fast/quiet chat and Voice may use Groq → Gemini.`,
  },
  {
    file: "functions/api/agenticAssistant.ts",
    note: "comment cleanup",
    find: ` * Owner-approved order: Groq (fastest first token) → Gemini → OpenRouter's\n * latency-ranked free models as the last resort. A candidate only exists when\n * its server-side key is configured, so a single-provider deployment keeps its\n * current behaviour. Tool/agent and Developer turns keep the existing\n * OpenRouter chain because their tool-calling format must not change here.`,
    replace: ` * Owner-approved order: Groq (fastest first token) → Gemini. A candidate only\n * exists when its server-side key is configured, so a single-provider\n * deployment keeps its current behaviour. Tool/agent and Developer turns use\n * the same Groq chain.`,
  },

  // ─────────────────────────────────────────────────────────────
  // functions/api/[[path]].ts
  // ─────────────────────────────────────────────────────────────
  {
    file: "functions/api/[[path]].ts",
    note: "drop the OpenRouter base URL constant",
    find: `const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";`,
    replace: `const GROQ_BASE_URL_DEFAULT = "https://api.groq.com/openai/v1";`,
  },
  {
    file: "functions/api/[[path]].ts",
    note: "drop the OpenRouter model id constant",
    find: `const OPENROUTER_MODEL_ID = OPENROUTER_FREE_ROUTER;`,
    replace: `const DEFAULT_CHAT_MODEL_ID = GROQ_CHAT_ROUTER;`,
  },
];

/** Files that are deleted outright. */
const DELETIONS = [
  "functions/api/openrouterModels.ts",
  "functions/api/openrouterModels.test.ts",
];

/** Residual-token gate: these must not survive anywhere in functions/. */
const FORBIDDEN = [
  "openrouter",
  "OPENROUTER",
  "OpenRouter",
  "nemotron",
  "particle-ai",
  "recursive/flint",
];

function read(p) {
  return readFileSync(join(ROOT, p), "utf8");
}

function main() {
  const misses = [];
  const applied = [];
  /** @type {Map<string, string>} */
  const buffers = new Map();

  for (const edit of EDITS) {
    const path = join(ROOT, edit.file);
    if (!existsSync(path)) {
      misses.push(`${edit.file}: file not found`);
      continue;
    }
    const current = buffers.has(edit.file) ? buffers.get(edit.file) : read(edit.file);
    if (!current.includes(edit.find)) {
      misses.push(`${edit.file}: pattern not found → ${edit.note}`);
      continue;
    }
    const next = current.replace(edit.find, edit.replace);
    buffers.set(edit.file, next);
    applied.push(`${edit.file}: ${edit.note}`);
  }

  for (const file of DELETIONS) {
    if (!existsSync(join(ROOT, file))) {
      misses.push(`${file}: expected to delete but not found`);
    }
  }

  if (misses.length) {
    console.error(`\n✗ ${misses.length} pattern(s) did not match. Nothing was written.\n`);
    for (const m of misses) console.error(`  - ${m}`);
    console.error(
      `\nThe repository has drifted from the deployed bundle. Re-read the file,\n` +
        `update the matching entry in EDITS, and run again.\n`,
    );
    process.exit(1);
  }

  if (MODE === "check") {
    console.log(`✓ all ${applied.length} edits match, ${DELETIONS.length} deletions pending\n`);
    for (const a of applied) console.log(`  - ${a}`);
    console.log(`\nDry run only. Re-run with --apply to write.\n`);
    return;
  }

  for (const [file, content] of buffers) {
    writeFileSync(join(ROOT, file), content, "utf8");
    console.log(`  wrote ${file}`);
  }
  for (const file of DELETIONS) {
    unlinkSync(join(ROOT, file));
    console.log(`  deleted ${file}`);
  }

  // Residual scan
  const hits = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx|js|mjs|json|toml|md)$/.test(entry)) {
        const text = readFileSync(full, "utf8");
        for (const token of FORBIDDEN) {
          if (text.includes(token)) hits.push(`${full}: ${token}`);
        }
      }
    }
  };
  if (existsSync(join(ROOT, "functions"))) walk(join(ROOT, "functions"));

  if (hits.length) {
    console.warn(`\n⚠ ${hits.length} residual reference(s) still present:\n`);
    for (const h of hits) console.warn(`  - ${h}`);
    console.warn(`\nReview these manually — some may be intentional (e.g. RETIRED_CHAT_MODEL_IDS).\n`);
  } else {
    console.log(`\n✓ no residual OpenRouter references under functions/\n`);
  }
}

main();
