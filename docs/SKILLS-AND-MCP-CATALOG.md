# Skills & MCP Catalog (Implemented)

Built-in **metadata catalog** of 12 categories in `functions/api/capabilityCatalog.ts`.

- No secrets/endpoints hardcoded
- Cascade unchanged: Connected → Adapter → Synthesized
- High-privilege categories are Connected-only + approval-required
- Owner still configures real MCP/adapter at runtime via Capabilities UI/API

## Categories

file_management, web_information, image_video_generation, browser_control, mini_app_development, reverse_engineering, pet_pack, language_translation, ui_design, content_classification, subagent, session_worktree

## API (requires Worker route patch)

`GET /api/capabilities/catalog` → `{ categories }` for verified Owner.

Add the route in `functions/api/[[path]].ts` before the existing capabilities block (see `listCapabilityCategories` import from `./capabilityCatalog.ts`).

## Tests

`pnpm --filter @workspace/functions test` includes `api/capabilityCatalog.test.ts`.
