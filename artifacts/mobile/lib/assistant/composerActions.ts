export type ComposerPrimaryAction = 'send' | 'live-voice' | 'stop';

/** Keep attachment-only messages sendable; show live voice only for an empty composer. */
export function getComposerPrimaryAction(
  draft: string,
  attachmentCount: number,
  busy = false,
): ComposerPrimaryAction {
  if (busy) return 'stop';
  return draft.trim().length > 0 || attachmentCount > 0 ? 'send' : 'live-voice';
}
