import React, { useEffect } from 'react';
import { ActivityIndicator, AppState, Platform, View } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AssistantProvider, useAssistant } from '@/context/AssistantContext';
import { OwnerAuthProvider, useOwnerAuth } from '@/context/OwnerAuthContext';
import { setAuthTokenGetter, setBaseUrl } from '@workspace/api-client-react';
import { getOwnerToken } from '@/lib/assistant/ownerAuth';
import { apiBaseUrl, configuredApiDomain } from '@/lib/assistant/apiDomain';
import { canDrawFloatingAssistant, ensureFloatingAssistant, stopFloatingAssistant } from '@/lib/assistant/jarvis';
import { startInternalSkillJobPolling } from '@/lib/assistant/internalSkills/jobPoller';
import { setWakeWordBargeInEnabled } from '@/lib/assistant/wakeWord';
import InternalBrowserHost from '@/components/InternalBrowserHost';
import JarvisAlertBanner from '@/components/JarvisAlertBanner';
import JarvisNotificationTapHandler from '@/components/JarvisNotificationTapHandler';
import { Stack } from 'expo-router';

const domain = configuredApiDomain();
setBaseUrl(domain ? apiBaseUrl(domain) : null);
setAuthTokenGetter(getOwnerToken);

const queryClient = new QueryClient();

function RootLayoutNav() {
  const { ready, authenticated } = useOwnerAuth();
  const { ready: assistantReady, settings } = useAssistant();

  // Phase 3: sync the native wake barge-in gate from persisted settings as
  // soon as settings load, even when the Chat screen is not mounted (matches
  // the JS `jarvisBargeIn` default ON and the native gate default).
  useEffect(() => {
    if (!assistantReady) return;
    setWakeWordBargeInEnabled(settings.jarvisBargeIn !== false);
  }, [assistantReady, settings.jarvisBargeIn]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const syncFloatingAssistant = () => {
      // The overlay must never outlive the verified owner session.
      if (
        !ready ||
        !assistantReady ||
        !authenticated ||
        !settings.floatingAssistantEnabled ||
        !canDrawFloatingAssistant()
      ) {
        void stopFloatingAssistant().catch(() => undefined);
        return;
      }
      void ensureFloatingAssistant().catch((cause) => {
        console.warn('Could not restore the Jarvis floating assistant:', cause);
      });
    };

    syncFloatingAssistant();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') syncFloatingAssistant();
    });

    return () => {
      subscription.remove();
      void stopFloatingAssistant().catch(() => undefined);
    };
  }, [ready, assistantReady, authenticated, settings.floatingAssistantEnabled]);

  useEffect(() => {
    if (!ready || !authenticated) return;
    let appActive = AppState.currentState === 'active';
    const subscription = AppState.addEventListener('change', (state) => {
      appActive = state === 'active';
    });
    const stop = startInternalSkillJobPolling({
      isEnabled: () => appActive,
      onLog: (message) => {
        if (typeof __DEV__ !== 'undefined' && __DEV__) console.warn(`[internal-skills] ${message}`);
      },
    });
    return () => {
      subscription.remove();
      stop();
    };
  }, [ready, authenticated]);

  // Do not let Expo Router render a deep-linked screen until the persisted
  // owner session has been restored and verified.
  if (!ready) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#071426' }}>
        <ActivityIndicator color="#00D9FF" />
      </View>
    );
  }

  // Keep both routes registered. The login screen and tabs layout enforce
  // their own redirects after session restoration.
  return (
    <>
      <JarvisNotificationTapHandler />
      {authenticated ? <JarvisAlertBanner /> : null}
      <Stack screenOptions={{ headerShown: false, headerBackTitle: 'Back' }}>
        <Stack.Screen name="owner-login" options={{ headerShown: false, title: 'Owner Login' }} />
        <Stack.Screen name="jarvis" options={{ headerShown: false }} />
        <Stack.Screen name="jarvis-mode" options={{ headerShown: false, title: 'Jarvis Mode' }} />
        <Stack.Screen name="voice" options={{ headerShown: false, title: 'Badboy Voice' }} />
        <Stack.Screen name="developer-chat" options={{ headerShown: false, title: 'Developer Chat' }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Badboy AI' }} />
      </Stack>
      <InternalBrowserHost />
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <GestureHandlerRootView style={{ flex: 1 }}>
            <KeyboardProvider>
              <OwnerAuthProvider>
                <AssistantProvider>
                  <RootLayoutNav />
                </AssistantProvider>
              </OwnerAuthProvider>
            </KeyboardProvider>
          </GestureHandlerRootView>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
