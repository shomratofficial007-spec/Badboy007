/**
 * Internal image/video generation skill.
 *
 * Provider-backed: unconfigured until the Owner sets both
 * INTERNAL_IMAGE_VIDEO_ENDPOINT and INTERNAL_IMAGE_VIDEO_TOKEN Worker
 * bindings. Requests go through the shared SSRF guard and never log or echo
 * the token. Generation is side-effecting/cost-bearing and approval-gated.
 */
import { guardedFetchText } from "../capabilityGuard.ts";
import { optionalNumber, optionalString, requireString } from "./validation.ts";
import type { InternalSkillContext, InternalSkillDefinition } from "./types.ts";

function mediaConfigured(env: Record<string, string | undefined>): boolean {
  return Boolean(env.INTERNAL_IMAGE_VIDEO_ENDPOINT?.trim() && env.INTERNAL_IMAGE_VIDEO_TOKEN?.trim());
}

async function callMediaProvider(
  kind: "image" | "video",
  payload: Record<string, unknown>,
  context: InternalSkillContext,
) {
  const endpoint = context.env.INTERNAL_IMAGE_VIDEO_ENDPOINT?.trim() ?? "";
  const token = context.env.INTERNAL_IMAGE_VIDEO_TOKEN?.trim() ?? "";
  if (!endpoint || !token) {
    throw new Error("Image/video generation is not configured. Set INTERNAL_IMAGE_VIDEO_ENDPOINT and INTERNAL_IMAGE_VIDEO_TOKEN Worker bindings.");
  }
  const response = await guardedFetchText(context.fetcher, endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ kind, ...payload }),
    timeoutMs: 30_000,
    maxBytes: 1024 * 1024,
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Media provider returned HTTP ${response.status}.`);
  }
  let body: unknown;
  try {
    body = JSON.parse(response.text);
  } catch {
    body = { text: response.text.slice(0, 8_000) };
  }
  const result = { kind, providerConfigured: true, providerResponse: body };
  return { output: JSON.stringify(result), source: `internal:image_video_generation/${kind}`, raw: result };
}

export const imageVideoGenerationSkill: InternalSkillDefinition = {
  id: "image_video_generation",
  name: "Image & Video Generation",
  nameBn: "ছবি ও ভিডিও তৈরি",
  description: "Generate images or short videos through an Owner-configured provider endpoint.",
  risk: "side_effect",
  requiresApproval: true,
  configured: (env) => mediaConfigured(env as Record<string, string | undefined>),
  unconfiguredReason: "Image/video generation is not configured on this Worker. Required bindings: INTERNAL_IMAGE_VIDEO_ENDPOINT and INTERNAL_IMAGE_VIDEO_TOKEN.",
  notes: "Provider secrets stay server-side; cost-bearing calls require Owner & user approval.",
  tools: [
    {
      name: "generate_image",
      label: "Generate image",
      description: "Generate an image through the Owner-configured media provider.",
      sideEffecting: true,
      requiresApproval: true,
      inputs: [
        { name: "prompt", type: "string", required: true, maxLength: 2_000, description: "Image prompt (max 2,000 chars)" },
        { name: "aspect", type: "string", required: false, maxLength: 12, description: "Aspect ratio like 1:1 or 16:9" },
      ],
      async execute(inputs, context) {
        const prompt = requireString(inputs, "prompt", { maxLength: 2_000 });
        const aspect = optionalString(inputs, "aspect", { maxLength: 12, pattern: /^\d{1,2}:\d{1,2}$/ });
        return callMediaProvider("image", { prompt, ...(aspect ? { aspect } : {}) }, context);
      },
    },
    {
      name: "generate_video",
      label: "Generate video",
      description: "Generate a short video through the Owner-configured media provider.",
      sideEffecting: true,
      requiresApproval: true,
      inputs: [
        { name: "prompt", type: "string", required: true, maxLength: 2_000, description: "Video prompt (max 2,000 chars)" },
        { name: "duration_seconds", type: "number", required: false, description: "Clip length 1-30 seconds" },
      ],
      async execute(inputs, context) {
        const prompt = requireString(inputs, "prompt", { maxLength: 2_000 });
        const duration = optionalNumber(inputs, "duration_seconds", { integer: true, min: 1, max: 30 });
        return callMediaProvider("video", { prompt, ...(duration ? { duration_seconds: duration } : {}) }, context);
      },
    },
  ],
};
