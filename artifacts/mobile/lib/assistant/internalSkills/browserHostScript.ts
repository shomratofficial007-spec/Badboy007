/**
 * Page-side script and reply validation for the hidden in-app browser host.
 *
 * Native commands carry a per-session CSPRNG token; only the injected closure
 * knows the token and the captured ReactNativeWebView.postMessage binding.
 * Page scripts and third-party frames therefore cannot forge command results
 * or trigger commands. The script listens on both document (Android WebView
 * postMessage) and window (iOS WKWebView postMessage) with per-command dedupe.
 */
import { assertSafeBrowserUrl } from './browserController';

export const BROWSER_HOST_REPLY_CHANNEL = 'badboy-internal-browser-reply';
export const BROWSER_HOST_RESPONSE_MARKER = '__badboyResponse';
export const BROWSER_HOST_MESSAGE_TOKEN_FIELD = 'token';
export const BROWSER_HOST_REPLY_MAX_CHARS = 64_000;

export interface BrowserHostReply {
  id: string;
  ok: boolean;
  result?: string;
  error?: string;
}

export async function createBrowserRandomHex(byteLength: number): Promise<string> {
  if (!Number.isInteger(byteLength) || byteLength < 1 || byteLength > 1024) {
    throw new Error('Secure random byte length is invalid.');
  }
  let Crypto: typeof import('expo-crypto');
  try {
    Crypto = require('expo-crypto') as typeof import('expo-crypto');
  } catch {
    throw new Error('Secure random generation is unavailable on this device; the in-app browser cannot start.');
  }
  if (typeof Crypto.getRandomBytesAsync !== 'function') {
    throw new Error('Secure random generation is unavailable on this device; the in-app browser cannot start.');
  }
  // getRandomBytesAsync uses the native CSPRNG; getRandomBytes can fall back
  // to Math.random in development builds and must never be used for tokens.
  const bytes = await Crypto.getRandomBytesAsync(byteLength);
  if (!bytes || typeof bytes.length !== 'number' || bytes.length !== byteLength) {
    throw new Error('Secure random generation returned an invalid byte length.');
  }
  let hex = '';
  for (let index = 0; index < bytes.length; index += 1) {
    hex += bytes[index].toString(16).padStart(2, '0');
  }
  return hex;
}

/** Allow only public https URLs, plus the WebView's harmless about:blank. */
export function isAllowedBrowserNavigation(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  if (rawUrl === 'about:blank') return true;
  try {
    assertSafeBrowserUrl(rawUrl);
    return true;
  } catch {
    return false;
  }
}

export function parseBrowserHostReply(raw: unknown, expectedToken: string): BrowserHostReply | null {
  if (typeof raw !== 'string' || raw.length > BROWSER_HOST_REPLY_MAX_CHARS || !expectedToken) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record.channel !== BROWSER_HOST_REPLY_CHANNEL) return null;
  if (record[BROWSER_HOST_RESPONSE_MARKER] !== true) return null;
  if (typeof record[BROWSER_HOST_MESSAGE_TOKEN_FIELD] !== 'string'
    || record[BROWSER_HOST_MESSAGE_TOKEN_FIELD] !== expectedToken) return null;
  if (typeof record.id !== 'string' || !record.id || record.id.length > 200) return null;
  if (typeof record.ok !== 'boolean') return null;
  if (record.ok) {
    if (typeof record.result !== 'string') return null;
    return { id: record.id, ok: true, result: record.result };
  }
  if (typeof record.error !== 'string') return null;
  return { id: record.id, ok: false, error: record.error };
}

/**
 * Build the injected page script for one page session. The token is embedded
 * only inside the closure and never written to a global property.
 */
export function buildBrowserHostScript(token: string): string {
  if (typeof token !== 'string' || token.length < 32) {
    throw new Error('Browser host session token is invalid.');
  }
  const safeToken = JSON.stringify(token);
  const safeChannel = JSON.stringify(BROWSER_HOST_REPLY_CHANNEL);
  return [
    '(function(){',
    'try{if(window.top&&window.top!==window){return;}}catch(e){return;}',
    'if(window.__badboyInternalBrowserHostInstalled){return;}',
    'try{Object.defineProperty(window,"__badboyInternalBrowserHostInstalled",{value:true,writable:false,configurable:false,enumerable:false});}catch(e){return;}',
    `var TOKEN=${safeToken};`,
    `var CHANNEL=${safeChannel};`,
    'var bridge=window.ReactNativeWebView;',
    'if(!bridge||typeof bridge.postMessage!=="function"){return;}',
    'var nativePost=bridge.postMessage.bind(bridge);',
    'var jsonParse=JSON.parse.bind(JSON);',
    'var jsonStringify=JSON.stringify.bind(JSON);',
    'var handled=Object.create(null);',
    'var handledOrder=[];',
    'function seen(id){if(Object.prototype.hasOwnProperty.call(handled,id)){return true;}handled[id]=true;handledOrder.push(id);if(handledOrder.length>100){delete handled[handledOrder.shift()];}return false;}',
    'function reply(payload){try{nativePost(jsonStringify(payload));}catch(e){}}',
    'function handle(event){',
    'var raw=event&&event.data;',
    'if(typeof raw!=="string"){return false;}',
    'if(event.source&&event.source!==window){return false;}',
    'var a;',
    'try{a=jsonParse(raw);}catch(e){return false;}',
    'if(!a||typeof a!=="object"||typeof a.id!=="string"||a.id.length===0||a.id.length>200){return false;}',
    'if(a.token!==TOKEN){return false;}',
    'if(seen(a.id)){return true;}',
    'try{',
    'var r;',
    'if(a.op==="read"){var lim=typeof a.limit==="number"&&isFinite(a.limit)?Math.max(0,Math.min(8000,Math.floor(a.limit))):0;var t=(document.body&&document.body.innerText)||"";r=t.slice(0,lim);}',
    'else if(a.op==="click"){var el=document.querySelector(a.selector);if(!el){throw new Error("Element not found");}el.click();r="clicked";}',
    'else if(a.op==="fill"){var field=document.querySelector(a.selector);if(!field){throw new Error("Element not found");}field.focus();field.value=a.text;field.dispatchEvent(new Event("input",{bubbles:true}));field.dispatchEvent(new Event("change",{bubbles:true}));r="filled";}',
    'else{throw new Error("Unsupported browser command");}',
    'reply({channel:CHANNEL,__badboyResponse:true,id:a.id,token:TOKEN,ok:true,result:String(r)});',
    '}catch(e){',
    'reply({channel:CHANNEL,__badboyResponse:true,id:a.id,token:TOKEN,ok:false,error:String((e&&e.message)||e)});',
    '}',
    'return true;',
    '}',
    'function listener(event){',
    'var handledCommand=false;',
    'try{handledCommand=handle(event);}catch(e){handledCommand=false;}',
    'if(handledCommand&&event&&typeof event.stopImmediatePropagation==="function"){try{event.stopImmediatePropagation();}catch(e){}}',
    '}',
    'document.addEventListener("message",listener,true);',
    'window.addEventListener("message",listener,true);',
    '})();',
  ].join('');
}
