/**
 * Pure pre-flight checks for chat send.
 * Kept outside the screen so the big index file can shrink step by step
 * without changing send behavior.
 * Source of truth: same messages as main chat screen sendMessage guards.
 */

export type ChatSendGuardInput = {
  text: string;
  attachmentCount: number;
  busy: boolean;
  attachmentBusy: boolean;
  generationBusy: boolean;
  onlineAI: boolean;
  awaitingSongName: boolean;
  isGeneralMusicRequest: boolean;
};

/**
 * Returns a user-facing Bangla error when send must not start, otherwise null.
 */
export function getChatSendBlockReason(input: ChatSendGuardInput): string | null {
  const text = input.text.trim();
  if (!text && input.attachmentCount <= 0) {
    return null; // caller returns false silently (same as screen today)
  }
  if (input.busy || input.attachmentBusy || input.generationBusy) {
    return 'AI আগের উত্তর শেষ করছে। একটু পরে আবার চেষ্টা করুন।';
  }
  if (!input.onlineAI && !input.awaitingSongName && !input.isGeneralMusicRequest) {
    return 'অফলাইন মোড চালু আছে। বার্তা AI-তে পাঠানো হচ্ছে না।';
  }
  return null;
}

/** True when empty composer + no attachments (screen returns false, no error). */
export function isEmptyChatSend(text: string, attachmentCount: number): boolean {
  return !text.trim() && attachmentCount <= 0;
}
