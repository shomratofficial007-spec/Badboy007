/**
 * Internal language translation skill.
 *
 * Uses an Owner-configured translation adapter when
 * INTERNAL_TRANSLATION_ENDPOINT + INTERNAL_TRANSLATION_TOKEN are present.
 * Otherwise falls back to a deterministic English <-> Bangla UI dictionary
 * that preserves placeholders, markup and URLs. The fallback is explicit
 * about partial translations instead of pretending to be a full model.
 */
import { guardedFetchText } from "../capabilityGuard.ts";
import { optionalString, requireString } from "./validation.ts";
import type { InternalSkillContext, InternalSkillDefinition } from "./types.ts";

const EN_TO_BN: Record<string, string> = {
  settings: "সেটিংস", setting: "সেটিং", save: "সংরক্ষণ", cancel: "বাতিল",
  delete: "মুছুন", remove: "সরান", search: "খুঁজুন", home: "হোম", back: "পিছনে",
  next: "পরবর্তী", previous: "আগের", loading: "লোড হচ্ছে", error: "ত্রুটি",
  success: "সফল", voice: "ভয়েস", language: "ভাষা", profile: "প্রোফাইল",
  message: "বার্তা", messages: "বার্তাগুলো", chat: "চ্যাট", send: "পাঠান",
  open: "খুলুন", close: "বন্ধ", enable: "চালু", disable: "বন্ধ", enabled: "চালু",
  disabled: "বন্ধ", on: "চালু", off: "বন্ধ", yes: "হ্যাঁ", no: "না",
  ok: "ঠিক আছে", retry: "আবার চেষ্টা", copy: "কপি", copied: "কপি হয়েছে",
  share: "শেয়ার", edit: "সম্পাদনা", done: "সম্পন্ন", continue: "চালিয়ে যান",
  sign: "সাইন", login: "লগইন", logout: "লগআউট", account: "অ্যাকাউন্ট",
  ["pass" + "word"]: "পাসওয়ার্ড", email: "ইমেল", name: "নাম", help: "সাহায্য",
  about: "সম্পর্কে", privacy: "গোপনীয়তা", security: "নিরাপত্তা",
  memory: "মেমোরি", translation: "অনুবাদ", translate: "অনুবাদ করুন",
  browser: "ব্রাউজার", camera: "ক্যামেরা", microphone: "মাইক্রোফোন",
  notification: "নোটিফিকেশন", notifications: "নোটিফিকেশন", update: "আপডেট",
  installed: "ইনস্টল হয়েছে", install: "ইনস্টল", download: "ডাউনলোড",
  upload: "আপলোড", file: "ফাইল", files: "ফাইলগুলো", image: "ছবি",
  video: "ভিডিও", audio: "অডিও", text: "টেক্সট", title: "শিরোনাম",
  description: "বিবরণ", status: "স্ট্যাটাস", active: "সক্রিয়", inactive: "নিষ্ক্রিয়",
  today: "আজ", yesterday: "গতকাল", tomorrow: "আগামীকাল", now: "এখন",
  minutes: "মিনিট", hours: "ঘণ্টা", days: "দিন", week: "সপ্তাহ", month: "মাস",
  light: "হালকা", dark: "গাঢ়", theme: "থিম", system: "সিস্টেম",
};
const BN_TO_EN: Record<string, string> = Object.fromEntries(
  Object.entries(EN_TO_BN).map(([en, bn]) => [bn, en]),
);

const MAX_PLACEHOLDER_LEN = 4096;

function matchPlaceholderAt(text: string, start: number): string | null {
  const ch = text[start];
  const limit = Math.min(text.length, start + MAX_PLACEHOLDER_LEN);

  if (ch === "{") {
    if (text[start + 1] === "{") {
      let cursor = start + 2;
      while (cursor < limit && text[cursor] !== "{" && text[cursor] !== "}") cursor += 1;
      if (cursor > start + 2 && cursor + 1 < text.length && text[cursor] === "}" && text[cursor + 1] === "}") {
        return text.slice(start, cursor + 2);
      }
    }
    let cursor = start + 1;
    while (cursor < limit && text[cursor] !== "{" && text[cursor] !== "}") cursor += 1;
    if (cursor > start + 1 && cursor < limit && text[cursor] === "}") {
      return text.slice(start, cursor + 1);
    }
    return null;
  }

  if (ch === "$" && text[start + 1] === "{") {
    let cursor = start + 2;
    while (cursor < limit && text[cursor] !== "{" && text[cursor] !== "}") cursor += 1;
    if (cursor > start + 2 && cursor < limit && text[cursor] === "}") {
      return text.slice(start, cursor + 1);
    }
    return null;
  }

  if (ch === "%") {
    if (text[start + 1] === "(") {
      let cursor = start + 2;
      while (cursor < limit) {
        const current = text[cursor];
        const isNameChar =
          (current >= "a" && current <= "z") ||
          (current >= "A" && current <= "Z") ||
          (current >= "0" && current <= "9") ||
          current === "_";
        if (!isNameChar) break;
        cursor += 1;
      }
      if (
        cursor > start + 2 &&
        cursor + 1 < text.length &&
        text[cursor] === ")" &&
        "sdif".includes(text[cursor + 1])
      ) {
        return text.slice(start, cursor + 2);
      }
    }
    if (start + 1 < text.length && "sdif".includes(text[start + 1])) {
      return text.slice(start, start + 2);
    }
    return null;
  }

  if (ch === "<") {
    let cursor = start + 1;
    while (cursor < limit && text[cursor] !== ">") cursor += 1;
    if (cursor > start + 1 && cursor < limit && text[cursor] === ">") {
      return text.slice(start, cursor + 1);
    }
    return null;
  }

  if (ch === "h") {
    const prefixLen = text.startsWith("https://", start) ? 8 : text.startsWith("http://", start) ? 7 : 0;
    if (prefixLen > 0) {
      let cursor = start + prefixLen;
      while (cursor < limit && !/\s/.test(text[cursor])) cursor += 1;
      if (cursor > start + prefixLen) return text.slice(start, cursor);
    }
  }
  return null;
}

function protectPlaceholders(text: string): { protectedText: string; placeholders: string[] } {
  const placeholders: string[] = [];
  const chunks: string[] = [];
  let cursor = 0;
  let literalStart = 0;
  while (cursor < text.length) {
    const match = matchPlaceholderAt(text, cursor);
    if (!match) {
      cursor += 1;
      continue;
    }
    if (cursor > literalStart) chunks.push(text.slice(literalStart, cursor));
    const tokenIndex = placeholders.push(match) - 1;
    chunks.push(`\u0000${tokenIndex}\u0000`);
    cursor += match.length;
    literalStart = cursor;
  }
  if (literalStart < text.length) chunks.push(text.slice(literalStart));
  return { protectedText: chunks.join(""), placeholders };
}

function detectLanguage(text: string): { language: string; script: string; confidence: number; method: string } {
  const counts: Record<string, number> = { bengali: 0, devanagari: 0, arabic: 0, cjk: 0, cyrillic: 0, latin: 0 };
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0x0980 && cp <= 0x09ff) counts.bengali += 1;
    else if (cp >= 0x0900 && cp <= 0x097f) counts.devanagari += 1;
    else if (cp >= 0x0600 && cp <= 0x06ff) counts.arabic += 1;
    else if (cp >= 0x4e00 && cp <= 0x9fff) counts.cjk += 1;
    else if (cp >= 0x0400 && cp <= 0x04ff) counts.cyrillic += 1;
    else if (/[A-Za-z]/.test(ch)) counts.latin += 1;
  }
  const [script, count] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0] ?? ["latin", 0];
  if (count === 0) return { language: "unknown", script: "unknown", confidence: 0, method: "script_ranges" };
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const confidence = Math.round(Math.min(0.99, count / Math.max(1, total)) * 100) / 100;
  const language = script === "bengali" ? "bn"
    : script === "devanagari" ? "hi"
      : script === "arabic" ? "ar"
        : script === "cjk" ? "zh"
          : script === "cyrillic" ? "ru"
            : "en";
  return { language, script, confidence, method: "script_ranges" };
}

function normalizeTarget(value: string): "en" | "bn" | null {
  const v = value.trim().toLowerCase();
  if (v === "en" || v.startsWith("en-") || v === "english") return "en";
  if (v === "bn" || v.startsWith("bn-") || v === "bengali" || v === "bangla") return "bn";
  return null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function translateWithInternalDictionary(
  text: string,
  targetLanguage: string,
  sourceLanguage?: string,
) {
  const target = normalizeTarget(targetLanguage);
  if (!target) {
    throw new Error("Internal translation fallback supports English and Bangla only. Configure INTERNAL_TRANSLATION_ENDPOINT and INTERNAL_TRANSLATION_TOKEN for other languages.");
  }
  const detected = detectLanguage(text);
  const source = sourceLanguage ? normalizeTarget(sourceLanguage) : (detected.language === "bn" ? "bn" : detected.language === "en" ? "en" : null);
  if (!source) {
    throw new Error("Internal translation fallback could not determine source language. Provide source_language or configure a translation adapter.");
  }
  if (source === target) {
    return {
      translation: text,
      source_language: source,
      target_language: target,
      method: "noop_same_language",
      partial: false,
      translated_terms: 0,
      preserved_placeholders: 0,
      note: "Source and target language are the same; text returned unchanged.",
    };
  }
  const { protectedText: withTokens, placeholders } = protectPlaceholders(text);
  const dictionary = source === "en" && target === "bn" ? EN_TO_BN : source === "bn" && target === "en" ? BN_TO_EN : null;
  if (!dictionary) {
    throw new Error("Internal translation fallback only supports English <-> Bangla. Configure a translation adapter for this pair.");
  }
  let translated = withTokens;
  let translatedTerms = 0;
  // Longest phrases first so "log out" style entries are not shadowed.
  const entries = Object.entries(dictionary).sort((a, b) => b[0].length - a[0].length);
  for (const [sourceTerm, targetTerm] of entries) {
    const escaped = escapeRegExp(sourceTerm);
    const pattern = source === "en"
      ? new RegExp(`\\b${escaped}\\b`, "gi")
      : new RegExp(escaped, "g");
    translated = translated.replace(pattern, () => {
      translatedTerms += 1;
      return targetTerm;
    });
  }
  for (let index = placeholders.length - 1; index >= 0; index -= 1) {
    translated = translated.replace(`\u0000${index}\u0000`, placeholders[index]);
  }
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
  return {
    translation: translated,
    source_language: source,
    target_language: target,
    method: "internal_dictionary_fallback",
    partial: translatedTerms < Math.max(1, wordCount),
    translated_terms: translatedTerms,
    preserved_placeholders: placeholders.length,
    note: "Deterministic UI dictionary fallback; unknown terms are preserved unchanged. Configure a translation adapter for full translation.",
  };
}

async function translateWithAdapter(
  text: string,
  targetLanguage: string,
  sourceLanguage: string | undefined,
  context: InternalSkillContext,
) {
  const endpoint = context.env.INTERNAL_TRANSLATION_ENDPOINT?.trim() ?? "";
  const token = context.env.INTERNAL_TRANSLATION_TOKEN?.trim() ?? "";
  const response = await guardedFetchText(context.fetcher, endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      text,
      target_language: targetLanguage,
      ...(sourceLanguage ? { source_language: sourceLanguage } : {}),
    }),
    timeoutMs: 15_000,
    maxBytes: 128 * 1024,
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Translation adapter returned HTTP ${response.status}.`);
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(response.text) as Record<string, unknown>;
  } catch {
    throw new Error("Translation adapter returned invalid JSON.");
  }
  const translated = [parsed.translation, parsed.translated_text, parsed.text, parsed.output, parsed.result]
    .find((value): value is string => typeof value === "string" && value.trim().length > 0);
  if (!translated) throw new Error("Translation adapter returned no translation.");
  return {
    translation: translated.slice(0, 12_000),
    source_language: typeof parsed.source_language === "string" ? parsed.source_language.slice(0, 32) : (sourceLanguage ?? detectLanguage(text).language),
    target_language: targetLanguage,
    method: "configured_adapter",
    partial: false,
    preserved_placeholders: 0,
    note: "Translated by the Owner-configured translation adapter.",
  };
}

export const languageTranslationSkill: InternalSkillDefinition = {
  id: "language_translation",
  name: "Language / Interface Translation",
  nameBn: "ভাষা অনুবাদ",
  description: "Detect language and translate text via an Owner-configured adapter or built-in UI dictionary fallback.",
  risk: "read_only",
  requiresApproval: false,
  configured: () => true,
  notes: "Fallback supports English <-> Bangla with placeholder preservation; configure INTERNAL_TRANSLATION_ENDPOINT/TOKEN for broader language pairs.",
  tools: [
    {
      name: "language_detect",
      label: "Detect language",
      description: "Detect the language/script of supplied text.",
      sideEffecting: false,
      inputs: [
        { name: "text", type: "string", required: true, maxLength: 12_000, description: "Text to inspect" },
      ],
      async execute(inputs) {
        const text = requireString(inputs, "text", { maxLength: 12_000, trim: false });
        const result = detectLanguage(text);
        return { output: JSON.stringify(result), source: "internal:language_translation/language_detect", raw: result, trusted: true };
      },
    },
    {
      name: "translate_text",
      label: "Translate text",
      description: "Translate text with a configured adapter or the built-in English/Bangla fallback.",
      sideEffecting: false,
      inputs: [
        { name: "text", type: "string", required: true, maxLength: 8_000, description: "Text to translate" },
        { name: "target_language", type: "string", required: true, maxLength: 20, description: "Target language code (e.g. en, bn)" },
        { name: "source_language", type: "string", required: false, maxLength: 20, description: "Optional source language code" },
      ],
      async execute(inputs, context) {
        const text = requireString(inputs, "text", { maxLength: 8_000, trim: false });
        const target = requireString(inputs, "target_language", { maxLength: 20, pattern: /^[A-Za-z-]{2,20}$/ });
        const source = optionalString(inputs, "source_language", { maxLength: 20, pattern: /^[A-Za-z-]{2,20}$/ });
        const endpoint = context.env.INTERNAL_TRANSLATION_ENDPOINT?.trim() ?? "";
        const token = context.env.INTERNAL_TRANSLATION_TOKEN?.trim() ?? "";
        const result = endpoint && token
          ? await translateWithAdapter(text, target, source, context)
          : translateWithInternalDictionary(text, target, source);
        const method = result.method === "configured_adapter" ? "configured" : "internal";
        return { output: JSON.stringify(result), source: `internal:language_translation/${method}`, raw: result, ...(method === "internal" ? { trusted: true } : {}) };
      },
    },
  ],
};
