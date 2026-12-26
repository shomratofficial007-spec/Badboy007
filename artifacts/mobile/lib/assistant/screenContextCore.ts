const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
// One pass for 10+ digit identifiers so phone-like numbers never get
// mislabeled as cards just because they fall in the 13-19 digit card range.
const CARD_LIKE_SPAN_PATTERN = /^[\d -]+$/;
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

function isCardNumber(span: string): boolean {
  if (!CARD_LIKE_SPAN_PATTERN.test(span)) return false;
  const digits = span.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  // A 13-digit number that is also a phone number must stay labeled as phone.
  // Bangladesh E.164 numbers are exactly 13 digits (880 + 10 digits).
  return !(digits.length === 13 && digits.startsWith('880'));
}

function redactPhoneAndCardNumbers(value: string): string {
  const output: string[] = [];
  let index = 0;
  while (index < value.length) {
    if (value[index] !== '+' && !/\d/.test(value[index])) {
      output.push(value[index]);
      index += 1;
      continue;
    }

    let end = index;
    if (value[index] === '+') {
      end += 1;
      if (end >= value.length || !/\d/.test(value[end])) {
        output.push(value[index]);
        index += 1;
        continue;
      }
    }

    let digits = 0;
    while (end < value.length) {
      if (!/\d/.test(value[end])) break;
      digits += 1;
      end += 1;
    }

    // Continuation separators: space/tab and common phone punctuation only.
    // Newlines are intentionally excluded so a total on one line and a card
    // number on the next never merge into a single redaction span.
    while (end < value.length && digits > 0) {
      const separatorStart = end;
      while (end < value.length && end - separatorStart < 4 && /[ \t().-]/.test(value[end])) {
        end += 1;
      }
      if (end === separatorStart || end >= value.length || !/\d/.test(value[end])) {
        end = separatorStart;
        break;
      }
      while (end < value.length && /\d/.test(value[end])) {
        digits += 1;
        end += 1;
      }
    }

    if (digits >= 10) {
      const span = value.slice(index, end);
      output.push(isCardNumber(span) ? '[card number]' : '[phone/account number]');
      index = end;
    } else {
      output.push(value[index]);
      index += 1;
    }
  }
  return output.join('');
}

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
    .replace(SECRET_TOKEN_PATTERN, '[secret token]');
  const withPhoneAndCardRedaction = redactPhoneAndCardNumbers(redacted);
  return withPhoneAndCardRedaction.replace(
    /__BADBOY_DATE_(\d+)__/g,
    (_placeholder, index: string) => preservedDates[Number(index)] ?? '',
  );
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
 * Provenance of screen context arriving via deep link, declared by the
 * producer as the `screen_context_type` route param:
 * - 'multi': chronological multi-capture context (Settings monitoring send)
 * - 'single': one live/manual snapshot (floating assistant, Jarvis capture)
 * multi -> tail-keep, single -> head-keep; the naming reflects producer
 * count, not the keep side.
 *
 * Breaking change: links produced before `screen_context_type` provenance
 * was required (e.g. saved bookmarks, notifications, or shared URLs
 * carrying the legacy `screen_context_keep` param or no provenance param)
 * are no longer compatible — missing/invalid `screen_context_type` causes
 * the Chat consumer to drop the context loud with a warning instead of
 * guessing a keep policy (no migration shim is kept).
 */
export type ScreenContextProvenance = 'multi' | 'single';

/**
 * Maps deep-link provenance to the keep policy the consumer must apply at
 * the call site. Returns null for absent/invalid provenance: callers must
 * fail loud (drop the context and log) instead of silently guessing a
 * policy, so a forwarder that loses the param cannot flip the behavior.
 */
export function resolveScreenContextKeepPolicy(
  provenance: string | string[] | undefined,
): ScreenContextKeepPolicy | null {
  const value = Array.isArray(provenance) ? provenance[0] : provenance;
  if (value === 'multi') return 'tail';
  if (value === 'single') return 'head';
  return null;
}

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
  // Pre-existing 4,500-char head cap on every normalized text. Monitoring
  // path unaffected (assembled ≤ budget). Live/manual single capture
  // >4,500 chars loses tail before draft policy — pre-existing limitation.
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
 * first lines. Single snapshot uses head-keep by design: preserves screen
 * title/header; bottom lines may clip. Spatial order on one screen is
 * top-to-bottom, so an oversized snapshot loses its bottom lines rather
 * than its title/top. When `reservedLength` is given, the
 * result is shortened so prefix + context + reserved still fits within
 * maxLength; the caller reserves a separator only when joining texts, so
 * with empty user text the full budget is available (reservedLength 0).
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
  if (available <= 0) return '';
  const kept = options?.keep === 'tail'
    ? safeContext.slice(Math.max(0, safeContext.length - available))
    : safeContext.slice(0, available);
  return `${SCREEN_CONTEXT_PROMPT_PREFIX}${kept}`.slice(0, Math.max(0, maxLength - reserved));
}

/**
 * Append screen-awareness context to an existing Chat draft without exceeding
 * `maxLength`. Reserves the `\n\n` separator only when joining two non-empty
 * texts; returns the trimmed existing text unchanged when the incoming context
 * is empty or no budget remains for any context characters.
 */
export function appendScreenContextToDraft(
  currentDraft: string,
  rawScreenContext: string,
  maxLength = CHAT_DRAFT_MAX_LENGTH,
  keep: ScreenContextKeepPolicy = 'tail',
): string {
  const existingText = typeof currentDraft === 'string' ? currentDraft.trim() : '';
  const separatorLength = existingText ? 2 : 0;
  const appended = buildScreenContextDraft(rawScreenContext, maxLength, {
    keep,
    reservedLength: existingText.length + separatorLength,
  });
  if (!appended) return existingText;
  return existingText ? `${existingText}\n\n${appended}` : appended;
}
