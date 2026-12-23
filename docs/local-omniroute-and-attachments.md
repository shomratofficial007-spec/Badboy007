# Local OmniRoute and private attachments

## Local-first Agentic routing

Open Badboy AI **Settings → Provider Manager → Local OmniRoute** and configure:

- **Base URL:** for OmniRoute running in Termux on the same Android phone, use `http://127.0.0.1:20128/v1` (OmniRoute's documented default port; replace `20128` if your instance uses another port).
- **Model ID:** use the exact model ID exposed by the router's Groq-compatible `/models` endpoint.
- **Local API key:** required by OmniRoute; store its Bearer key in Android Secure Storage. It is sent directly to the local endpoint in the Authorization header.
- **Groq backup:** save a Groq API key in Provider Manager (Secure Storage) and keep the backup model as a live plain Groq model ID such as `qwen/qwen3.8-27b`. Retired free-router IDs, `:free` model IDs and GPT-named models are rejected for this route.

The local route sends Planner, Tool Calling, Executor, Reviewer, and Synthesizer requests directly from the phone to `/chat/completions`. Read-only integration tools are initiated by the on-device orchestrator through the existing owner-authenticated Worker adapters.

The Groq backup is sent through the owner-authenticated Worker agent proxy (`providerId: "groq"`, Groq endpoint and model) and is used only when the local route fails before a tool call has been attempted and before any final text is emitted. If a tool has already run or final text has started streaming, the workflow stops instead of replaying it on another provider. The chat UI displays the active route and the reason for a Groq backup fallback.

### Network constraints

- Only loopback or private LAN hosts are accepted over HTTP or HTTPS; public hosts are rejected for the Local OmniRoute route.
- **Android release platform cleartext policy (Owner decision, 2026-12-17):** release builds keep cleartext disabled globally and use a loopback-only `network_security_config` that permits plain HTTP only to `localhost` and `127.0.0.1`. This keeps the app-local terminal server (`http://127.0.0.1:3000`) working on Android 9+ without enabling manifest-wide cleartext traffic. Debug variants keep Expo's debug-only cleartext override for local Metro/LAN development servers.
- As a consequence, **private-LAN OmniRoute over plain `http://` (for example `http://192.168.1.20:20128/v1`) is blocked by Android in release builds**. The app still accepts the URL shape at validation time, but the OS rejects the cleartext connection; use `https://` for a private-LAN OmniRoute endpoint (or keep OmniRoute on the same phone over loopback HTTP). This is a deliberate narrow policy decision, not an accidental regression — revisit only with an explicit Owner decision.
- The app-level `normalizeProviderBaseUrl` check rejects plain HTTP for every external provider, and `normalizeLocalOmniRouteBaseUrl` rejects public hosts, credentials, query strings, and fragments, so Badboy AI itself never sends cleartext to a public host.
- If another phone on the same Wi-Fi must reach the router phone, use the router phone's private LAN IP and configure OmniRoute to listen on that LAN interface. Keep the port private; never port-forward it to the public internet. HTTPS is required for LAN access.
- Keep the Termux OmniRoute process running while using Local OmniRoute. The app cannot keep a stopped Termux process alive.
- Android Secure Storage is device-local. Save the Local OmniRoute Bearer key and Groq backup API key separately on every phone that will use the app.

## Attachment support

The chat picker accepts:

- Images: PNG, JPEG, WebP
- Text documents: TXT, Markdown, CSV, JSON

Limits are 1 MB per file, four files per message, 100 files per owner, and 25 MB total per owner. Images are sent as image data to a vision-capable model; text documents are decoded and added as untrusted context. PDF, DOCX, XLSX, SVG, and executable files are not accepted by this implementation.

Uploads use the existing owner-authenticated D1 binding. Objects are private, keyed by a generated UUID, and read or deleted only when the verified owner ID matches the stored owner ID. No public attachment URL is generated.

## Production migration

Migration `migrations/0003_agent_attachments.sql` creates the private attachment table and owner index. It is **not applied to production by this PR**. After review and merge, an authorized maintainer must run the repository's **Apply Production D1 Migrations** workflow with its explicit production confirmation before enabling production attachment uploads.

No production deployment, migration execution, or APK release is performed by this change.
