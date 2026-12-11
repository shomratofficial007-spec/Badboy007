import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const pressHandlers: Array<() => void> = [];
const visibilityHandlers: Array<() => void> = [];
const signInCalls: string[] = [];
const hookState: unknown[] = [];
let hookIndex = 0;
let rejectSignIn = false;
let authReady = true;
let authenticated = false;
let holdSignIn = false;
let resolvePendingSignIn: (() => void) | null = null;

mock.module('react', {
  defaultExport: React,
  namedExports: {
    useState: (initial: unknown) => {
      const index = hookIndex++;
      if (!(index in hookState)) hookState[index] = initial;
      return [
        hookState[index],
        (next: unknown) => {
          hookState[index] = typeof next === 'function'
            ? (next as (previous: unknown) => unknown)(hookState[index])
            : next;
        },
      ];
    },
  },
});

function renderOwnerLogin(Screen: React.ComponentType) {
  hookIndex = 0;
  return renderToStaticMarkup(React.createElement(Screen));
}

const host = (tag: string) => function Host({ children, accessibilityLabel, placeholder, disabled, onPress }: any) {
  if (tag === 'button' && typeof onPress === 'function' && accessibilityLabel === 'Login Now') pressHandlers.push(onPress);
  if (tag === 'button' && typeof onPress === 'function' && String(accessibilityLabel ?? '').includes('Owner Token')) visibilityHandlers.push(onPress);
  return React.createElement(tag, {
    ...(accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}),
    ...(placeholder ? { placeholder } : {}),
    ...(typeof disabled === 'boolean' ? { disabled } : {}),
  }, children);
};

mock.module('../assets/images/badboy-hooded-art.jpg', { defaultExport: {} });

mock.module('react-native', {
  namedExports: {
    ActivityIndicator: () => React.createElement('span', null, 'loading'),
    KeyboardAvoidingView: host('main'),
    ImageBackground: host('figure'),
    Platform: { OS: 'android' },
    Pressable: host('button'),
    ScrollView: host('main'),
    StyleSheet: { create: (styles: unknown) => styles },
    Text: host('span'),
    TextInput: host('input'),
    useWindowDimensions: () => ({ width: 390, height: 800, scale: 1, fontScale: 1 }),
    View: host('section'),
  },
});
mock.module('react-native-keyboard-controller', {
  namedExports: { KeyboardAvoidingView: host('main') },
});
mock.module('expo-router', {
  namedExports: {
    Redirect: ({ href }: { href: string }) => React.createElement('output', { 'data-redirect': href }, `redirect:${href}`),
  },
});
mock.module('../context/OwnerAuthContext.tsx', {
  namedExports: { useOwnerAuth: () => ({ ready: authReady, authenticated, signIn: async (token: string) => {
    signInCalls.push(token);
    if (holdSignIn) await new Promise<void>((resolve) => { resolvePendingSignIn = resolve; });
    if (rejectSignIn) throw new Error('invalid owner token');
  } }) },
});

const ownerLoginScreenPromise = import('../app/owner-login');


test('Owner Login waits for session restoration before showing the token form', async () => {
  const { default: OwnerLoginScreen } = await ownerLoginScreenPromise;
  authReady = false;
  authenticated = false;
  hookState.length = 0;
  const html = renderOwnerLogin(OwnerLoginScreen);
  assert.match(html, /loading/);
  assert.doesNotMatch(html, /Owner Token/);
  authReady = true;
});

test('an already authenticated owner is redirected from Owner Login to Chat', async () => {
  const { default: OwnerLoginScreen } = await ownerLoginScreenPromise;
  authReady = true;
  authenticated = true;
  hookState.length = 0;
  const html = renderOwnerLogin(OwnerLoginScreen);
  assert.match(html, /data-redirect/);
  assert.match(html, /redirect:\/\(tabs\)/);
  authenticated = false;
});

test('Owner Login starts with a disabled secure-token action and explains local data privacy', async () => {
  const { default: OwnerLoginScreen } = await ownerLoginScreenPromise;
  hookState.length = 0;
  const html = renderOwnerLogin(OwnerLoginScreen);
  assert.match(html, /BADBOY/);
  assert.match(html, /Owner Login/);
  assert.match(html, /Owner Token/);
  assert.match(html, /Without Owner Login,/);
  assert.match(html, /You cannot access the main app!/);
  assert.match(html, /Badboy AI/);
  assert.match(html, /Secure Sign In/);
  assert.match(html, />OR</);
  assert.match(html, /Built for the Real Power Users/);
  assert.match(html, /THINK BEYOND LIMITS/);
  assert.match(html, /disabled/);
  assert.match(html, /SecureStore/);
  assert.match(html, /Chat History ও সাধারণ Memory ফোনেই থাকবে/);
  assert.match(html, /Developer Agent-এর Project Memory ও Tasks Owner Token-সুরক্ষিত Cloudflare D1-এ সংরক্ষিত হয়/);
});

test('Owner Login submit handler delegates to owner auth and safely handles rejection', async () => {
  const { default: OwnerLoginScreen } = await ownerLoginScreenPromise;
  pressHandlers.length = 0;
  signInCalls.length = 0;
  rejectSignIn = true;
  hookState.length = 0;
  renderOwnerLogin(OwnerLoginScreen);
  assert.equal(pressHandlers.length, 1);
  await pressHandlers[0]();
  assert.deepEqual(signInCalls, ['']);
  rejectSignIn = false;
});

test('Owner Login submit handler completes after successful owner authentication', async () => {
  const { default: OwnerLoginScreen } = await ownerLoginScreenPromise;
  pressHandlers.length = 0;
  signInCalls.length = 0;
  rejectSignIn = false;
  hookState.length = 0;
  pressHandlers.length = 0;
  renderOwnerLogin(OwnerLoginScreen);
  await pressHandlers[0]();
  assert.deepEqual(signInCalls, ['']);
});

test('Owner Login ignores a second submit while an authentication request is pending', async () => {
  const { default: OwnerLoginScreen } = await ownerLoginScreenPromise;
  hookState.length = 0;
  signInCalls.length = 0;
  rejectSignIn = false;
  holdSignIn = true;
  pressHandlers.length = 0;

  renderOwnerLogin(OwnerLoginScreen);
  const firstSubmit = pressHandlers[0]();
  assert.equal(typeof resolvePendingSignIn, 'function');

  pressHandlers.length = 0;
  renderOwnerLogin(OwnerLoginScreen);
  assert.equal(pressHandlers.length, 1);
  await pressHandlers[0]();
  assert.deepEqual(signInCalls, ['']);

  resolvePendingSignIn?.();
  await firstSubmit;
  holdSignIn = false;
  resolvePendingSignIn = null;
});


test('Owner Token visibility control toggles between show and hide accessibly', async () => {
  const { default: OwnerLoginScreen } = await ownerLoginScreenPromise;
  hookState.length = 0;
  visibilityHandlers.length = 0;
  const initial = renderOwnerLogin(OwnerLoginScreen);
  assert.match(initial, /Show Owner Token/);
  assert.equal(visibilityHandlers.length, 1);
  visibilityHandlers[0]();
  const visible = renderOwnerLogin(OwnerLoginScreen);
  assert.match(visible, /Hide Owner Token/);
});
