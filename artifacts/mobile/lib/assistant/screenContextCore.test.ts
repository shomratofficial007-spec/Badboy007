import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appendScreenContextToDraft,
  buildScreenContextDraft,
  CHAT_DRAFT_MAX_LENGTH,
  computeScreenContextBudget,
  normalizeVisibleScreenText,
  redactSensitiveScreenText,
  resolveScreenContextKeepPolicy,
  SCREEN_CONTEXT_PROMPT_PREFIX,
} from './screenContextCore';

test('normalizes whitespace and removes repeated screen labels', () => {
  assert.equal(normalizeVisibleScreenText('  Home  \nHome\n  Settings   \n'), 'Home\nSettings');
});

test('redacts emails, phone/account numbers, card numbers and contextual OTP codes', () => {
  const result = normalizeVisibleScreenText([
    'Email: person@example.com',
    'Phone: +1 (415) 555-2671',
    'Card: 4111 1111 1111 1111',
    'OTP: 123456',
  ].join('\n'));
  assert.equal(result, [
    'Email: [email]',
    'Phone: [phone/account number]',
    'Card: [card number]',
    'OTP: [code]',
  ].join('\n'));
});

test('labels 13-digit Bangla phone numbers as phone/account while keeping cards as card numbers', () => {
  const result = normalizeVisibleScreenText([
    'Phone BD: +8801712345678',
    'Phone BD plain: 8801712345678',
    'Phone US: +1 (415) 555-2671',
    'Card spaced: 4111 1111 1111 1111',
    'Card plain: 4111111111111111',
    'Card 13-digit: 4222222222222',
  ].join('\n'));
  assert.equal(result, [
    'Phone BD: [phone/account number]',
    'Phone BD plain: [phone/account number]',
    'Phone US: [phone/account number]',
    'Card spaced: [card number]',
    'Card plain: [card number]',
    'Card 13-digit: [card number]',
  ].join('\n'));
});

test('redacts credentials, authorization headers, cookies, JWTs and URL secrets', () => {
  const result = redactSensitiveScreenText([
    'Password: hunter2',
    'CVV: 123',
    'Account Number: 123456789012',
    'IBAN: GB29NWBK60161331926819',
    'API Key: abcdef123456',
    'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature',
    'Cookie: session=private-value',
    'https://example.test/?access_token=private-token',
    'sk-123456789012345678901234',
    'github_pat_123456789012345678901234567890',
    '123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi12345',
  ].join('\n'));
  assert.match(result, /Password: \[redacted\]/);
  assert.match(result, /API Key: \[redacted\]/);
  assert.match(result, /Authorization: Bearer \[redacted\]/);
  assert.match(result, /Cookie: \[redacted\]/);
  assert.match(result, /access_token=\[redacted\]/);
  assert.equal((result.match(/\[secret token\]/g) ?? []).length, 3);
  assert.doesNotMatch(result, /private-value|private-token|hunter2|123456789012345678901234|123456789012|GB29NWBK60161331926819|github_pat_123456789012345678901234567890|ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi12345/);
});

test('preserves dates and ordinary text while redacting long numeric identifiers', () => {
  const result = normalizeVisibleScreenText('Meeting: 2026-11-20 04:30\nReference: 123456789012');
  assert.match(result, /Meeting: 2026-11-20 04:30/);
  assert.match(result, /Reference: \[phone\/account number\]/);
});

test('phone/card redaction handles separator-heavy input without catastrophic matching', () => {
  const separatorHeavy = `Number: 1234567890${' -'.repeat(2_500)} tail`;
  const result = redactSensitiveScreenText(separatorHeavy);
  assert.doesNotMatch(result, /1234567890/);
  assert.match(result, /\[phone\/account number\]/);
});

test('removes control characters and bounds screen context', () => {
  const normalized = normalizeVisibleScreenText('A\u0000B\n' + 'x'.repeat(5_000));
  assert.ok(!normalized.includes('\u0000'));
  assert.ok(normalized.length <= 4_500);
  assert.ok(normalized.startsWith('AB'));
});

test('returns an empty string for empty screen content', () => {
  assert.equal(normalizeVisibleScreenText(' \n \t '), '');
});

test('rejects non-string values at the runtime boundary and removes DEL controls', () => {
  assert.equal(normalizeVisibleScreenText(42 as unknown as string), '');
  assert.equal(normalizeVisibleScreenText('Before\u007fAfter'), 'BeforeAfter');
});

test('buildScreenContextDraft prefixes normalized text and respects composer maxLength', () => {
  assert.equal(buildScreenContextDraft('   \n  '), '');
  const shortDraft = buildScreenContextDraft('Email: user@example.com\nStatus: Active');
  assert.equal(shortDraft, `${SCREEN_CONTEXT_PROMPT_PREFIX}Email: [email]\nStatus: Active`);

  const longDraft = buildScreenContextDraft('Line '.repeat(1200));
  assert.ok(longDraft.startsWith(SCREEN_CONTEXT_PROMPT_PREFIX));
  assert.ok(longDraft.length <= CHAT_DRAFT_MAX_LENGTH);
});

test('computeScreenContextBudget subtracts prefix and reserved length at runtime', () => {
  const available = computeScreenContextBudget();
  assert.equal(available, CHAT_DRAFT_MAX_LENGTH - SCREEN_CONTEXT_PROMPT_PREFIX.length);
  assert.ok(available > 0);
  assert.equal(computeScreenContextBudget(0), available);
  assert.equal(computeScreenContextBudget(1_000), available - 1_000);
  assert.equal(computeScreenContextBudget(-50), available);
  assert.equal(computeScreenContextBudget(Number.NaN), available);
  assert.equal(computeScreenContextBudget(CHAT_DRAFT_MAX_LENGTH + 1), 0);
});

test('draft boundary at available-1 / available / available+1 for head and tail policies', () => {
  const available = computeScreenContextBudget();
  const under = 'a'.repeat(available - 1);
  assert.equal(buildScreenContextDraft(under).length, CHAT_DRAFT_MAX_LENGTH - 1);
  assert.equal(buildScreenContextDraft('a'.repeat(available)).length, CHAT_DRAFT_MAX_LENGTH);

  const over = `${'a'.repeat(available)}Z`;
  const headDraft = buildScreenContextDraft(over);
  assert.equal(headDraft.length, CHAT_DRAFT_MAX_LENGTH);
  assert.ok(!headDraft.includes('Z'));

  const tailDraft = buildScreenContextDraft(over, CHAT_DRAFT_MAX_LENGTH, { keep: 'tail' });
  assert.equal(tailDraft.length, CHAT_DRAFT_MAX_LENGTH);
  assert.ok(tailDraft.endsWith('Z'));
  assert.ok(tailDraft.startsWith(SCREEN_CONTEXT_PROMPT_PREFIX));
});

test('deep-link multi provenance resolves to tail keep policy', () => {
  assert.equal(resolveScreenContextKeepPolicy('multi'), 'tail');
  assert.equal(resolveScreenContextKeepPolicy(['multi']), 'tail');
});

test('deep-link single provenance resolves to head keep policy', () => {
  assert.equal(resolveScreenContextKeepPolicy('single'), 'head');
  assert.equal(resolveScreenContextKeepPolicy(['single']), 'head');
});

test('deep-link absent or invalid provenance resolves to null (fail loud, no silent default)', () => {
  assert.equal(resolveScreenContextKeepPolicy(undefined), null);
  assert.equal(resolveScreenContextKeepPolicy(''), null);
  assert.equal(resolveScreenContextKeepPolicy('tail'), null);
  assert.equal(resolveScreenContextKeepPolicy(['bogus']), null);
  assert.equal(resolveScreenContextKeepPolicy([]), null);
});

test('separator is reserved only when joining: empty user text keeps the full budget', () => {
  const longText = 'b'.repeat(5_000);
  const noJoin = buildScreenContextDraft(longText, CHAT_DRAFT_MAX_LENGTH, { keep: 'tail' });
  assert.equal(noJoin.length, CHAT_DRAFT_MAX_LENGTH);
  const withSeparatorReserved = buildScreenContextDraft(longText, CHAT_DRAFT_MAX_LENGTH, {
    keep: 'tail',
    reservedLength: 2,
  });
  assert.equal(withSeparatorReserved.length, CHAT_DRAFT_MAX_LENGTH - 2);
});

test('appendScreenContextToDraft handles all 4 (userText x context) separator combos and full-draft boundary', () => {
  const fullContext = `${'a'.repeat(3_000)}\n${'z'.repeat(1_400)}`;
  const fullUser = 'u'.repeat(CHAT_DRAFT_MAX_LENGTH);

  // 1. empty user text + full context -> full budget, no leading separator
  const emptyUserFullContext = appendScreenContextToDraft('   \n  ', fullContext);
  assert.equal(emptyUserFullContext.length, CHAT_DRAFT_MAX_LENGTH);
  assert.ok(emptyUserFullContext.startsWith(SCREEN_CONTEXT_PROMPT_PREFIX));
  assert.ok(!emptyUserFullContext.startsWith('\n\n'));
  assert.ok(emptyUserFullContext.endsWith('z'));

  // 2. empty user text + empty context -> empty string, no separator
  assert.equal(appendScreenContextToDraft('  \t ', '  \n '), '');

  // 3. full/non-empty user text + empty context -> existing trimmed text only, no trailing separator
  assert.equal(appendScreenContextToDraft(`  ${fullUser}  `, '   \n '), fullUser);
  assert.equal(appendScreenContextToDraft('  hello draft  ', ''), 'hello draft');

  // 4a. full user text + full context -> existing text kept intact, no separator or truncated prefix
  assert.equal(appendScreenContextToDraft(fullUser, fullContext), fullUser);

  // 4b. near-full user text where remaining budget cannot fit prefix + >=1 context char -> kept intact
  const nearFullUser = 'u'.repeat(CHAT_DRAFT_MAX_LENGTH - SCREEN_CONTEXT_PROMPT_PREFIX.length);
  assert.equal(appendScreenContextToDraft(nearFullUser, fullContext), nearFullUser);

  // 4c. partial user text + full context -> separator reserved and joined within CHAT_DRAFT_MAX_LENGTH
  const partialUser = 'u'.repeat(1_000);
  const joinedTail = appendScreenContextToDraft(partialUser, fullContext, CHAT_DRAFT_MAX_LENGTH, 'tail');
  assert.equal(joinedTail.length, CHAT_DRAFT_MAX_LENGTH);
  assert.ok(joinedTail.startsWith(`${partialUser}\n\n${SCREEN_CONTEXT_PROMPT_PREFIX}`));
  assert.ok(joinedTail.endsWith('z'));

  // 4d. partial user text + full context with explicit 'head' -> retains head, clips tail
  const joinedHead = appendScreenContextToDraft(partialUser, fullContext, CHAT_DRAFT_MAX_LENGTH, 'head');
  assert.equal(joinedHead.length, CHAT_DRAFT_MAX_LENGTH);
  assert.ok(joinedHead.startsWith(`${partialUser}\n\n${SCREEN_CONTEXT_PROMPT_PREFIX}a`));
  assert.ok(!joinedHead.includes('z'));
});

test('reserved length keeps user text plus appended context within the draft limit', () => {
  const userText = 'u'.repeat(1_000);
  const reserved = userText.length + 2; // "\n\n" separator
  const appended = buildScreenContextDraft('b'.repeat(5_000), CHAT_DRAFT_MAX_LENGTH, {
    keep: 'tail',
    reservedLength: reserved,
  });
  assert.ok(appended.length > 0);
  assert.ok(`${userText}\n\n${appended}`.length <= CHAT_DRAFT_MAX_LENGTH);
  assert.ok(appended.endsWith('b'));
});

test('normalizeVisibleScreenText is idempotent, including redaction placeholders', () => {
  const cases = [
    'Email: user@example.com\nPhone: +1 (415) 555-2671\nOTP: 123456',
    'Password: hunter2\nAccount Number: 123456789012\nIBAN: GB29NWBK6016133190185',
    'call 4155550132 or mail a@b.co',
    'OTP: [code]\nPassword: [redacted]\n[email] [phone/account number]',
    'https://x.test/?access_token=private-token&key=abc',
    'Meeting: 2026-11-20 04:30\nবাংলা লাইন\nবাংলা লাইন',
    '  spaced   out  \n\nlines\nlines',
  ];
  for (const input of cases) {
    const once = normalizeVisibleScreenText(input);
    assert.equal(normalizeVisibleScreenText(once), once);
    assert.equal(normalizeVisibleScreenText(normalizeVisibleScreenText(once)), once);
  }
});

test('Bangla-heavy context stays within the JS-length composer limit', () => {
  // Sized above the draft budget but below normalize's 4,500-char cap, which
  // bounds a single normalized text before the draft policy applies.
  const lines: string[] = [];
  let total = 0;
  for (let index = 0; total < 4_300; index += 1) {
    const line = `বাংলা স্ক্রিন লাইন নম্বর ${index} এবং কিছু লেখা`;
    lines.push(line);
    total += line.length + 1;
  }
  const bangla = lines.join('\n');
  assert.ok(bangla.length > computeScreenContextBudget());
  assert.ok(bangla.length < 4_500);
  const lastMarker = `বাংলা স্ক্রিন লাইন নম্বর ${lines.length - 1}`;

  const headDraft = buildScreenContextDraft(bangla);
  assert.ok(headDraft.length <= CHAT_DRAFT_MAX_LENGTH);
  assert.ok(headDraft.includes('বাংলা স্ক্রিন লাইন নম্বর 0'));
  const tailDraft = buildScreenContextDraft(bangla, CHAT_DRAFT_MAX_LENGTH, { keep: 'tail' });
  assert.ok(tailDraft.length <= CHAT_DRAFT_MAX_LENGTH);
  assert.ok(tailDraft.includes(lastMarker));
});
