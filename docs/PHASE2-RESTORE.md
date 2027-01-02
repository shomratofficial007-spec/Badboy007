# Emergency restore

`functions/api/jarvisState.ts` was accidentally overwritten with a placeholder during Phase 2 agent work.

## Restore (Owner)

```bash
git fetch origin
git checkout feat/jarvis-phase2-proactive-push
git checkout f5e626d0552d0ee79f0086b8b2383f0ebba3f293 -- functions/api/jarvisState.ts
git commit -m "fix(jarvis): restore jarvisState.ts from pre-PLACEHOLDER commit"
git push
```

Or from main (after #267):

```bash
git checkout origin/main -- functions/api/jarvisState.ts
```

Then re-apply Phase 2 wiring from local agent work:
- insertPendingAlert dedupe_key
- runJarvisScheduled morning briefing + deadline_soon from deadline_at
- POST /api/jarvis/push-token
- buildJarvisChatContextBlock + agentic inject

## Already on branch (safe)
- migrations/0011_jarvis_phase2_push.sql
- functions/api/jarvisPhase2.ts + tests
- artifacts/mobile/lib/assistant/jarvisNotifications.ts
- wrangler cron */15
