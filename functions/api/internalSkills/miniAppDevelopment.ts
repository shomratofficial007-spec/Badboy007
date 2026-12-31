/**
 * Internal mini-app development skill (device bridge).
 *
 * Creates, validates, runs, signs and installs local Badboy mini-apps in the
 * app's sandbox through the authenticated device bridge. Signing/installing
 * refers to the Badboy mini-app sandbox registry (not an Android system APK).
 */
import { dispatchDeviceTool } from "./bridge.ts";
import { MINI_APP_HTML_MAX_CHARS } from "./limits.ts";
import { optionalString, requireString } from "./validation.ts";
import type { InternalSkillDefinition } from "./types.ts";

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/;

function appName(inputs: Record<string, unknown>): string {
  return requireString(inputs, "name", { maxLength: 60, pattern: NAME_PATTERN });
}

export const miniAppDevelopmentSkill: InternalSkillDefinition = {
  id: "mini_app_development",
  name: "Mini-App Development",
  nameBn: "মিনি অ্যাপ তৈরি",
  description: "Create, validate, preview, sign and install local Badboy mini-apps on the device.",
  risk: "high_privilege",
  requiresApproval: true,
  configured: () => true,
  notes: "All five actions require Owner & user approval. Signing uses a device-held key; installation is into Badboy's local mini-app sandbox, not the Android package manager.",
  tools: [
    {
      name: "mini_app_create",
      label: "Create mini-app",
      description: "Create a local mini-app with a manifest and HTML entry file.",
      sideEffecting: true,
      inputs: [
        { name: "name", type: "string", required: true, maxLength: 60, description: "Mini-app name" },
        { name: "description", type: "string", required: false, maxLength: 300, description: "Short description" },
        { name: "html", type: "string", required: false, description: `Optional HTML entry (max ${MINI_APP_HTML_MAX_CHARS} chars)`, maxLength: MINI_APP_HTML_MAX_CHARS },
      ],
      async execute(inputs, context) {
        const name = appName(inputs);
        const description = optionalString(inputs, "description", { maxLength: 300 }) ?? "";
        const html = optionalString(inputs, "html", { maxLength: MINI_APP_HTML_MAX_CHARS, trim: false });
        const result = await dispatchDeviceTool(context, "mini_app_development", "mini_app_create", {
          name,
          description,
          ...(html !== undefined ? { html } : {}),
        });
        return { output: result.output, source: "internal:mini_app_development/mini_app_create" };
      },
    },
    {
      name: "mini_app_validate",
      label: "Validate mini-app",
      description: "Validate a local mini-app manifest and HTML entry.",
      sideEffecting: false,
      inputs: [
        { name: "name", type: "string", required: true, maxLength: 60, description: "Mini-app name" },
        { name: "html", type: "string", required: false, maxLength: MINI_APP_HTML_MAX_CHARS, description: `Optional HTML to validate instead of stored entry (max ${MINI_APP_HTML_MAX_CHARS} chars)` },
      ],
      async execute(inputs, context) {
        const name = appName(inputs);
        const html = optionalString(inputs, "html", { maxLength: MINI_APP_HTML_MAX_CHARS, trim: false });
        const result = await dispatchDeviceTool(context, "mini_app_development", "mini_app_validate", {
          name,
          ...(html !== undefined ? { html } : {}),
        });
        return { output: result.output, source: "internal:mini_app_development/mini_app_validate" };
      },
    },
    {
      name: "mini_app_run",
      label: "Run mini-app",
      description: "Run a local mini-app in Badboy's in-app preview host.",
      sideEffecting: true,
      inputs: [{ name: "name", type: "string", required: true, maxLength: 60, description: "Mini-app name" }],
      async execute(inputs, context) {
        const name = appName(inputs);
        const result = await dispatchDeviceTool(context, "mini_app_development", "mini_app_run", { name });
        return { output: result.output, source: "internal:mini_app_development/mini_app_run" };
      },
    },
    {
      name: "mini_app_sign",
      label: "Sign mini-app",
      description: "Sign the mini-app manifest with the device-held signing key.",
      sideEffecting: true,
      inputs: [{ name: "name", type: "string", required: true, maxLength: 60, description: "Mini-app name" }],
      async execute(inputs, context) {
        const name = appName(inputs);
        const result = await dispatchDeviceTool(context, "mini_app_development", "mini_app_sign", { name });
        return { output: result.output, source: "internal:mini_app_development/mini_app_sign" };
      },
    },
    {
      name: "mini_app_install",
      label: "Install mini-app",
      description: "Install a signed mini-app into Badboy's local mini-app sandbox registry.",
      sideEffecting: true,
      inputs: [{ name: "name", type: "string", required: true, maxLength: 60, description: "Mini-app name" }],
      async execute(inputs, context) {
        const name = appName(inputs);
        const result = await dispatchDeviceTool(context, "mini_app_development", "mini_app_install", { name });
        return { output: result.output, source: "internal:mini_app_development/mini_app_install" };
      },
    },
  ],
};
