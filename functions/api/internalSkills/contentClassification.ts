/**
 * Internal content classification skill: deterministic rule-based classifier.
 * No model or external provider is required; results are honest, explicit and
 * bounded. Input text is treated strictly as data.
 */
import { optionalNumber, optionalString, requireString } from "./validation.ts";
import type { InternalSkillDefinition } from "./types.ts";

const POSITIVE_WORDS = new Set([
  "good", "great", "excellent", "awesome", "love", "like", "happy", "helpful",
  "thanks", "thank", "perfect", "nice", "best", "amazing", "success", "fix",
  "works", "fixed", "smooth", "fast", "recommend", "ভালো", "ভাল", "সুন্দর",
  "ধন্যবাদ", "দারুণ", "চমৎকার", "সাহায্য", "খুশি", "পছন্দ",
]);
const NEGATIVE_WORDS = new Set([
  "bad", "terrible", "awful", "hate", "angry", "broken", "bug", "error", "fail",
  "failed", "crash", "crashes", "slow", "worst", "useless", "wrong", "problem",
  "issue", "poor", "disappointed", "খারাপ", "রাগ", "দুঃখ", "সমস্যা", "ত্রুটি",
  "ব্যর্থ", "বাজে", "কষ্ট", "ভুল",
]);
const REQUEST_WORDS = new Set([
  "please", "help", "can", "could", "would", "need", "want", "make", "create",
  "write", "fix", "show", "find", "explain", "দয়া", "করো", "করুন", "চাই", "লাগবে", "সাহায্য",
]);
const QUESTION_WORDS = new Set([
  "what", "why", "how", "when", "where", "who", "which", "is", "are", "do",
  "does", "can", "কি", "কী", "কেন", "কিভাবে", "কোথায়", "কখন", "কে",
]);
const TAG_DICTIONARY = [
  "billing", "payment", "refund", "bug", "crash", "login", "auth", "security",
  "performance", "slow", "ui", "design", "bug", "support", "urgent", "feature",
  "request", "mobile", "android", "ios", "web", "api", "network", "offline",
  "translation", "voice", "memory", "privacy", "backup", "install", "update",
];
const STOPWORDS = new Set([
  "the", "and", "for", "with", "this", "that", "from", "have", "has", "was",
  "were", "are", "but", "not", "you", "your", "our", "its", "it's", "into",
  "about", "there", "here", "then", "than", "them", "they", "will", "would",
  "can", "could", "should", "please", "just", "very", "a", "an", "to", "of",
  "in", "on", "at", "is", "be", "as", "by", "or", "if", "we", "i", "me", "my",
]);

function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []).filter(Boolean);
}

function countMatches(tokens: string[], dictionary: Set<string>): number {
  let score = 0;
  for (const token of tokens) if (dictionary.has(token)) score += 1;
  return score;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function classifyText(text: string, customLabels?: string) {
  const tokens = tokenize(text);
  const trimmed = text.trim();
  let labels: string[];
  if (customLabels) {
    labels = customLabels
      .split(",")
      .map((label) => label.trim())
      .filter(Boolean)
      .slice(0, 12)
      .map((label) => label.slice(0, 40));
  } else {
    labels = ["positive", "negative", "question", "request", "neutral"];
  }
  if (labels.length === 0) throw new Error("labels must contain at least one label.");

  const scores = new Map<string, number>();
  if (!customLabels) {
    scores.set("positive", countMatches(tokens, POSITIVE_WORDS));
    scores.set("negative", countMatches(tokens, NEGATIVE_WORDS));
    scores.set("question", countMatches(tokens, QUESTION_WORDS) + (trimmed.endsWith("?") || trimmed.includes("?") ? 1 : 0));
    scores.set("request", countMatches(tokens, REQUEST_WORDS));
    scores.set("neutral", 0.2);
  } else {
    const lowerText = trimmed.toLowerCase();
    for (const label of labels) {
      const normalized = label.toLowerCase();
      let score = 0;
      if (lowerText.includes(normalized)) score += 2;
      const labelTokens = tokenize(label);
      if (labelTokens.length > 0) {
        for (const lt of labelTokens) score += tokens.filter((token) => token === lt).length;
      }
      scores.set(label, score);
    }
  }

  const ranked = labels
    .map((label) => ({ label, score: scores.get(label) ?? 0 }))
    .sort((a, b) => b.score - a.score);
  const top = ranked[0];
  const total = ranked.reduce((sum, item) => sum + Math.max(0, item.score), 0);
  const confidence = total > 0 ? round2(Math.min(0.95, Math.max(0.35, top.score / total))) : 0.25;
  const rationale = top.score > 0
    ? `Matched ${top.score} deterministic signal(s) for "${top.label}".`
    : `No strong lexical signal; defaulted to "${top.label}" with low confidence.`;
  return {
    label: top.label,
    confidence,
    ranked: ranked.map((item) => ({ label: item.label, score: item.score })),
    rationale,
    method: "deterministic_rules",
    inputLength: text.length,
  };
}

function extractTags(text: string, maxLabels: number) {
  const tokens = tokenize(text);
  const counts = new Map<string, number>();
  for (const token of tokens) {
    if (token.length < 3 || STOPWORDS.has(token) || /^\d+$/.test(token)) continue;
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  for (const tag of TAG_DICTIONARY) {
    if (counts.has(tag)) counts.set(tag, (counts.get(tag) ?? 0) + 2);
  }
  const labels = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxLabels)
    .map(([tag, score]) => ({ tag, score }));
  return { labels, method: "deterministic_rules" };
}

function rateText(text: string) {
  const words = tokenize(text);
  const sentences = text.split(/[.!?।\n]+/).map((part) => part.trim()).filter(Boolean);
  const unique = new Set(words).size;
  const diversity = words.length > 0 ? round2(unique / words.length) : 0;
  const positive = countMatches(words, POSITIVE_WORDS);
  const negative = countMatches(words, NEGATIVE_WORDS);
  const sentiment = Math.max(-1, Math.min(1, (positive - negative) / Math.max(1, Math.min(words.length, 20))));
  let rating = 3;
  if (sentiment > 0.1) rating += 1;
  if (sentiment < -0.1) rating -= 1;
  if (words.length >= 8 && words.length <= 250) rating += 0.5;
  if (sentences.length >= 1 && sentences.length <= 12) rating += 0.5;
  rating = Math.max(1, Math.min(5, Math.round(rating)));
  return {
    rating,
    scale: "1-5",
    dimensions: {
      sentiment: round2(sentiment),
      lexicalDiversity: diversity,
      wordCount: words.length,
      sentenceCount: sentences.length,
    },
    rationale: "Heuristic rating from deterministic sentiment and length signals; not a human quality judgment.",
    method: "deterministic_rules",
  };
}

export const contentClassificationSkill: InternalSkillDefinition = {
  id: "content_classification",
  name: "Content Classification",
  nameBn: "কনটেন্ট শ্রেণীবিভাগ",
  description: "Label, tag, decide, and rate text with a deterministic rule-based classifier.",
  risk: "read_only",
  requiresApproval: false,
  configured: () => true,
  notes: "Runs entirely in the Worker; no external model or credential is required.",
  tools: [
    {
      name: "classify",
      label: "Classify text",
      description: "Classify text into sentiment/intent labels or Owner-supplied comma-separated labels.",
      sideEffecting: false,
      inputs: [
        { name: "text", type: "string", required: true, maxLength: 12_000, description: "Text to classify (max 12,000 chars)" },
        { name: "labels", type: "string", required: false, maxLength: 500, description: "Optional comma-separated custom labels" },
      ],
      async execute(inputs) {
        const text = requireString(inputs, "text", { maxLength: 12_000, trim: false });
        const labels = optionalString(inputs, "labels", { maxLength: 500 });
        const result = classifyText(text, labels);
        return { output: JSON.stringify(result), source: "internal:content_classification/classify", raw: result, trusted: true };
      },
    },
    {
      name: "label_text",
      label: "Extract labels",
      description: "Extract bounded topical tags from text.",
      sideEffecting: false,
      inputs: [
        { name: "text", type: "string", required: true, maxLength: 12_000, description: "Text to tag" },
        { name: "max_labels", type: "number", required: false, description: "1-12 labels (default 5)" },
      ],
      async execute(inputs) {
        const text = requireString(inputs, "text", { maxLength: 12_000, trim: false });
        const maxLabels = optionalNumber(inputs, "max_labels", { integer: true, min: 1, max: 12 }) ?? 5;
        const result = extractTags(text, maxLabels);
        return { output: JSON.stringify(result), source: "internal:content_classification/label_text", raw: result, trusted: true };
      },
    },
    {
      name: "rate_content",
      label: "Rate content",
      description: "Return a deterministic 1-5 heuristic content rating with dimensions.",
      sideEffecting: false,
      inputs: [
        { name: "text", type: "string", required: true, maxLength: 12_000, description: "Text to rate" },
      ],
      async execute(inputs) {
        const text = requireString(inputs, "text", { maxLength: 12_000, trim: false });
        const result = rateText(text);
        return { output: JSON.stringify(result), source: "internal:content_classification/rate_content", raw: result, trusted: true };
      },
    },
  ],
};
