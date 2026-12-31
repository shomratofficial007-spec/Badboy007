/**
 * Shared limits for internal-skill tool inputs.
 *
 * HTTP request bodies, chat arguments and queued device jobs are JSON, so a
 * single UTF-16 code unit can occupy up to six bytes (`\u00XX`) on the wire.
 * Every transport limit is derived from the largest declared tool input so a
 * value that passes per-tool validation can never be rejected by an earlier
 * transport limit.
 */
export const JSON_WORST_CASE_BYTES_PER_CHAR = 6;
export const JSON_ENVELOPE_BYTES = 4_096;

export const DEFAULT_STRING_INPUT_MAX_CHARS = 16_000;
export const MINI_APP_HTML_MAX_CHARS = 40_000;
export const WORKSPACE_FILE_MAX_CHARS = 200_000;
export const INTERNAL_JOB_MAX_RESULT_CHARS = 70_000;

/** Worst-case JSON byte length of a string with `chars` UTF-16 code units. */
export function worstCaseJsonStringBytes(chars: number): number {
  return chars * JSON_WORST_CASE_BYTES_PER_CHAR;
}

/** Queue limit for device job args: largest queued input is mini-app HTML. */
export const INTERNAL_JOB_MAX_ARGS_CHARS = worstCaseJsonStringBytes(MINI_APP_HTML_MAX_CHARS) + JSON_ENVELOPE_BYTES;
/** Internal-skills HTTP route body limit (result uploads fit worst-case escapes). */
export const INTERNAL_HTTP_MAX_BODY_CHARS = worstCaseJsonStringBytes(INTERNAL_JOB_MAX_RESULT_CHARS) + JSON_ENVELOPE_BYTES;
/** Capabilities HTTP body limit: largest input is a workspace file write. */
export const CAPABILITY_HTTP_MAX_BODY_BYTES = worstCaseJsonStringBytes(WORKSPACE_FILE_MAX_CHARS) + JSON_ENVELOPE_BYTES;
/** Chat capability_run argument limit aligned with the largest tool input. */
export const CAPABILITY_CHAT_ARGS_MAX_BYTES = Math.max(16_384, CAPABILITY_HTTP_MAX_BODY_BYTES);
