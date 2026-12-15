const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const CARD_NUMBER_PATTERN = /\b(?:\d[ -]?){13,19}\b/g;
const PHONE_OR_ACCOUNT_PATTERN = /\+?\d(?:[\s().-]{0,4}\d){9,}/g;
const OTP_PATTERN = /\b(OTP|one[- ]time code|verification code|security code|2FA code)(?:\s*[:=]\s*|\s+)\d{4,8}\b/gi;
const CVV_PATTERN = /\b(cvv|cvc|card security code)\s*[:=]\s*\d{3,4}\b/gi;
const ACCOUNT_PATTERN = /\b(account number|bank account|routing number|national id|ssn)\s*[:=]\s*[A-Z0-9 -]{6,34}\b/gi;
const IBAN_PATTERN = /\b(IBAN)(?:\s*[:=]\s*|\s+)[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gi;
const PASSWORD_PATTERN = /\b(password|passcode|pin|cvv|cvc|security answer|secret)\s*[:=]\s*[^\r\n]+/gi;
const API_CREDENTIAL_PATTERN = /\b(api[-_ ]?key|access token|refresh token|client secret|secret key)\s*[:=]\s*[^\r\n]+/gi;
const AUTHORIZATION_PATTERN = /\b(authorization\s*[:=]\s*(?:bearer|basic))\s+\S+/gi;
const COOKIE_PATTERN = /\b(cookie\s*[:=]\s*)[^\r\n]+/gi;
const URL_SECRET_PATTERN = /([?&](?:access_token|api_key|token|key|secret|password|auth|code|session)=)[^&#\s]+/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const SECRET_TOKEN_PATTERN = /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|cf_[A-Za-z0-9_-]{20,}|sbp_[A-Za-z0-9_-]{20,}|\d{8,10}:[A-Za-z0-9_-]{30,})\b/g;
const ISO_DATE_PATTERN = /\b\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?\b/g;

export function redactSensitiveScreenText(value: string): string {
  if (typeof value !== 'string') return '';
  const preservedDates: string[] = [];
  const protectedValue = value.replace(
    ISO_DATE_PATTERN,
    (date) => '__BADBOY_DATE_' + (preservedDates.push(date) - 1) + '__',
  );
  const redacted = protectedValue
    .replace(EMAIL_PATTERN, '[email]')
    .replace(OTP_PATTERN, '$1: [code]')
    .replace(CVV_PATTERN, '$1: [redacted]')
    .replace(ACCOUNT_PATTERN, '$1: [redacted]')
    .replace(IBAN_PATTERN, '$1: [redacted]')
    .replace(PASSWORD_PATTERN, '$1: [redacted]')
    .replace(API_CREDENTIAL_PATTERN, '$1: [redacted]')
    .replace(AUTHORIZATION_PATTERN, '$1 [redacted]')
    .replace(COOKIE_PATTERN, '$1[redacted]')
    .replace(URL_SECRET_PATTERN, '$1[redacted]')
    .replace(JWT_PATTERN, '[token]')
    .replace(SECRET_TOKEN_PATTERN, '[secret token]')
    .replace(CARD_NUMBER_PATTERN, '[card number]')
    .replace(PHONE_OR_ACCOUNT_PATTERN, '[phone/account number]');
  return redacted.replace(/__BADBOY_DATE_(\d+)__/g, (_placeholder, index: string) => preservedDates[Number(index)] ?? '');
}

export const SCREEN_CONTEXT_PROMPT_PREFIX =
  'এই স্ক্রিনের তথ্য বিশ্লেষণ করো। সংবেদনশীল তথ্য বাদ দিয়ে প্রয়োজনীয় বিষয় ব্যাখ্যা করো:\n\n';
export const CHAT_DRAFT_MAX_LENGTH = 4_000;

/**
 * Which end of an over-budget screen context survives truncation.
 * - 'head': the beginning (a single snapshot's top-of-screen lines).
 * - 'tail': the end (the newest capture of a chronological multi-capture
 *   context, or the latest lines of an oversized capture).
 */
export type ScreenContextKeepPolicy = 'head' | 'tail';

/**
 * Single place that converts the Chat draft limit into the space available
 * for screen-context text: total limit minus the prompt prefix (measured at
 * runtime, never hardcoded) minus anything already reserved in the draft
 * (e.g. the user's own typed message and separators when appending).
 * All limits here are JS string lengths (UTF-16 code units), which is what
 * the composer's maxLength/slicing enforces; provider token limits are a
 * separate API-side concern handled at send time.
 */
export function computeScreenContextBudget(reservedLength = 0): number {
  const reserved = Number.isFinite(reservedLength) ? Math.max(0, Math.floor(reservedLength)) : 0;
  return Math.max(0, CHAT_DRAFT_MAX_LENGTH - SCREEN_CONTEXT_PROMPT_PREFIX.length - reserved);
}

export function normalizeVisibleScreenText(value: string): string {
  if (typeof value !== 'string') return '';
  const safeValue = Array.from(value).filter((character) => {
    const code = character.codePointAt(0) ?? 0;
    return !(code <= 0x08 || code === 0x0B || code === 0x0C || (code >= 0x0E && code <= 0x1F) || code === 0x7F);
  }).join('');
  const redacted = redactSensitiveScreenText(safeValue);
  const lines = redacted
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const unique = [...new Set(lines)];
  return unique.join('\n').slice(0, 4_500).trim();
}

export type ScreenContextDraftOptions = {
  /** Which end survives when the context exceeds the budget. Default 'head'. */
  keep?: ScreenContextKeepPolicy;
  /** Length already used in the draft (user text + separators) to reserve. */
  reservedLength?: number;
};

/**
 * Build a bounded Chat draft for screen-awareness context without exceeding
 * composer limits. `keep: 'tail'` preserves the newest end (chronological
 * monitoring context); the default 'head' preserves a single snapshot's
 * first lines. When `reservedLength` is given, the result is shortened so
 * prefix + context + reserved still fits within maxLength.
 */
export function buildScreenContextDraft(
  rawScreenContext: string,
  maxLength = CHAT_DRAFT_MAX_LENGTH,
  options?: ScreenContextDraftOptions,
): string {
  const safeContext = normalizeVisibleScreenText(rawScreenContext);
  if (!safeContext) return '';
  const reserved = Number.isFinite(options?.reservedLength)
    ? Math.max(0, Math.floor(options?.reservedLength ?? 0))
    : 0;
  const available = Math.max(0, maxLength - reserved - SCREEN_CONTEXT_PROMPT_PREFIX.length);
  const kept = options?.keep === 'tail'
    ? safeContext.slice(Math.max(0, safeContext.length - available))
    : safeContext.slice(0, available);
  return `${SCREEN_CONTEXT_PROMPT_PREFIX}${kept}`.slice(0, Math.max(0, maxLength - reserved));
}
