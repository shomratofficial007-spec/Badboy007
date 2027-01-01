import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

type Call = { path: string; method: string; body?: Record<string, unknown> };
const calls: Call[] = [];
let response: unknown = { registered: true };
let reject = false;

mock.module('react-native', {
  namedExports: { Platform: { OS: 'android' } },
});
mock.module('./ownerJsonRequest', {
  namedExports: {
    requestOwnerJson: async (path: string, method: string, body?: Record<string, unknown>) => {
      calls.push({ path, method, ...(body ? { body } : {}) });
      if (reject) throw new Error('unavailable');
      return response;
    },
  },
});

const registrationPromise = import('./jarvisPushRegistration');
const clientPromise = import('./jarvisPushClient');

test('push token registration never runs without notification permission', async () => {
  const registration = await registrationPromise;
  calls.length = 0;
  let registerCalls = 0;
  const result = await registration.registerJarvisPushAfterPermission('android', {
    requestPermission: async () => false,
    getToken: async () => {
      throw new Error('getToken must not run without permission');
    },
    register: async () => {
      registerCalls += 1;
      return true;
    },
  });
  assert.equal(result, false);
  assert.equal(registerCalls, 0);
  assert.equal(calls.length, 0);
});

test('push token registration requires a real Expo token and forwards it to the Worker', async () => {
  const registration = await registrationPromise;
  const client = await clientPromise;
  let registerCalls = 0;
  const noToken = await registration.registerJarvisPushAfterPermission('android', {
    requestPermission: async () => true,
    getToken: async () => null,
    register: async () => {
      registerCalls += 1;
      return true;
    },
  });
  assert.equal(noToken, false);
  assert.equal(registerCalls, 0);

  const ok = await registration.registerJarvisPushAfterPermission('android', {
    requestPermission: async () => true,
    getToken: async () => '  ExponentPushToken[real]  ',
    register: client.registerJarvisPushToken,
  });
  assert.equal(ok, true);
  assert.deepEqual(calls, [
    {
      path: '/api/jarvis/push-token',
      method: 'POST',
      body: { token: 'ExponentPushToken[real]', platform: 'android' },
    },
  ]);
});

test('registerJarvisPushToken reports only a real Worker success', async () => {
  const client = await clientPromise;
  calls.length = 0;
  response = { registered: false };
  assert.equal(await client.registerJarvisPushToken('ExponentPushToken[real]', 'android'), false);

  response = { registered: true };
  assert.equal(await client.registerJarvisPushToken('ExponentPushToken[real]', 'android'), true);

  reject = true;
  assert.equal(await client.registerJarvisPushToken('ExponentPushToken[real]', 'android'), false);
  reject = false;
});
