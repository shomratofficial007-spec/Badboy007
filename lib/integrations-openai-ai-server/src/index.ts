/**
 * Retired OpenAI SDK capabilities formerly exposed by this package:
 * - direct GPT chat-completions client;
 * - image generation and image editing;
 * - audio chat and streaming, text-to-speech, and speech-to-text.
 *
 * No replacement provider or model is wired into these slots. Generic batch
 * processing is independent of the retired vendor SDK and remains exported.
 */
export {
  batchProcess,
  batchProcessWithSSE,
  isRateLimitError,
  type BatchOptions,
} from "./batch";
