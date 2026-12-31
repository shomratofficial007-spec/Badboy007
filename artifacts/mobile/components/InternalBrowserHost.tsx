import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

import {
  assertSafeBrowserUrl,
  browserController,
  type BrowserHostAdapter,
} from '@/lib/assistant/internalSkills/browserController';
import {
  buildBrowserHostScript,
  createBrowserRandomHex,
  isAllowedBrowserNavigation,
  parseBrowserHostReply,
} from '@/lib/assistant/internalSkills/browserHostScript';

interface PendingCommand {
  resolve: (value: string) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  token: string;
}

type BrowserCommand =
  | { op: 'read'; limit: number }
  | { op: 'click'; selector: string }
  | { op: 'fill'; selector: string; text: string };

type BrowserCommandPayload = BrowserCommand & { id: string; token: string };

interface BrowserSession {
  uri: string;
  token: string;
  key: number;
}

/**
 * Hidden WebView host that attaches to the internal browser controller.
 * It only loads a page after the Worker/device bridge queues a validated
 * browser_control job. No page is loaded at startup.
 *
 * Page-side navigation requests (redirects, link clicks, iframe loads) are
 * re-validated with the same SSRF guard as the initial URL. Commands and
 * replies use a per-load CSPRNG token carried only inside the injected
 * closure, and all page/native messages are parsed through the strict reply
 * envelope so page scripts cannot forge or trigger browser commands.
 */
export default function InternalBrowserHost() {
  const [session, setSession] = useState<BrowserSession | null>(null);
  const webRef = useRef<WebView>(null);
  const pending = useRef(new Map<string, PendingCommand>());
  const loadWaiter = useRef<{ resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> } | null>(null);
  const commandId = useRef(0);
  const sessionKey = useRef(0);
  const loadGeneration = useRef(0);
  const sessionRef = useRef<BrowserSession | null>(null);
  const allowedOrigins = useRef<Set<string>>(new Set());
  const mounted = useRef(true);
  sessionRef.current = session;

  const failPending = (error: Error) => {
    for (const command of pending.current.values()) {
      clearTimeout(command.timer);
      command.reject(error);
    }
    pending.current.clear();
  };

  const failLoadWaiter = (error: Error) => {
    const waiter = loadWaiter.current;
    if (!waiter) return;
    loadWaiter.current = null;
    clearTimeout(waiter.timer);
    waiter.reject(error);
  };

  const adapter = useMemo<BrowserHostAdapter>(() => {
    const runScript = (command: BrowserCommand): Promise<string> => new Promise((resolve, reject) => {
      const ref = webRef.current;
      const current = sessionRef.current;
      if (!ref || !current) {
        reject(new Error('The in-app browser WebView is not ready.'));
        return;
      }
      commandId.current += 1;
      const id = `cmd-${commandId.current}`;
      const token = current.token;
      const timer = setTimeout(() => {
        pending.current.delete(id);
        reject(new Error('Browser command timed out.'));
      }, 10_000);
      pending.current.set(id, { resolve, reject, timer, token });
      const payload: BrowserCommandPayload = { ...command, id, token };
      try {
        ref.postMessage(JSON.stringify(payload));
      } catch {
        pending.current.delete(id);
        clearTimeout(timer);
        reject(new Error('Browser command could not be sent.'));
      }
    });

    return {
      async load(rawUrl) {
        const safe = assertSafeBrowserUrl(rawUrl);
        allowedOrigins.current = new Set([new URL(safe).origin]);
        loadGeneration.current += 1;
        const generation = loadGeneration.current;
        failPending(new Error('Browser navigation was replaced.'));
        failLoadWaiter(new Error('Browser navigation was replaced.'));
        const token = await createBrowserRandomHex(32);
        if (!mounted.current || generation !== loadGeneration.current) {
          throw new Error('Browser navigation was replaced.');
        }
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            if (loadWaiter.current) {
              loadWaiter.current = null;
              reject(new Error('Browser page load timed out.'));
            }
          }, 20_000);
          loadWaiter.current = { resolve, reject, timer };
          sessionKey.current += 1;
          setSession({ uri: safe, token, key: sessionKey.current });
        });
      },
      async read(maxChars) {
        const limit = Math.max(1, Math.min(8000, Math.floor(maxChars)));
        return runScript({ op: 'read', limit });
      },
      async click(selector) {
        await runScript({ op: 'click', selector });
      },
      async fill(selector, text) {
        await runScript({ op: 'fill', selector, text });
      },
    };
  }, []);

  useEffect(() => {
    mounted.current = true;
    browserController.attach(adapter);
    return () => {
      mounted.current = false;
      loadGeneration.current += 1;
      browserController.detach(adapter);
      failPending(new Error('Browser host detached.'));
      failLoadWaiter(new Error('Browser host detached.'));
    };
  }, [adapter]);

  if (!session) return null;

  const script = buildBrowserHostScript(session.token);

  return (
    <View style={styles.hidden} pointerEvents="none">
      <WebView
        ref={webRef}
        key={`${session.uri}:${session.key}`}
        source={{ uri: session.uri }}
        style={styles.webView}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        injectedJavaScriptBeforeContentLoaded={script}
        injectedJavaScript={script}
        onShouldStartLoadWithRequest={(event) => {
          const url = event?.url ?? '';
          if (isAllowedBrowserNavigation(url)) {
            if (event?.isTopFrame !== false && url.startsWith('https://')) {
              try {
                allowedOrigins.current.add(new URL(url).origin);
              } catch {
                // The navigation guard already accepted this URL; ignore an
                // origin bookkeeping failure rather than blocking the page.
              }
            }
            return true;
          }
          if (event?.isTopFrame !== false) {
            const error = new Error('Browser navigation blocked by SSRF guard: only public https URLs are allowed.');
            failLoadWaiter(error);
            failPending(error);
          }
          return false;
        }}
        onLoadEnd={() => {
          const waiter = loadWaiter.current;
          if (waiter) {
            loadWaiter.current = null;
            clearTimeout(waiter.timer);
            waiter.resolve();
          }
        }}
        onError={(event: { nativeEvent?: { description?: string } }) => {
          const message = event.nativeEvent?.description || 'Browser page failed to load.';
          failLoadWaiter(new Error(message));
        }}
        onMessage={(event: { nativeEvent?: { data?: string; url?: string } }) => {
          const current = sessionRef.current;
          if (!current) return;
          const sourceUrl = event.nativeEvent?.url;
          if (!sourceUrl) return;
          let sourceOrigin: string;
          try {
            sourceOrigin = new URL(sourceUrl).origin;
          } catch {
            return;
          }
          if (!allowedOrigins.current.has(sourceOrigin)) return;
          const reply = parseBrowserHostReply(event.nativeEvent?.data, current.token);
          if (!reply) return;
          const command = pending.current.get(reply.id);
          if (!command) return;
          if (command.token !== current.token) return;
          pending.current.delete(reply.id);
          clearTimeout(command.timer);
          if (reply.ok) command.resolve(reply.result ?? '');
          else command.reject(new Error(reply.error || 'Browser command failed.'));
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // 1x1 px keeps Android WebView layout/JS alive without covering the UI.
  hidden: { position: 'absolute', width: 1, height: 1, opacity: 0, left: -10, top: -10 },
  webView: { width: 1, height: 1, backgroundColor: 'transparent' },
});
