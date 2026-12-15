import { Redirect, useLocalSearchParams } from 'expo-router';

import { useOwnerAuth } from '@/context/OwnerAuthContext';
import { resolveScreenContextKeepPolicy } from '@/lib/assistant/screenContextCore';

export default function JarvisDeepLink() {
  const { ready, authenticated } = useOwnerAuth();
  const params = useLocalSearchParams<{ screen_context?: string | string[]; screen_context_type?: string | string[] }>();
  const context = Array.isArray(params.screen_context) ? params.screen_context[0] : params.screen_context;
  if (!ready) return null;
  if (!authenticated) return <Redirect href="/owner-login" />;
  // Forward provenance with the context: valid multi/single values survive
  // this redirect, anything else is forwarded absent so the Chat consumer
  // fails loud (drop + log) instead of silently guessing a keep policy.
  const type = Array.isArray(params.screen_context_type) ? params.screen_context_type[0] : params.screen_context_type;
  const forwardedParams = context
    ? resolveScreenContextKeepPolicy(type)
      ? { screen_context: context, screen_context_type: type as string }
      : { screen_context: context }
    : undefined;
  return <Redirect href={forwardedParams ? { pathname: '/(tabs)', params: forwardedParams } : '/(tabs)'} />;
}
