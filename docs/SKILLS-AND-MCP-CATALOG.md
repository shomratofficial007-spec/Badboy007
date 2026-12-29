# Badboy007 — Skills & MCP Catalog (Implemented)

> **Status:** Built-in **metadata catalog + API + mobile client helper** in the Universal Capability Layer, plus **12 real built-in auto-skills** used automatically in Main Chat + Developer Mode.
> **Runtime:** `GET /api/capabilities/catalog` · `functions/api/capabilityCatalog.ts` · auto-skill prompt pack `functions/api/autoSkills.ts` + `artifacts/mobile/lib/assistant/autoSkills.ts`
> **UI:** The 12 categories are **not** listed as a screen, have no dedicated toggle, and are **not** stored in D1. Reverse Engineering (`extension_rea`) is not bundled/auto-installed; it works only if the Owner & user separately connect a capability/MCP through the Capabilities screen and approve its run.
> **No hardcoding of secrets/endpoints:** Owners still connect real MCP servers or declare adapters/synthesized skills through the existing cascade.

## Architecture (unchanged cascade)

1. **Connected** — real remote MCP (Streamable HTTP, JSON-RPC)
2. **Adapter** — declarative OpenAPI-style adapter
3. **Synthesized** — declarative skill from whitelisted `PRIMITIVE_TOOLS` only

Security invariants remain:
- Declarative JSON only (no eval / dynamic code)
- SSRF guard + rate limits on all outbound fetches
- External content framed with `wrapUntrusted`
- Side-effecting / high-privilege steps require **Owner & user** approval
- Credentials never in D1, specs, or logs
- Chat never auto-runs write/MCP tools without explicit selection + approval

## Built-in auto-skills (Main Chat + Developer Mode)

All 12 categories are automatically injected as routing/workflow guidance into the system prompt used by Main Chat and Developer Mode (Worker agentic route, Worker chat route, mobile configured-provider route, and on-device Local OmniRoute):

- No D1 rows, no D1 migration, no seeding; definitions are code-level only.
- No new UI listing for the 12 categories; they are applied automatically by the model.
- Auto-skills never grant tools or bypass the server allowlist. Each skill uses only tools actually registered/supplied for that request, states honest limits when a connected MCP/adapter/extension is missing, treats external output as untrusted data, and keeps side-effecting/high-privilege actions behind explicit **Owner & user** approval.
- **Reverse Engineering (`extension_rea`)** has no UI toggle (removed until a real integration exists). It is not bundled, downloaded, or installed automatically; auto-skill guidance only explains that a separately connected `extension_rea` MCP must be added via the Capabilities screen and run with Owner & user approval. Otherwise Badboy states the limitation honestly and never claims an APK was analyzed.
- Model-only skills such as translation, classification, and UI design text work directly; execution-backed categories use existing registered read-only tools or connected capabilities when available.

## Registered categories (12)

| id | Name (BN) | Preferred source | Risk | Approval |
|----|-----------|------------------|------|----------|
| `file_management` | File Management | connected | high_privilege | required |
| `web_information` | Web & Information | adapter | read_only | optional |
| `image_video_generation` | Image & Video | connected | side_effect | required |
| `browser_control` | Browser Control | connected only | high_privilege | required |
| `mini_app_development` | Mini-App Development | connected only | high_privilege | required |
| `reverse_engineering` | Reverse Engineering | connected only | high_privilege | required |
| `pet_pack` | Pet Pack | connected | side_effect | required |
| `language_translation` | Language Translation | adapter | read_only | optional |
| `ui_design` | UI Design | connected | side_effect | required |
| `content_classification` | Content Classification | synthesized | read_only | optional |
| `subagent` | Sub-agent | connected | side_effect | required |
| `session_worktree` | Session & Worktree | connected only | high_privilege | required |

## How registration works

- The catalog is **code-level metadata** (`CAPABILITY_CATEGORIES`). It is **not** auto-inserted into D1.
- Owner still registers capabilities through the existing intent / MCP endpoint / OpenAPI URL flow.
- `exampleSynthesizedSpec` entries (web fetch) only use whitelisted primitives and are executed by tests through the real declarative runner.
- High-privilege categories (`browser_control`, `mini_app_development`, `reverse_engineering`, `session_worktree`) allow **Connected only**.

## API

```http
GET /api/capabilities/catalog
```

Returns `{ categories: CapabilityCategory[] }` for a verified Owner. No secrets in the payload.

## Files

| Path | Role |
|------|------|
| `functions/api/capabilityCatalog.ts` | Catalog definitions + helpers |
| `functions/api/capabilityCatalog.test.ts` | Unit tests (12 ids, no secrets, whitelist) |
| `functions/api/capabilitiesWithCatalog.ts` | Route `GET /api/capabilities/catalog` wrapper imported by `[[path]].ts` |
| `artifacts/mobile/lib/assistant/capabilities.ts` | `listCatalog()` client |
| `functions/api/autoSkills.ts` | 12 built-in auto-skill definitions + bounded prompt builder |
| `functions/api/autoSkills.test.ts` | Auto-skill coverage, safety, REA gating tests |
| `artifacts/mobile/lib/assistant/autoSkills.ts` | Compact mobile/local auto-skill prompt pack |
| `artifacts/mobile/lib/assistant/autoSkills.test.ts` | Mobile auto-skill prompt tests |

## Change policy

- Adding a category → update `capabilityCatalog.ts` + tests + this doc in the **same PR**.
- Wiring a real MCP → Owner configures at runtime (or a separate feature PR under CONTRIBUTING rules).
- Changing an auto-skill category → update `capabilityCatalog.ts`, `functions/api/autoSkills.ts`, `artifacts/mobile/lib/assistant/autoSkills.ts`, tests and this doc together; never add D1 seeding or extra UI lists.
- Never hardcode provider URLs, API keys, or identity text into the catalog.
- Do not add prompt-only UI toggles for connected-only categories; the `extension_rea` toggle was removed until a real execution integration exists.

*Implemented 2026-12-29 — additive catalog + API + client helper, then 12 built-in auto-skills for Main Chat + Developer Mode with no D1 registration and no dedicated UI toggle; existing capability behaviour preserved.*
