/**
 * Internal reverse-engineering skill.
 *
 * - Worker-side static analyzer over supplied metadata/text (no code
 *   execution, no external download, no secret exfiltration).
 * - Device-side bounded package inspection through the authenticated device
 *   bridge (reads a sandboxed file; never executes it).
 *
 * All analysis output is treated as untrusted data by the caller.
 */
import { dispatchDeviceTool } from "./bridge.ts";
import { optionalString, requireString } from "./validation.ts";
import type { InternalSkillContext, InternalSkillDefinition } from "./types.ts";

const MAX_ANALYSIS_CHARS = 14_000;
const MAX_REPORT_STRINGS = 20;

export interface ReverseEngineeringReport {
  kind: string;
  inputBytes: number;
  sha256: string | null;
  frameworks: string[];
  indicators: string[];
  riskSignals: string[];
  stringCount: number;
  sampleStrings: string[];
  limitations: string[];
}

async function sha256Hex(text: string): Promise<string | null> {
  try {
    if (!globalThis.crypto?.subtle) return null;
    const data = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

function redactPotentialSecret(value: string): string {
  return value
    .replace(/(?:bearer\s+)[A-Za-z0-9._~+/-]{8,}/gi, "Bearer [REDACTED]")
    .replace(/\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password)\s*[:=]\s*\S+/gi, "[REDACTED_SECRET]")
    .replace(/\b(?:sk|pk|ghp|gho|xox[baprs])_[A-Za-z0-9]{8,}\b/g, "[REDACTED_TOKEN]")
    .replace(/\b[A-Za-z0-9+/]{32,}={0,2}\b/g, "[REDACTED_BLOB]");
}

export function analyzePackageText(text: string, kind = "metadata"): ReverseEngineeringReport {
  const lower = text.toLowerCase();
  const frameworks: string[] = [];
  if (/libflutter\.so|flutter_assets|io\.flutter|flutteractivity/.test(lower)) frameworks.push("Flutter");
  if (/libreactnativejni\.so|index\.android\.bundle|com\.facebook\.react|react-native/.test(lower)) frameworks.push("React Native");
  if (/libunity\.so|unityplayer|assets\/bin\/data/.test(lower)) frameworks.push("Unity");
  if (/cordova|capacitor|ionic/.test(lower)) frameworks.push("Cordova/Capacitor");
  if (/classes\.dex|androidmanifest\.xml|application\/vnd\.android\.package-archive/.test(lower)) frameworks.push("Android");
  if (/package\.json|node_modules|electron\.asar/.test(lower)) frameworks.push("Node/Electron");
  if (frameworks.length === 0 && (/class |interface |extends |public |private |#include|\bdef \b/.test(text))) {
    frameworks.push("Source/Text");
  }

  const indicators: string[] = [];
  const riskSignals: string[] = [];
  const addIndicator = (re: RegExp, label: string) => {
    if (re.test(text)) indicators.push(label);
  };
  addIndicator(/AndroidManifest\.xml/i, "Android manifest present");
  addIndicator(/classes\.dex/i, "DEX bytecode present");
  addIndicator(/assets\/index\.android\.bundle|index\.android\.bundle/i, "React Native JS bundle present");
  addIndicator(/libflutter\.so/i, "Flutter native library present");
  addIndicator(/libunity\.so/i, "Unity native library present");
  addIndicator(/https?:\/\/[^\s"'<>]+/i, "Embedded URL strings present");
  addIndicator(/\b(?:api[_-]?key|access[_-]?token|secret|password)\b/i, "Secret-like keyword present (values not extracted)");
  if (/usescleartexttraffic\s*=\s*["']?true|cleartext/i.test(text)) riskSignals.push("Cleartext traffic enabled");
  if (/android:debuggable\s*=\s*["']?true|debuggable/i.test(text)) riskSignals.push("Debuggable flag present");
  if (/android:allowbackup\s*=\s*["']?true|allowbackup/i.test(text)) riskSignals.push("Backup allowed");
  if (/exported\s*=\s*["']?true|android:exported\s*=\s*["']?true/i.test(text)) riskSignals.push("Exported component declared");
  if (/webView\.addJavascriptInterface|setJavaScriptEnabled\(\s*true\s*\)|addjavascriptinterface/i.test(text)) riskSignals.push("WebView JavaScript bridge usage");
  if (/\.(so)\b/i.test(text) && /lib[^/\s]+\.so/i.test(text)) indicators.push("Native shared libraries referenced");

  const strings = text.match(/[\x20-\x7e]{6,}/g) ?? [];
  const samples: string[] = [];
  const seen = new Set<string>();
  for (const raw of strings) {
    const safe = redactPotentialSecret(raw.trim()).slice(0, 120);
    if (!safe || seen.has(safe) || /REDACTED/.test(safe)) continue;
    seen.add(safe);
    samples.push(safe);
    if (samples.length >= MAX_REPORT_STRINGS) break;
  }

  return {
    kind,
    inputBytes: new TextEncoder().encode(text).byteLength,
    sha256: null,
    frameworks: [...new Set(frameworks)],
    indicators: [...new Set(indicators)],
    riskSignals: [...new Set(riskSignals)],
    stringCount: strings.length,
    sampleStrings: samples,
    limitations: [
      "Static text/metadata signals only; no packages are executed or decompiled.",
      "Absence of a signal is not proof that a framework or risk is absent.",
    ],
  };
}

async function analyzeWithHash(text: string, kind: string): Promise<ReverseEngineeringReport> {
  const report = analyzePackageText(text, kind);
  report.sha256 = await sha256Hex(text);
  return report;
}

function validateDevicePath(raw: string): string {
  const path = raw.trim();
  if (!path || path.length > 240) throw new Error("Package path is invalid.");
  if (path.startsWith("/") || path.includes("\\") || path.includes("..")) {
    throw new Error("Package path must be a relative sandbox path without '..'.");
  }
  if (!/^[A-Za-z0-9._/-]+$/.test(path)) throw new Error("Package path contains unsupported characters.");
  return path;
}

export const reverseEngineeringSkill: InternalSkillDefinition = {
  id: "reverse_engineering",
  name: "Reverse Engineering",
  nameBn: "রিভার্স ইঞ্জিনিয়ারিং",
  description: "Static metadata/package analyzer on the Worker plus bounded sandbox package inspection on the device.",
  risk: "high_privilege",
  requiresApproval: true,
  configured: () => true,
  notes: "No external REA tool is required or downloaded. Analysis is static and non-executing; output is untrusted data.",
  tools: [
    {
      name: "analyze_metadata",
      label: "Analyze metadata",
      description: "Analyze manifest/text metadata for framework and risk signals (static only).",
      sideEffecting: false,
      inputs: [
        { name: "text", type: "string", required: true, maxLength: MAX_ANALYSIS_CHARS, description: "Manifest or text metadata (max 14,000 chars)" },
        { name: "kind", type: "string", required: false, maxLength: 40, description: "Optional label (manifest, strings, source)" },
      ],
      async execute(inputs) {
        const text = requireString(inputs, "text", { maxLength: MAX_ANALYSIS_CHARS, trim: false });
        const kind = optionalString(inputs, "kind", { maxLength: 40 }) ?? "metadata";
        const report = await analyzeWithHash(text, kind);
        return { output: JSON.stringify(report), source: "internal:reverse_engineering/analyze_metadata", raw: report };
      },
    },
    {
      name: "inspect_package_file",
      label: "Inspect package file",
      description: "Queue a bounded static inspection of a sandboxed package file on the device.",
      sideEffecting: false,
      inputs: [
        { name: "path", type: "string", required: true, maxLength: 240, description: "Relative sandbox file path" },
        { name: "kind", type: "string", required: false, maxLength: 40, description: "Optional package kind hint" },
      ],
      async execute(inputs, context) {
        const path = validateDevicePath(requireString(inputs, "path", { maxLength: 240 }));
        const kind = optionalString(inputs, "kind", { maxLength: 40 }) ?? "auto";
        const result = await dispatchDeviceTool(context, "reverse_engineering", "inspect_package_file", { path, kind });
        return { output: result.output, source: "internal:reverse_engineering/inspect_package_file" };
      },
    },
  ],
};
