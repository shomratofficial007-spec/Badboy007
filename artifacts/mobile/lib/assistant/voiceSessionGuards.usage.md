# Voice session wake-guard integration

Apply in `artifacts/mobile/app/(tabs)/index.tsx` (main already has epoch + `voiceCaptureStartingRef`).

## 1. Import
```ts
import {
  shouldBlockWakeSessionReplacement,
  shouldIgnoreWakeHandoff,
} from '@/lib/assistant/voiceSessionGuards';
```

## 2. Inside `setVoiceSession` (before epoch bump)
```ts
if (
  shouldBlockWakeSessionReplacement({
    requestedMode: mode,
    currentMode: previousMode,
    captureStarting: voiceCaptureStartingRef.current,
  })
) {
  return;
}
```

## 3. Inside `subscribeToWakeWord` callback (before `setVoiceSession('wake')`)
```ts
if (
  shouldIgnoreWakeHandoff({
    captureStarting: voiceCaptureStartingRef.current,
    currentMode: voiceSessionModeRef.current,
  })
) {
  return;
}
```

These two checks match the review finding: live/manual launch must not be replaced by wake while the launch lock is held.
