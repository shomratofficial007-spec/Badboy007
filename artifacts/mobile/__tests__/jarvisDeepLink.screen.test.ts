import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

let routeParams: Record<string, unknown> = {};

mock.module('expo-router', {
  namedExports: {
    Redirect: ({ href }: { href: unknown }) =>
      React.createElement('output', { 'data-href': JSON.stringify(href) }, JSON.stringify(href)),
    useLocalSearchParams: () => routeParams,
  },
});

mock.module('../context/OwnerAuthContext.tsx', {
  namedExports: { useOwnerAuth: () => ({ ready: true, authenticated: true }) },
});

const jarvisScreenPromise = import('../app/jarvis');

async function renderJarvis(): Promise<unknown> {
  const { default: JarvisDeepLink } = await jarvisScreenPromise;
  const html = renderToStaticMarkup(React.createElement(JarvisDeepLink));
  const match = html.match(/data-href="([^"]*)"/);
  assert.ok(match, `expected a Redirect href in markup: ${html}`);
  return JSON.parse(match[1].replace(/&quot;/g, '"'));
}

test('jarvis preserves multi provenance when forwarding screen context', async () => {
  routeParams = { screen_context: 'multi text', screen_context_type: 'multi' };
  assert.deepEqual(await renderJarvis(), {
    pathname: '/(tabs)',
    params: { screen_context: 'multi text', screen_context_type: 'multi' },
  });
});

test('jarvis preserves single provenance when forwarding screen context', async () => {
  routeParams = { screen_context: 'single text', screen_context_type: 'single' };
  assert.deepEqual(await renderJarvis(), {
    pathname: '/(tabs)',
    params: { screen_context: 'single text', screen_context_type: 'single' },
  });
});

test('jarvis bubble mic deep link forwards action=listen to chat', async () => {
  routeParams = { action: 'listen' };
  assert.deepEqual(await renderJarvis(), {
    pathname: '/(tabs)',
    params: { action: 'listen' },
  });
});

test('jarvis forwards invalid provenance absent so the consumer fails loud', async () => {
  routeParams = { screen_context: 'some text', screen_context_type: 'bogus' };
  assert.deepEqual(await renderJarvis(), {
    pathname: '/(tabs)',
    params: { screen_context: 'some text' },
  });
});

test('jarvis forwards missing provenance absent so the consumer fails loud', async () => {
  routeParams = { screen_context: 'some text' };
  assert.deepEqual(await renderJarvis(), {
    pathname: '/(tabs)', params: { screen_context: 'some text' },
  });
});
