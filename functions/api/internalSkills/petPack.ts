/**
 * Internal pet-pack skill (device bridge).
 *
 * Deterministic pet asset generation (pixel art -> SVG/PNG/GIF) and floating
 * assistant show/hide on the device. The floating overlay itself is the
 * existing Badboy Jarvis service; this skill does not download external pets.
 */
import { dispatchDeviceTool } from "./bridge.ts";
import { optionalString, requireString } from "./validation.ts";
import type { InternalSkillDefinition } from "./types.ts";

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,40}$/;
const FORMATS = new Set(["svg", "png", "gif"]);

function petName(inputs: Record<string, unknown>): string {
  return requireString(inputs, "name", { maxLength: 40, pattern: NAME_PATTERN });
}

function validateGrid(raw: string): string {
  const grid = raw.replace(/\r/g, "").trim();
  if (!grid || grid.length > 4096) throw new Error("Pet grid must be 1-4096 characters.");
  const rows = grid.split("\n");
  if (rows.length === 0 || rows.length > 64) throw new Error("Pet grid must have 1-64 rows.");
  const width = rows[0].length;
  if (width === 0 || width > 64) throw new Error("Pet grid must be 1-64 columns wide.");
  for (const row of rows) {
    if (row.length !== width) throw new Error("All pet grid rows must have the same width.");
    if (!/^[.#A-Za-z0-9]*$/.test(row)) throw new Error("Pet grid may use pixels (#), blanks (.), or palette letters.");
  }
  return grid;
}

function validatePalette(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const colors = raw.split(",").map((entry) => entry.trim()).filter(Boolean);
  if (colors.length === 0 || colors.length > 12) throw new Error("Palette must have 1-12 entries.");
  for (const color of colors) {
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error("Palette entries must be #RRGGBB colors.");
  }
  return colors.join(",");
}

export const petPackSkill: InternalSkillDefinition = {
  id: "pet_pack",
  name: "Pet Pack",
  nameBn: "পেট প্যাক",
  description: "Generate local pixel-art/SVG/PNG/GIF pet assets and control the Badboy floating assistant.",
  risk: "side_effect",
  requiresApproval: true,
  configured: () => true,
  notes: "Custom pet files are stored in the app sandbox; floating show/hide uses Badboy's built-in overlay service and needs Android overlay permission.",
  tools: [
    {
      name: "pet_generate",
      label: "Generate pet asset",
      description: "Generate a deterministic pixel-art asset (svg, png or gif) from a text grid.",
      sideEffecting: true,
      inputs: [
        { name: "name", type: "string", required: true, maxLength: 40, description: "Pet pack name" },
        { name: "grid", type: "string", required: true, maxLength: 4096, description: "Pixel grid rows using #, ., or palette letters" },
        { name: "format", type: "string", required: false, maxLength: 8, description: "svg, png or gif (default svg)" },
        { name: "palette", type: "string", required: false, maxLength: 200, description: "Comma-separated #RRGGBB colors" },
      ],
      async execute(inputs, context) {
        const name = petName(inputs);
        const grid = validateGrid(requireString(inputs, "grid", { maxLength: 4096, trim: false }));
        const format = (optionalString(inputs, "format", { maxLength: 8 }) ?? "svg").toLowerCase();
        if (!FORMATS.has(format)) throw new Error("format must be svg, png, or gif.");
        const palette = validatePalette(optionalString(inputs, "palette", { maxLength: 200 }));
        const result = await dispatchDeviceTool(context, "pet_pack", "pet_generate", {
          name,
          grid,
          format,
          ...(palette ? { palette } : {}),
        });
        return { output: result.output, source: "internal:pet_pack/pet_generate" };
      },
    },
    {
      name: "pet_set_pack",
      label: "Select pet pack",
      description: "Select a previously generated local pet pack as active.",
      sideEffecting: true,
      inputs: [{ name: "name", type: "string", required: true, maxLength: 40, description: "Pet pack name" }],
      async execute(inputs, context) {
        const name = petName(inputs);
        const result = await dispatchDeviceTool(context, "pet_pack", "pet_set_pack", { name });
        return { output: result.output, source: "internal:pet_pack/pet_set_pack" };
      },
    },
    {
      name: "pet_show",
      label: "Show floating pet",
      description: "Show the Badboy floating assistant overlay on the device.",
      sideEffecting: true,
      inputs: [],
      async execute(_inputs, context) {
        const result = await dispatchDeviceTool(context, "pet_pack", "pet_show", {});
        return { output: result.output, source: "internal:pet_pack/pet_show" };
      },
    },
    {
      name: "pet_hide",
      label: "Hide floating pet",
      description: "Hide the Badboy floating assistant overlay on the device.",
      sideEffecting: true,
      inputs: [],
      async execute(_inputs, context) {
        const result = await dispatchDeviceTool(context, "pet_pack", "pet_hide", {});
        return { output: result.output, source: "internal:pet_pack/pet_hide" };
      },
    },
  ],
};
