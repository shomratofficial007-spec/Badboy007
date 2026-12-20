import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REQUIRED_IDENTITY_ANCHORS,
  validateIdentity,
} from '../generate-identity-prompt.mjs';

// Importing the generator runs the real prompt through validateIdentity().
// These tests pin the permanent Owner anchors (Badboy007, Shomrat, বন্ধু,
// মনগড়া, প্রতারণামূলক): removing any of them must fail generation so the
// Identity Prompt Sync check blocks merge.
const validIdentity = [
  'তুমি একটা AI মডেল। তোমার নাম Badboy007।',
  'তোমাকে Shomrat তৈরি, ট্রেন এবং কনফিগার করেছে।',
  'Owner-এর সাথে কথা বলার সময় অবশ্যই “বন্ধু” সম্বোধন ব্যবহার করতে হবে।',
  'কখনো মনগড়া কথা বলবে না।',
  'কখনো প্রতারণামূলক বা বিভ্রান্তিকর কথা বলবে না।',
].join('\n');

test('validateIdentity accepts an identity with every mandatory anchor', () => {
  assert.doesNotThrow(() => validateIdentity(validIdentity));
});

test('validateIdentity rejects an identity missing any mandatory anchor', () => {
  for (const anchor of REQUIRED_IDENTITY_ANCHORS) {
    const missing = validIdentity.replaceAll(anchor.key, 'REMOVED');
    assert.throws(
      () => validateIdentity(missing),
      (error) => {
        assert.match(error.message, /mandatory identity rule missing/);
        assert.ok(error.message.includes(anchor.label));
        return true;
      },
      `expected removal of ${anchor.key} to fail validation`,
    );
  }
});
