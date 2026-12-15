import { Redirect, useLocalSearchParams } from 'expo-router';
import { useOwnerAuth } from '@/context/OwnerAuthContext';

export default function JarvisDeepLink() {
  const { ready, authenticated } = useOwnerAuth();
  const params = useLocalSearchParams<{ screen_context?: string | string[]; screen_context_keep?: string | string[] }>();
  const context = Array.isArray(params.screen_context) ? params.screen_context[0] : params.screen_context;
  const keep = Array.isArray(params.screen_context_keep) ? params.screen_context_keep[0] : params.screen_context_keep;
  if (!ready) return null;
  if (!authenticated) return <Redirect href="/owner-login" />;
  // Forward the keep policy with the context so a tail-kept (multi-capture)
  // context stays tail-kept through this redirect instead of silently
  // reverting to the snapshot default in Chat.
  const forwardedParams = context
    ? keep === 'tail'
      ? { screen_context: context, screen_context_keep: keep }
      : { screen_context: context }
    : undefined;
  return <Redirect href={forwardedParams ? { pathname: '/(tabs)', params: forwardedParams } : '/(tabs)'} />;
}
