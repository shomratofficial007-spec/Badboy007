import { Feather } from '@expo/vector-icons';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

function getAppVersion(): string {
  try {
    const Constants = require('expo-constants');
    const version = Constants?.expoConfig?.version ?? Constants?.nativeAppVersion;
    return typeof version === 'string' && version ? version : '1.0.0';
  } catch {
    return '1.0.0';
  }
}

import type { SettingsColors } from './settingsTheme';

interface SettingsProfileCardProps {
  colors: SettingsColors;
  onlineAI: boolean;
  onOpenAccount: () => void;
}

export function SettingsProfileCard({ colors, onlineAI, onOpenAccount }: SettingsProfileCardProps) {
  const version = getAppVersion();
  return (
    <View style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <Image
        source={require('../../assets/images/badboy-settings-avatar.jpg')}
        resizeMode="cover"
        style={styles.avatar}
        accessibilityLabel="Badboy AI avatar"
      />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <View style={styles.nameRow}>
          <Text style={[styles.name, { color: colors.foreground }]}>Badboy AI</Text>
          <Feather name="award" size={15} color={colors.primary} />
        </View>
        <View style={[styles.versionPill, { borderColor: colors.border, backgroundColor: colors.secondary }]}>
          <Text style={[styles.versionText, { color: colors.foreground }]}>v{version}</Text>
        </View>
        <Text numberOfLines={1} style={[styles.tagline, { color: colors.foreground }]}>Smart • Secure • Powerful</Text>
        <View style={styles.onlineRow}>
          <View style={[styles.onlineDot, { backgroundColor: onlineAI ? '#00e676' : '#f97316' }]} />
          <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>{onlineAI ? 'Online' : 'Offline'}</Text>
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open account settings"
        onPress={onOpenAccount}
        style={[styles.plusButton, { backgroundColor: colors.primary }]}
      >
        <Feather name="plus" size={17} color="#ffffff" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row', alignItems: 'center', gap: 14, borderWidth: 1.5,
    borderRadius: 18, padding: 16,
  },
  avatar: { width: 66, height: 66, borderRadius: 33, backgroundColor: '#160923' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { fontSize: 19, fontWeight: '900' },
  versionPill: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 9, paddingHorizontal: 8, paddingVertical: 2 },
  versionText: { fontSize: 12, fontWeight: '700' },
  tagline: { fontSize: 12, fontWeight: '800' },
  onlineRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  onlineDot: { width: 8, height: 8, borderRadius: 4 },
  plusButton: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
});
