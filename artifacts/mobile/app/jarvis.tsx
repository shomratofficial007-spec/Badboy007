import { Redirect, useLocalSearchParams } from 'expo-router';

import { useOwnerAuth } from '@/context/OwnerAuthContext';
import { resolveScreenContextKeepPolicy } from '@/lib/assistant/screenContextCore';

export default function JarvisDeepLink() {
  const { ready, authenticated } = useOwnerAuth();
  const params = useLocalSearchParams<{
    screen_context?: string | string[];
    screen_context_type?: string | string[];
    action?: string | string[];
  }>();
  const context = Array.isArray(params.screen_context) ? params.screen_context[0] : params.screen_context;
  if (!ready) return null;
  if (!authenticated) return <Redirect href="/owner-login" />;
  // Forward provenance with the context: valid multi/single values survive
  // this redirect, anything else is forwarded absent so the Chat consumer
  // fails loud (drop + log) instead of silently guessing a keep policy.
  const type = Array.isArray(params.screen_context_type) ? params.screen_context_type[0] : params.screen_context_type;
  const forwarded: Record<string, string> = context
    ? resolveScreenContextKeepPolicy(type)
      ? { screen_context: context, screen_context_type: type as string }
      : { screen_context: context }
    : {};
  // Phase 3: the bubble mic button opens badboyai://jarvis?action=listen;
  // forward the action so Chat stops TTS and starts listening immediately.
  const action = Array.isArray(params.action) ? params.action[0] : params.action;
  if (action === 'listen') forwarded.action = 'listen';
  return <Redirect href={Object.keys(forwarded).length ? { pathname: '/(tabs)', params: forwarded } : '/(tabs)'} />;
}
