# Local OmniRoute and private attachments

## Local-first Agentic routing

Open Badboy AI **Settings → Provider Manager → Local OmniRoute** and configure:

- **Base URL:** for OmniRoute running in Termux on the same Android phone, use `http://127.0.0.1:20128/v1` (OmniRoute's documented default port; replace `20128` if your instance uses another port).
- **Model ID:** use the exact model ID exposed by the router's chat-completions-compatible `/models` endpoint.
- **Local API key:** required by OmniRoute; store its Bearer key in Android Secure Storage. It is sent directly to the local endpoint in the Authorization header.
- **Free API backup:** save an OpenRouter API key in Provider Manager and keep the backup model as `openrouter/free` or a model ID ending in `:free`. The backup stays enabled in the UI; paid model IDs are rejected for this route.

The local route sends Planner, Tool Calling, Executor, Reviewer, and Synthesizer requests directly from the phone to `/chat/completions`. Read-only integration tools are initiated by the on-device orchestrator through the existing owner-authenticated Worker adapters.

The Free OpenRouter backup is used only when the local route fails before a tool call has been attempted and before any final text is emitted. If a tool has already run or final text has started streaming, the workflow stops instead of replaying it on another provider. The chat UI displays the active route and the reason for a Free API fallback.

### Network constraints

- Only loopback or private LAN hosts are accepted over HTTP or HTTPS; public hosts are rejected for the Local OmniRoute route.
- Android cleartext traffic is enabled for the native app because a Termux service on the same phone normally uses loopback HTTP, and a private-LAN OmniRoute setup may also use HTTP. The app-level `normalizeProviderBaseUrl` check rejects plain HTTP for every external provider, and `normalizeLocalOmniRouteBaseUrl` rejects public hosts, credentials, query strings, and fragments, so Badboy AI itself never sends cleartext to a public host.
- The manifest-wide cleartext flag is still a Play Store policy risk: Google Play expects a narrow justification and can reject broad cleartext access. Restricting the manifest to loopback-only would break supported private-LAN OmniRoute setups, so that change requires an explicit Owner decision rather than a silent policy tightening.
- If another phone on the same Wi-Fi must reach the router phone, use the router phone's private LAN IP and configure OmniRoute to listen on that LAN interface. Keep the port private; never port-forward it to the public internet. HTTPS is preferred for LAN access.
- Keep the Termux OmniRoute process running while using Local OmniRoute. The app cannot keep a stopped Termux process alive.
- Android Secure Storage is device-local. Save the Local OmniRoute Bearer key and OpenRouter Free backup key separately on every phone that will use the app.

## Attachment support

The chat picker accepts:

- Images: PNG, JPEG, WebP
- Text documents: TXT, Markdown, CSV, JSON

Limits are 1 MB per file, four files per message, 100 files per owner, and 25 MB total per owner. Images are sent as image data to a vision-capable model; text documents are decoded and added as untrusted context. PDF, DOCX, XLSX, SVG, and executable files are not accepted by this implementation.

Uploads use the existing owner-authenticated D1 binding. Objects are private, keyed by a generated UUID, and read or deleted only when the verified owner ID matches the stored owner ID. No public attachment URL is generated.

## Production migration

Migration `migrations/0003_agent_attachments.sql` creates the private attachment table and owner index. It is **not applied to production by this PR**. After review and merge, an authorized maintainer must run the repository's **Apply Production D1 Migrations** workflow with its explicit production confirmation before enabling production attachment uploads.

No production deployment, migration execution, or APK release is performed by this change.
