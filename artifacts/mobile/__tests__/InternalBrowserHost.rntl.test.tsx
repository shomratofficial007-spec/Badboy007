import { render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import InternalBrowserHost from '@/components/InternalBrowserHost';
import { browserController } from '@/lib/assistant/internalSkills/browserController';
import { BROWSER_HOST_REPLY_CHANNEL } from '@/lib/assistant/internalSkills/browserHostScript';

const mockPosted: string[] = [];
const mockWebViewProps: { current: Record<string, any> | null } = { current: null };

jest.mock('react-native-webview', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    WebView: ReactModule.forwardRef((props: Record<string, any>, ref: unknown) => {
      ReactModule.useImperativeHandle(ref, () => ({
        postMessage: (message: string) => {
          mockPosted.push(message);
        },
      }));
      mockWebViewProps.current = props;
      return ReactModule.createElement(View, { testID: 'browser-webview' });
    }),
  };
});

jest.mock('expo-crypto', () => ({
  getRandomBytesAsync: jest.fn(async (length: number) =>
    Uint8Array.from({ length }, (_, index) => index)),
  getRandomBytes: jest.fn(() => {
    throw new Error('synchronous getRandomBytes must not be used');
  }),
}));

function tokenFromInjectedScript(script: string): string {
  const match = script.match(/var TOKEN="([0-9a-f]+)";/);
  if (!match) throw new Error('injected script did not carry a closure token');
  return match[1];
}

describe('InternalBrowserHost', () => {
  beforeEach(() => {
    mockPosted.length = 0;
    mockWebViewProps.current = null;
  });

  it('blocks unsafe redirects and validates authenticated command replies from the page', async () => {
    await render(<InternalBrowserHost />);
    expect(browserController.isAttached()).toBe(true);
    expect(screen.queryByTestId('browser-webview')).toBeNull();

    // A redirect to a private address is rejected before the WebView navigates.
    const blockedOpen = browserController.open('https://example.com/start');
    await waitFor(() => expect(screen.getByTestId('browser-webview')).toBeOnTheScreen());
    const blockedProps = mockWebViewProps.current!;
    expect(blockedProps.source).toEqual({ uri: 'https://example.com/start' });
    expect(blockedProps.onShouldStartLoadWithRequest({
      url: 'https://127.0.0.1/admin', isTopFrame: true,
    })).toBe(false);
    await expect(blockedOpen).rejects.toThrow(/blocked/i);

    // Public navigations and about:blank remain allowed.
    expect(blockedProps.onShouldStartLoadWithRequest({
      url: 'https://example.com/redirected', isTopFrame: true,
    })).toBe(true);
    expect(blockedProps.onShouldStartLoadWithRequest({
      url: 'about:blank', isTopFrame: false,
    })).toBe(true);
    expect(blockedProps.onShouldStartLoadWithRequest({
      url: 'http://example.com/', isTopFrame: true,
    })).toBe(false);

    // Open a fresh page and complete loading.
    const open = browserController.open('https://example.com/page');
    await waitFor(() => expect(mockWebViewProps.current?.source?.uri).toBe('https://example.com/page'));
    const props = mockWebViewProps.current!;
    const token = tokenFromInjectedScript(props.injectedJavaScript);
    expect(props.injectedJavaScriptBeforeContentLoaded).toBe(props.injectedJavaScript);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    props.onLoadEnd();

    const opened = JSON.parse(await open) as { opened: boolean; url: string };
    expect(opened.opened).toBe(true);
    expect(opened.url).toBe('https://example.com/page');

    // A page script reply with the wrong token is ignored.
    const readPromise = browserController.read(20);
    expect(mockPosted.length).toBe(1);
    const command = JSON.parse(mockPosted[0]) as { id: string; token: string; op: string; limit: number };
    expect(command.op).toBe('read');
    expect(command.limit).toBe(20);
    expect(command.token).toBe(token);

    props.onMessage({
      nativeEvent: {
        url: 'https://example.com/page',
        data: JSON.stringify({
          channel: BROWSER_HOST_REPLY_CHANNEL,
          id: command.id,
          token: 'wrong-token',
          ok: true,
          result: 'forged page text',
        }),
      },
    });
    // A valid reply whose source URL is not a public https page is also ignored.
    props.onMessage({
      nativeEvent: {
        url: 'https://192.168.1.5/private',
        data: JSON.stringify({
          channel: BROWSER_HOST_REPLY_CHANNEL,
          id: command.id,
          token,
          ok: true,
          result: 'blocked source reply',
        }),
      },
    });
    props.onMessage({
      nativeEvent: {
        url: 'https://example.com/page',
        data: JSON.stringify({
          channel: BROWSER_HOST_REPLY_CHANNEL,
          __badboyResponse: true,
          id: command.id,
          token,
          ok: true,
          result: 'real authenticated page text',
        }),
      },
    });
    const result = JSON.parse(await readPromise) as { text: string };
    expect(result.text).toBe('real authenticated page text');
  });

  it('rejects cross-origin, missing-nonce and unknown-command messages and blocks metadata redirects', async () => {
    await render(<InternalBrowserHost />);
    const open = browserController.open('https://example.com/secure');
    await waitFor(() => expect(screen.getByTestId('browser-webview')).toBeOnTheScreen());
    const props = mockWebViewProps.current!;
    const token = tokenFromInjectedScript(props.injectedJavaScript);
    props.onLoadEnd();
    await open;

    expect(props.onShouldStartLoadWithRequest({
      url: 'https://169.254.169.254/latest/meta-data/', isTopFrame: true,
    })).toBe(false);

    const readPromise = browserController.read(20);
    const command = JSON.parse(mockPosted[mockPosted.length - 1]) as { id: string; token: string };
    const baseReply = {
      channel: BROWSER_HOST_REPLY_CHANNEL,
      __badboyResponse: true,
      id: command.id,
      token,
      ok: true,
      result: 'accepted',
    };

    props.onMessage({
      nativeEvent: {
        url: 'https://evil.example/secure',
        data: JSON.stringify(baseReply),
      },
    });
    props.onMessage({
      nativeEvent: {
        url: 'https://example.com/secure',
        data: JSON.stringify({ ...baseReply, token: undefined }),
      },
    });
    props.onMessage({
      nativeEvent: {
        url: 'https://example.com/secure',
        data: JSON.stringify({ ...baseReply, id: 'cmd-unknown' }),
      },
    });

    // None of the spoofed messages may resolve the pending command.
    await expect(Promise.race([
      readPromise.then((value) => `resolved:${JSON.stringify(value)}`),
      new Promise((resolve) => setTimeout(() => resolve('still-pending'), 20)),
    ])).resolves.toBe('still-pending');

    props.onMessage({
      nativeEvent: { url: 'https://example.com/secure', data: JSON.stringify(baseReply) },
    });
    const result = JSON.parse(await readPromise) as { text: string };
    expect(result.text).toBe('accepted');

    // A duplicate native delivery is ignored after the command is consumed.
    expect(() => props.onMessage({
      nativeEvent: { url: 'https://example.com/secure', data: JSON.stringify(baseReply) },
    })).not.toThrow();
  });

  it('detaches from the browser controller when unmounted', async () => {
    const view = await render(<InternalBrowserHost />);
    expect(browserController.isAttached()).toBe(true);
    await view.unmount();
    expect(browserController.isAttached()).toBe(false);
  });
});
