import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import BadboyVoiceScreen from '@/components/voice-unique/BadboyVoiceScreen';

/**
 * Unique Badboy Voice picker (orb + wave + gender tint).
 * Opened from Settings → Voice → "নতুন Voice UI".
 */
export default function VoiceRoute() {
  const router = useRouter();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#07070A' }} edges={['top', 'left', 'right']}>
      <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4 }}>
        <Pressable
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/');
            }
          }}
          accessibilityRole="button"
          accessibilityLabel="ফিরে যান"
          hitSlop={12}
          style={{ alignSelf: 'flex-start', paddingVertical: 6, paddingHorizontal: 4 }}
        >
          <Text style={{ color: '#00F5D4', fontSize: 15, fontWeight: '600' }}>← ফিরে যান</Text>
        </Pressable>
      </View>
      <BadboyVoiceScreen />
    </SafeAreaView>
  );
}
