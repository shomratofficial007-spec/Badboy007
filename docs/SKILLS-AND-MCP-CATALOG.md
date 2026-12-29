# Badboy007 — Skills & MCP Catalog

> **Status:** Documentation only (additive).  
> **Architecture rule:** Existing Universal Capability Layer remains the single source of truth.  
> **No hardcoding:** Nothing in this file is executed, registered at build time, or injected into prompts/runtime.  
> **How to use:** Owner can later connect real MCP servers or declare adapters/synthesized skills through the Capabilities UI / API. This catalog is the human-readable reference.

This document catalogs the skill and MCP categories that align with Badboy’s capability model (Connected MCP → Adapter → Synthesized).  
It is written to stay in harmony with `functions/api/capabilities.ts`, `migrations/0006_capabilities.sql`, `docs/AI-SUMMARY.md`, and `docs/USER-CAPABILITIES-BN.md`.

---

## Design principles (must remain true)

1. **No executable code in specs** — only declarative JSON.
2. **SSRF guard + rate limits** — all outbound traffic goes through the existing guarded path.
3. **Side-effecting steps require Owner & user approval**.
4. **Credentials never stored in D1, specs, or logs**.
5. **Chat never auto-runs write / MCP tools** — only explicit selection + approval.
6. **Unsupported conversions are reported honestly** — never saved as fake synthesized skills.

---

## 1. ফাইল পরিচালনা (File Management)

| Capability | Typical tools / primitives | Notes for Badboy |
|------------|----------------------------|------------------|
| পড়া (read) | `read`, file content fetch | Can be exposed via Connected MCP or synthesized `guarded_http_fetch` / local workspace adapters when available |
| লেখা (write) | `write`, create/overwrite | Side-effecting → requires Owner & user approval |
| সম্পাদনা (edit) | `edit`, patch | Side-effecting → approval required |
| টেক্সট খোঁজা (grep) | content search | Read-only preferred |
| নাম খোঁজা (glob) | path pattern match | Read-only preferred |
| শেল (shell) | command execution | High-risk; only via tightly scoped Connected MCP with explicit approval |

**Integration path:** Prefer Connected MCP that already implements safe file tools. Synthesized form limited to the whitelisted primitives in `PRIMITIVE_TOOLS`.

---

## 2. ওয়েব ও তথ্য সংগ্রহ (Web & Information Gathering)

| Capability | Typical tools | Notes for Badboy |
|------------|---------------|------------------|
| ওয়েবসার্চ (websearch) | search engines, result ranking | Already partially covered by approved everyday web search; can be extended via Connected MCP |
| ওয়েবপেজ কন্টেন্ট (webfetch / open_page) | fetch + extract text | Must go through `assertSafeOutboundUrl` + `guardedFetchText` |

**Integration path:** Connected MCP or Adapter over public search/docs APIs. All content wrapped with `wrapUntrusted`.

---

## 3. ছবি ও ভিডিও তৈরি (Image & Video Generation)

| Capability | Typical tools | Notes for Badboy |
|------------|---------------|------------------|
| ছবি তৈরি | `generate_image` / image models | External provider only; never embed secrets |
| ভিডিও তৈরি | `generate_video` | Same constraints; rate-limit and approval for cost-bearing calls |

**Integration path:** Connected MCP that talks to an approved image/video provider, or Adapter with declarative steps. Owner configures credentials server-side only.

---

## 4. ব্রাউজার নিয়ন্ত্রণ (Browser Control)

| Capability | Typical MCP | Notes for Badboy |
|------------|--------------|------------------|
| পেজ খোলা, ফিল্ড পূরণ, ক্লিক, স্ক্রিনশট | `browser_mcp` (Antigravity-style Android browser) | High privilege; must be Connected MCP with explicit Owner & user approval for every side-effecting action |

**Integration path:** Only as **Connected MCP**. Never synthesize browser automation from primitives.

---

## 5. মিনি অ্যাপ তৈরি (Mini-App Development)

| Capability | Typical MCP | Notes for Badboy |
|------------|--------------|------------------|
| মিনি-অ্যাপ তৈরি, রান, ভ্যালিডেট, সাইন, ইনস্টল | `mini_app_developer_mcp` | Platform-specific; treat as external Connected MCP |

**Integration path:** Connected MCP only. Badboy does not embed mini-app runtime.

---

## 6. রিভার্স ইঞ্জিনিয়ারিং (Reverse Engineering)

| Capability | Typical MCP / extension | Notes for Badboy |
|------------|-------------------------|------------------|
| APK / Flutter / React Native / Unity বিশ্লেষণ | `extension_rea` / `mcp-server-rea` | Extremely sensitive; only Connected MCP under Owner control |

**Integration path:** Connected MCP. No synthesized equivalent. All results treated as untrusted data.

---

## 7. পেট প্যাক (Pet Pack)

| Capability | Typical MCP | Notes for Badboy |
|------------|--------------|------------------|
| ফ্লোটিং পেট নিয়ন্ত্রণ, পিক্সেল-আর্ট / SVG / PNG / GIF থেকে পেট প্যাক | `pet_mcp` | Visual / overlay related; can complement existing Floating Assistant (Jarvis) if Owner connects it |

**Integration path:** Connected MCP. Does not replace the built-in floating bubble.

---

## 8. ভাষা অনুবাদ (Language / Interface Translation)

| Capability | Typical MCP | Notes for Badboy |
|------------|--------------|------------------|
| ইন্টারফেসের পাঠ্য অনুবাদ | `language_mcp` | Complements Badboy’s existing multi-language voice & chat support |

**Integration path:** Connected MCP or Adapter over a translation API. Output always untrusted-framed.

---

## 9. ইউআই ডিজাইন (UI Design)

| Capability | Typical tool | Notes for Badboy |
|------------|--------------|------------------|
| টেক্সট/ছবি থেকে ইউআই ডিজাইন ও ফ্রন্টএন্ড কোড | `stitch` | Design-time only; generated code is never auto-executed |

**Integration path:** Connected MCP or Adapter. Generated artifacts stay outside the production Worker path unless Owner explicitly promotes them through normal PR process.

---

## 10. কন্টেন্ট শ্রেণীবিভাগ (Content Classification)

| Capability | Typical tools | Notes for Badboy |
|------------|---------------|------------------|
| পাঠ্য/tags লেবেল, হ্যাঁ/না, রেটিং | `tools.classify` | Useful for moderation, routing, memory tagging |

**Integration path:** Can be Connected MCP, Adapter, or (when possible) a small synthesized skill using only whitelisted primitives.

---

## 11. সাবএজেন্ট (Sub-agent)

| Capability | Typical tools | Notes for Badboy |
|------------|---------------|------------------|
| গবেষণা বা বহুধাপের কাজের জন্য সহকারী এজেন্ট | `subagent` | Aligns with existing Developer Agent / multi-agent ideas; must respect engine isolation rules |

**Integration path:** Prefer existing Developer Agent engine selection. External sub-agent only as Connected MCP with clear boundary.

---

## 12. সেশন ও ওয়ার্কট্রি পরিচালনা (Session & Worktree)

| Capability | Typical tools | Notes for Badboy |
|------------|---------------|------------------|
| নতুন সেশন, ওয়ার্কট্রি তালিকা ও অপারেশন | `tools.opencode` | Development-time tooling; not part of end-user chat path |

**Integration path:** Connected MCP for developer workflows only. Never exposed to ordinary chat without explicit Owner configuration.

---

## How an Owner actually adds one of these

1. Go to **Capabilities** screen (or use the API under the Universal Capability Layer).
2. Choose **Connected** and supply a real MCP server URL (Streamable HTTP / JSON-RPC) that implements the desired tools.
3. Or choose **Adapter** / **Synthesized** when a declarative OpenAPI-style or primitive-based equivalent is sufficient.
4. Side-effecting operations still require **Owner & user approval** every time.
5. Credentials stay in Cloudflare Worker Secrets / secure server storage only.

No entry in this catalog is automatically registered. The catalog exists so Owner and agents can speak the same language when requesting or reviewing a new capability.

---

## Relationship to existing documents

| Document | Relationship |
|----------|--------------|
| `functions/api/capabilities.ts` | Runtime implementation of the three-source cascade |
| `migrations/0006_capabilities.sql` | D1 registry schema |
| `docs/AI-SUMMARY.md` | High-level product summary (update in the same PR if product behaviour changes) |
| `docs/USER-CAPABILITIES-BN.md` | End-user Bangla guide (update in the same PR if user-visible capabilities change) |
| This file | Developer / Owner reference catalog — additive only |

---

## Change policy

- Adding a new category or clarifying an existing one → update **this file only** (or also the two user-facing docs if the change becomes user-visible).
- Wiring a real MCP server or writing a declarative adapter → normal feature PR under the five strict rules in `CONTRIBUTING.md` / `AGENTS.md`.
- Never hardcode any of the names above into runtime defaults, system prompts, or identity files.

---

*Last updated: 2026-12-29 — pure documentation addition, no runtime impact.*
