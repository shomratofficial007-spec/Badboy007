/**
 * Internal browser control skill (device bridge).
 *
 * The actual browser automation runs inside the Badboy app on the device
 * through a registered WebView controller; the Worker only validates inputs
 * (including the SSRF-safe URL check) and enqueues a bounded job. No external
 * browser MCP server is needed.
 */
import { assertSafeOutboundUrl } from "../capabilityGuard.ts";
import { dispatchDeviceTool } from "./bridge.ts";
import { optionalNumber, optionalString, requireString } from "./validation.ts";
import type { InternalSkillDefinition } from "./types.ts";

function validateSelector(value: string): string {
  const selector = value.trim();
  if (!selector || selector.length > 300) throw new Error("Selector must be 1-300 characters.");
  for (let i = 0; i < selector.length; i += 1) {
    const code = selector.charCodeAt(i);
    if (code < 32 || code === 127) throw new Error("Selector contains control characters.");
  }
  return selector;
}

export const browserControlSkill: InternalSkillDefinition = {
  id: "browser_control",
  name: "Browser Control",
  nameBn: "ব্রাউজার নিয়ন্ত্রণ",
  description: "Open, inspect, click, fill and capture pages in the Badboy in-app browser through the device bridge.",
  risk: "high_privilege",
  requiresApproval: true,
  configured: () => true,
  notes: "High-privilege device actions; every tool requires Owner & user approval. URLs are https-only public targets checked by the shared SSRF guard.",
  tools: [
    {
      name: "browser_open",
      label: "Open page",
      description: "Open a public https URL in the in-app browser.",
      sideEffecting: true,
      inputs: [{ name: "url", type: "string", required: true, maxLength: 2000, description: "Public https URL" }],
      async execute(inputs, context) {
        const rawUrl = requireString(inputs, "url", { maxLength: 2000 });
        const safe = assertSafeOutboundUrl(rawUrl);
        const result = await dispatchDeviceTool(context, "browser_control", "browser_open", { url: safe.toString() });
        return { output: result.output, source: "internal:browser_control/browser_open" };
      },
    },
    {
      name: "browser_read",
      label: "Read page text",
      description: "Read visible text/HTML from the current in-app browser page.",
      sideEffecting: false,
      inputs: [{ name: "max_chars", type: "number", required: false, description: "1-8000 characters (default 4000)" }],
      async execute(inputs, context) {
        const maxChars = optionalNumber(inputs, "max_chars", { integer: true, min: 1, max: 8000 }) ?? 4000;
        const result = await dispatchDeviceTool(context, "browser_control", "browser_read", { max_chars: maxChars });
        return { output: result.output, source: "internal:browser_control/browser_read" };
      },
    },
    {
      name: "browser_click",
      label: "Click element",
      description: "Click an element in the in-app browser page by CSS selector.",
      sideEffecting: true,
      inputs: [{ name: "selector", type: "string", required: true, maxLength: 300, description: "CSS selector" }],
      async execute(inputs, context) {
        const selector = validateSelector(requireString(inputs, "selector", { maxLength: 300 }));
        const result = await dispatchDeviceTool(context, "browser_control", "browser_click", { selector });
        return { output: result.output, source: "internal:browser_control/browser_click" };
      },
    },
    {
      name: "browser_fill",
      label: "Fill field",
      description: "Set the value of a form field in the in-app browser page.",
      sideEffecting: true,
      inputs: [
        { name: "selector", type: "string", required: true, maxLength: 300, description: "CSS selector" },
        { name: "text", type: "string", required: true, maxLength: 2000, description: "Text value" },
      ],
      async execute(inputs, context) {
        const selector = validateSelector(requireString(inputs, "selector", { maxLength: 300 }));
        const text = optionalString(inputs, "text", { maxLength: 2000, trim: false }) ?? "";
        const result = await dispatchDeviceTool(context, "browser_control", "browser_fill", { selector, text });
        return { output: result.output, source: "internal:browser_control/browser_fill" };
      },
    },
    {
      name: "browser_screenshot",
      label: "Capture screenshot",
      description: "Capture a bounded screenshot file from the in-app browser.",
      sideEffecting: false,
      inputs: [],
      async execute(_inputs, context) {
        const result = await dispatchDeviceTool(context, "browser_control", "browser_screenshot", {});
        return { output: result.output, source: "internal:browser_control/browser_screenshot" };
      },
    },
  ],
};
