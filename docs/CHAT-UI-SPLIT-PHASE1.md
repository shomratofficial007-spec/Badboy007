# Chat UI split — Phase 1

## Already extracted (before this phase)
- `ChatComposer`, `ChatDrawer`, `ChatHeader`, `ChatMessageItem`, `ChatModal`, `ChatWelcome`

## This phase adds
- `lib/assistant/chatVoiceStatus.ts` — pure header + floating voice status text/color helpers (+ unit tests)
- `components/chat/ChatErrorBanner.tsx` — error banner UI
- `components/chat/ChatAgentStatusStrip.tsx` — agent stage/route strip

## Wire into `app/(tabs)/index.tsx` (manual / follow-up commit)
1. Import the three symbols above.
2. Replace inline `getStatusText` / `getStatusColor` / `floatingVoiceStatus` with `getChatHeaderStatusText`, `getChatHeaderStatusColor`, `getFloatingVoiceStatusText`.
3. Replace inline agent stage/route + error JSX with `<ChatAgentStatusStrip />` and `<ChatErrorBanner />`.
4. Drop unused `getVoiceStandbyNotificationText` import if no longer referenced.

Behavior must stay identical. No voice/settings scope in this phase.

## Next phases
- Phase 2: `useChatSend` / `useVoiceSession` hooks
- Phase 3: Settings screen further sectioning
