/**
 * Internal UI design skill: deterministic design-time template generator.
 * Produces a structured design spec and frontend code as text. Generated code
 * is never executed by the Worker; no provider credential is required.
 */
import { optionalBoolean, optionalString, requireString } from "./validation.ts";
import type { InternalSkillDefinition } from "./types.ts";

type Framework = "html" | "react" | "react-native";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeJsxText(value: string): string {
  return value.replace(/[{}<>]/g, (char) => `{${JSON.stringify(char)}}`);
}

function titleFromDescription(description: string): string {
  const cleaned = description.replace(/\s+/g, " ").trim();
  return (cleaned.length > 64 ? `${cleaned.slice(0, 61)}…` : cleaned) || "Generated screen";
}

function slugTitle(title: string): string {
  return title.replace(/[^A-Za-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean).slice(0, 4)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ") || "Generated Screen";
}

function buildHtml(title: string, description: string, dark: boolean) {
  const safeTitle = escapeHtml(title);
  const safeDescription = escapeHtml(description);
  const background = dark ? "#071426" : "#f7fafc";
  const surface = dark ? "#0e2138" : "#ffffff";
  const foreground = dark ? "#f5f8ff" : "#102033";
  const muted = dark ? "#a8bdd3" : "#52657a";
  const accent = dark ? "#22d3ee" : "#0369a1";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle}</title>
  <style>
    :root { color-scheme: ${dark ? "dark" : "light"}; --bg: ${background}; --surface: ${surface}; --text: ${foreground}; --muted: ${muted}; --accent: ${accent}; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
    main { max-width: 960px; margin: 0 auto; padding: 24px 16px 48px; display: grid; gap: 16px; }
    header, section, footer { background: var(--surface); border: 1px solid color-mix(in srgb, var(--muted) 28%, transparent); border-radius: 16px; padding: 20px; }
    h1 { margin: 0 0 8px; font-size: clamp(1.6rem, 4vw, 2.4rem); line-height: 1.15; }
    p { color: var(--muted); margin: 0; }
    .actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 16px; }
    button, a.button { appearance: none; border: 0; border-radius: 12px; padding: 10px 16px; font: inherit; font-weight: 700; cursor: pointer; background: var(--accent); color: #04111f; text-decoration: none; min-height: 44px; display: inline-flex; align-items: center; justify-content: center; }
    button.secondary { background: transparent; color: var(--text); border: 1px solid var(--muted); }
    :focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
    @media (min-width: 720px) { main { grid-template-columns: 1fr 1fr; padding-top: 40px; } header, footer, .span { grid-column: 1 / -1; } }
  </style>
</head>
<body>
  <main>
    <header>
      <h1>${safeTitle}</h1>
      <p>${safeDescription}</p>
      <div class="actions">
        <button type="button">Primary action</button>
        <button type="button" class="secondary">Secondary action</button>
      </div>
    </header>
    <section class="span" aria-labelledby="details-heading">
      <h2 id="details-heading">Overview</h2>
      <p>Responsive, keyboard-accessible layout generated at design time. Replace placeholder copy with real content and connect actions.</p>
    </section>
    <section aria-labelledby="states-heading">
      <h2 id="states-heading">States</h2>
      <p>Includes visible focus rings, 44px targets, and light/dark color tokens.</p>
    </section>
    <section aria-labelledby="next-heading">
      <h2 id="next-heading">Next steps</h2>
      <p>Add data loading, empty/error states, and localization. Never paste untrusted HTML into this template.</p>
    </section>
    <footer><p>Design-time preview only.</p></footer>
  </main>
</body>
</html>`;
}

function buildReact(componentName: string, title: string, description: string, dark: boolean) {
  const safeTitle = escapeJsxText(title);
  const safeDescription = escapeJsxText(description);
  return `import React from "react";

export default function ${componentName}() {
  const dark = ${dark ? "true" : "false"};
  return (
    <main className={dark ? "ui-screen dark" : "ui-screen"}>
      <style>{\`
        .ui-screen { min-height: 100%; padding: 24px; font-family: system-ui, sans-serif; background: \${dark ? "#071426" : "#f7fafc"}; color: \${dark ? "#f5f8ff" : "#102033"}; }
        .ui-card { background: \${dark ? "#0e2138" : "#ffffff"}; border-radius: 16px; padding: 20px; display: grid; gap: 12px; }
        .ui-actions { display: flex; gap: 12px; flex-wrap: wrap; }
        button { min-height: 44px; border-radius: 12px; border: 0; padding: 10px 16px; font-weight: 700; background: #22d3ee; color: #04111f; cursor: pointer; }
        button:focus-visible { outline: 3px solid #0369a1; outline-offset: 2px; }
      \`}</style>
      <section className="ui-card" aria-labelledby="screen-title">
        <h1 id="screen-title">${safeTitle}</h1>
        <p>${safeDescription}</p>
        <div className="ui-actions">
          <button type="button">Primary action</button>
          <button type="button">Secondary action</button>
        </div>
      </section>
    </main>
  );
}
`;
}

function buildReactNative(componentName: string, title: string, description: string, dark: boolean) {
  const safeTitle = escapeJsxText(title);
  const safeDescription = escapeJsxText(description);
  return `import React from "react";
import { Pressable, SafeAreaView, StyleSheet, Text, View } from "react-native";

export default function ${componentName}() {
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.card} accessibilityRole="summary">
        <Text style={styles.title} accessibilityRole="header">${safeTitle}</Text>
        <Text style={styles.body}>${safeDescription}</Text>
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" style={styles.primary} onPress={() => undefined}>
            <Text style={styles.primaryText}>Primary action</Text>
          </Pressable>
          <Pressable accessibilityRole="button" style={styles.secondary} onPress={() => undefined}>
            <Text style={styles.secondaryText}>Secondary action</Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 24, backgroundColor: "${dark ? "#071426" : "#f7fafc"}" },
  card: { gap: 12, padding: 20, borderRadius: 16, backgroundColor: "${dark ? "#0e2138" : "#ffffff"}" },
  title: { fontSize: 24, fontWeight: "800", color: "${dark ? "#f5f8ff" : "#102033"}" },
  body: { fontSize: 15, lineHeight: 22, color: "${dark ? "#a8bdd3" : "#52657a"}" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 8 },
  primary: { minHeight: 44, borderRadius: 12, paddingHorizontal: 16, alignItems: "center", justifyContent: "center", backgroundColor: "#22d3ee" },
  primaryText: { fontWeight: "700", color: "#04111f" },
  secondary: { minHeight: 44, borderRadius: 12, paddingHorizontal: 16, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#52657a" },
  secondaryText: { fontWeight: "700", color: "${dark ? "#f5f8ff" : "#102033"}" },
});
`;
}

function generateDesign(description: string, framework: Framework, dark: boolean) {
  const title = titleFromDescription(description);
  const componentName = slugTitle(title).replace(/\s+/g, "") || "GeneratedScreen";
  const code = framework === "html"
    ? buildHtml(title, description, dark)
    : framework === "react"
      ? buildReact(componentName, title, description, dark)
      : buildReactNative(componentName, title, description, dark);
  return {
    title,
    componentName,
    framework,
    darkMode: dark,
    designSpec: {
      layout: framework === "react-native" ? "single-column mobile" : "responsive grid with stacked mobile",
      typography: { heading: "clamp(1.6rem, 4vw, 2.4rem) / 800", body: "15-16px / 1.5" },
      palette: dark
        ? { background: "#071426", surface: "#0e2138", text: "#f5f8ff", muted: "#a8bdd3", accent: "#22d3ee" }
        : { background: "#f7fafc", surface: "#ffffff", text: "#102033", muted: "#52657a", accent: "#0369a1" },
      accessibility: ["semantic landmarks", "visible focus ring", "44px touch targets", "color contrast tokens"],
      states: ["default", "loading", "empty", "error", "disabled"],
    },
    code,
    designTimeOnly: true,
    note: "Generated code is text only and is never executed or deployed by the Worker.",
  };
}

function parseFramework(value: string | undefined): Framework {
  const normalized = (value ?? "html").trim().toLowerCase();
  if (normalized === "html" || normalized === "react" || normalized === "react-native") return normalized;
  throw new Error("framework must be html, react, or react-native.");
}

function designInputs() {
  return [
    { name: "description", type: "string" as const, required: true, maxLength: 2_000, description: "Screen or component requirements" },
    { name: "framework", type: "string" as const, required: false, maxLength: 20, description: "html, react, or react-native (default html)" },
    { name: "dark_mode", type: "boolean" as const, required: false, description: "Use dark color tokens" },
  ];
}

export const uiDesignSkill: InternalSkillDefinition = {
  id: "ui_design",
  name: "UI Design",
  nameBn: "ইউআই ডিজাইন",
  description: "Generate a design spec and frontend code scaffold at design time from text requirements.",
  risk: "side_effect",
  requiresApproval: true,
  configured: () => true,
  notes: "Deterministic template generator; no external design provider or credential is required.",
  tools: [
    {
      name: "stitch_design",
      label: "Generate UI design",
      description: "Create a design spec and responsive frontend scaffold.",
      sideEffecting: false,
      requiresApproval: true,
      inputs: designInputs(),
      async execute(inputs) {
        const description = requireString(inputs, "description", { maxLength: 2_000 });
        const framework = parseFramework(optionalString(inputs, "framework", { maxLength: 20 }));
        const dark = optionalBoolean(inputs, "dark_mode") ?? false;
        const result = generateDesign(description, framework, dark);
        return { output: JSON.stringify(result), source: "internal:ui_design/stitch_design", raw: result, trusted: true };
      },
    },
    {
      name: "stitch_export_code",
      label: "Export UI code",
      description: "Export frontend code scaffold for the described screen.",
      sideEffecting: false,
      requiresApproval: true,
      inputs: designInputs(),
      async execute(inputs) {
        const description = requireString(inputs, "description", { maxLength: 2_000 });
        const framework = parseFramework(optionalString(inputs, "framework", { maxLength: 20 }));
        const dark = optionalBoolean(inputs, "dark_mode") ?? false;
        const result = generateDesign(description, framework, dark);
        return {
          output: JSON.stringify({ framework, code: result.code, designTimeOnly: true }),
          source: "internal:ui_design/stitch_export_code",
          raw: result,
          trusted: true,
        };
      },
    },
  ],
};
