# Badboy007 — Skills & MCP Catalog (Implemented)

> **Status:** Built-in **metadata catalog + API + mobile client helper** in the Universal Capability Layer.
> **Runtime:** `GET /api/capabilities/catalog` · `functions/api/capabilityCatalog.ts`
> **UI:** Not wired to a screen yet; exposed through the API and `listCatalog()` client helper.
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

## Change policy

- Adding a category → update `capabilityCatalog.ts` + tests + this doc in the **same PR**.
- Wiring a real MCP → Owner configures at runtime (or a separate feature PR under CONTRIBUTING rules).
- Never hardcode provider URLs, API keys, or identity text into the catalog.

*Implemented 2026-12-29 — additive catalog + API + client helper; existing capability behaviour preserved.*
