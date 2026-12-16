import type { ChatMessage } from './types';

/** Build the shareable transcript for the whole conversation with real line breaks. */
export function buildConversationTranscript(messages: ChatMessage[]): string {
  return messages
    .map((item) => `${item.role === 'user' ? 'আপনি' : 'Badboy AI'}: ${item.content}`)
    .join('\n\n');
}
