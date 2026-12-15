# Chat UI split — Phase 1

## Already extracted (before this phase)
- `ChatComposer`, `ChatDrawer`, `ChatHeader`, `ChatMessageItem`, `ChatModal`, `ChatWelcome`

## This phase adds
- `lib/assistant/chatVoiceStatus.ts` — pure header + floating voice status text/color helpers (+ unit tests)
- `components/chat/ChatErrorBanner.tsx` — error banner UI
- `components/chat/ChatAgentStatusStrip.tsx` — agent stage/route strip

## Wired into `app/(tabs)/index.tsx`
1. Imports `getChatHeaderStatusText`, `getChatHeaderStatusColor`, `getFloatingVoiceStatusText`, `ChatAgentStatusStrip`, and `ChatErrorBanner`.
2. Header badge text/color and floating voice status go through those helpers.
3. Inline agent stage/route and error banner JSX are replaced by `<ChatAgentStatusStrip />` and `<ChatErrorBanner />`.
4. `getVoiceStandbyNotificationText` is no longer imported by the screen.

The chat route stays in `app/(tabs)/index.tsx`. A failed restore had replaced that file with the token `RESTORE_FAILED_USE_MAIN`; this commit puts the real screen back. Behavior stays identical. No voice/settings scope in this phase.

## Next phases
- Phase 2: `useChatSend` / `useVoiceSession` hooks
- Phase 3: Settings screen further sectioning
