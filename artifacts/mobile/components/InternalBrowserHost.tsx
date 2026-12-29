import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { browserController, type BrowserHostAdapter } from '@/lib/assistant/internalSkills/browserController';

interface PendingCommand {
  resolve: (value: string) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function escapeForScript(value: string): string {
  return JSON.stringify(value);
}

/**
 * Hidden WebView host that attaches to the internal browser controller.
 * It only loads a page after the Worker/device bridge queues a validated
 * browser_control job. No page is loaded at startup.
 */
export default function InternalBrowserHost() {
  const [uri, setUri] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const webRef = useRef<WebView>(null);
  const pending = useRef(new Map<string, PendingCommand>());
  const loadWaiter = useRef<PendingCommand | null>(null);
  const commandId = useRef(0);

  const adapter = useMemo<BrowserHostAdapter>(() => {
    const runScript = (body: string): Promise<string> => new Promise((resolve, reject) => {
      const ref = webRef.current;
      if (!ref) {
        reject(new Error('The in-app browser WebView is not ready.'));
        return;
      }
      commandId.current += 1;
      const id = `cmd-${commandId.current}`;
      const timer = setTimeout(() => {
        pending.current.delete(id);
        reject(new Error('Browser command timed out.'));
      }, 10_000);
      pending.current.set(id, { resolve, reject, timer });
      const message = (ok: boolean, expression: string) =>
        `window.ReactNativeWebView.postMessage(JSON.stringify({ id: ${escapeForScript(id)}, ok: ${ok}, ${ok ? 'result' : 'error'}: String(${expression}) }));`;
      const script = `(function(){try{var r=(function(){${body}})();${message(true, 'r')}}catch(e){${message(false, '(e&&e.message)||e')}}})();true;`;
      ref.injectJavaScript(script);
    });

    return {
      async load(url) {
        await new Promise<void>((resolve, reject) => {
          if (loadWaiter.current) {
            clearTimeout(loadWaiter.current.timer);
            loadWaiter.current.reject(new Error('Browser navigation was replaced.'));
          }
          const timer = setTimeout(() => {
            if (loadWaiter.current) {
              loadWaiter.current = null;
              reject(new Error('Browser page load timed out.'));
            }
          }, 20_000);
          loadWaiter.current = {
            resolve: () => resolve(),
            reject,
            timer,
          };
          setUri(url);
          setReloadKey((key) => key + 1);
        });
      },
      async read(maxChars) {
        const limit = Math.max(1, Math.min(8000, Math.floor(maxChars)));
        const text = await runScript(
          `var t=(document.body&&document.body.innerText)||'';return t.slice(0,${limit});`,
        );
        return text;
      },
      async click(selector) {
        await runScript(
          `var s=${escapeForScript(selector)};var el=document.querySelector(s);if(!el)throw new Error('Element not found');el.click();return 'clicked';`,
        );
      },
      async fill(selector, text) {
        await runScript(
          `var s=${escapeForScript(selector)};var v=${escapeForScript(text)};var el=document.querySelector(s);if(!el)throw new Error('Element not found');el.focus();el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return 'filled';`,
        );
      },
    };
  }, []);

  useEffect(() => {
    browserController.attach(adapter);
    return () => {
      browserController.detach(adapter);
      for (const command of pending.current.values()) {
        clearTimeout(command.timer);
        command.reject(new Error('Browser host detached.'));
      }
      pending.current.clear();
      if (loadWaiter.current) {
        clearTimeout(loadWaiter.current.timer);
        loadWaiter.current.reject(new Error('Browser host detached.'));
        loadWaiter.current = null;
      }
    };
  }, [adapter]);

  if (!uri) return null;

  return (
    <View style={styles.hidden} pointerEvents="none">
      <WebView
        ref={webRef}
        key={`${uri}:${reloadKey}`}
        source={{ uri }}
        style={styles.webView}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        onLoadEnd={() => {
          const waiter = loadWaiter.current;
          if (waiter) {
            loadWaiter.current = null;
            clearTimeout(waiter.timer);
            waiter.resolve('');
          }
        }}
        onError={(event: { nativeEvent?: { description?: string } }) => {
          const message = event.nativeEvent?.description || 'Browser page failed to load.';
          const waiter = loadWaiter.current;
          if (waiter) {
            loadWaiter.current = null;
            clearTimeout(waiter.timer);
            waiter.reject(new Error(message));
          }
        }}
        onMessage={(event: { nativeEvent?: { data?: string } }) => {
          let payload: { id?: string; ok?: boolean; result?: string; error?: string };
          try {
            payload = JSON.parse(event.nativeEvent?.data ?? '{}');
          } catch {
            return;
          }
          if (!payload.id) return;
          const command = pending.current.get(payload.id);
          if (!command) return;
          pending.current.delete(payload.id);
          clearTimeout(command.timer);
          if (payload.ok) command.resolve(payload.result ?? '');
          else command.reject(new Error(payload.error || 'Browser command failed.'));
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
