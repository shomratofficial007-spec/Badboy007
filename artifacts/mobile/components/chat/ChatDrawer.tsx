import { Feather } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BadboyLogo } from '@/components/BadboyLogo';

import type { ChatColors, ChatInsets } from './chatTheme';

interface ChatDrawerProps {
  open: boolean;
  colors: ChatColors;
  insets: ChatInsets;
  onClose: () => void;
  onNewChat: () => void;
  onSearch: () => void;
  onHistory: () => void;
  onOptions: () => void;
  onSettings: () => void;
  onAiStyle: () => void;
  onCreative: () => void;
  onDeveloperMode: () => void;
  onHelp: () => void;
}

/** Left navigation drawer opened from the chat header. */
export function ChatDrawer({
  open,
  colors,
  insets,
  onClose,
  onNewChat,
  onSearch,
  onHistory,
  onOptions,
  onSettings,
  onAiStyle,
  onCreative,
  onDeveloperMode,
  onHelp,
}: ChatDrawerProps) {
  if (!open) return null;

  return (
    <View style={[styles.drawerScrim, { backgroundColor: 'rgba(0,0,0,0.58)' }]}>
      <Pressable style={styles.drawerOutside} onPress={onClose} accessibilityLabel="মেনু বন্ধ করুন" />
      <View
        style={[
          styles.drawerPanel,
          {
            backgroundColor: colors.card,
            borderRightColor: colors.border,
            paddingTop: Math.max(insets.top, 14) + 10,
            paddingBottom: Math.max(insets.bottom, 12),
          },
        ]}
      >
        <View style={styles.drawerBrand}>
          <BadboyLogo size={42} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.brandTitle, { color: colors.foreground }]}>Badboy AI</Text>
            <Text style={[styles.brandSub, { color: colors.mutedForeground }]}>তোমার AI সহকারী</Text>
          </View>
          <Pressable onPress={onClose} style={styles.iconButton} accessibilityLabel="বন্ধ করুন">
            <Feather name="x" size={19} color={colors.foreground} />
          </Pressable>
        </View>
        <Pressable style={[styles.drawerPrimary, { backgroundColor: colors.primary }]} onPress={onNewChat}>
          <Feather name="plus" size={18} color={colors.primaryForeground} />
          <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>নতুন চ্যাট</Text>
        </Pressable>
        <Pressable style={styles.drawerItem} onPress={onSearch}>
          <Feather name="search" size={18} color={colors.foreground} />
          <Text style={[styles.drawerItemText, { color: colors.foreground }]}>চ্যাট খুঁজুন</Text>
        </Pressable>
        <Pressable style={styles.drawerItem} onPress={onHistory}>
          <Feather name="clock" size={18} color={colors.foreground} />
          <Text style={[styles.drawerItemText, { color: colors.foreground }]}>চ্যাট হিস্টোরি</Text>
        </Pressable>
        <Pressable style={styles.drawerItem} onPress={onOptions}>
          <Feather name="bookmark" size={18} color={colors.foreground} />
          <Text style={[styles.drawerItemText, { color: colors.foreground }]}>চ্যাট অপশন</Text>
        </Pressable>
        <View style={[styles.drawerDivider, { backgroundColor: colors.border }]} />
        <Pressable style={styles.drawerItem} onPress={onSettings}>
          <Feather name="settings" size={18} color={colors.foreground} />
          <Text style={[styles.drawerItemText, { color: colors.foreground }]}>সেটিংস</Text>
          <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
        </Pressable>
        <Pressable style={styles.drawerItem} onPress={onAiStyle}>
          <Feather name="sliders" size={18} color={colors.foreground} />
          <Text style={[styles.drawerItemText, { color: colors.foreground }]}>AI ব্যক্তিত্ব</Text>
        </Pressable>
        <Pressable style={styles.drawerItem} onPress={onCreative}>
          <Feather name="edit-3" size={18} color={colors.foreground} />
          <Text style={[styles.drawerItemText, { color: colors.foreground }]}>সৃজনশীল লেখা</Text>
        </Pressable>
        <Pressable style={styles.drawerItem} onPress={onDeveloperMode} accessibilityRole="button" accessibilityLabel="Developer Mode খুলুন">
          <Feather name="code" size={18} color={colors.foreground} />
          <Text style={[styles.drawerItemText, { color: colors.foreground }]}>Developer Mode</Text>
          <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
        </Pressable>
        <View style={{ flex: 1 }} />
        <View style={[styles.drawerDivider, { backgroundColor: colors.border }]} />
        <Pressable style={styles.drawerItem} onPress={onHelp}>
          <Feather name="help-circle" size={18} color={colors.foreground} />
          <Text style={[styles.drawerItemText, { color: colors.foreground }]}>সাহায্য ও অ্যাপের তথ্য</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  drawerScrim: { ...StyleSheet.absoluteFill, zIndex: 100, flexDirection: 'row' },
  drawerOutside: { flex: 1 },
  drawerPanel: { position: 'absolute', left: 0, top: 0, bottom: 0, width: '82%', maxWidth: 340, borderRightWidth: 1, paddingHorizontal: 16, zIndex: 101, elevation: 18 },
  drawerBrand: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 20 },
  brandTitle: { fontSize: 16, fontWeight: '700', letterSpacing: 0.5, flexShrink: 1 },
  brandSub: { fontSize: 11, marginTop: 2 },
  iconButton: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  drawerPrimary: { minHeight: 48, borderRadius: 14, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  drawerItem: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 10, borderRadius: 10 },
  drawerItemText: { flex: 1, fontSize: 14, fontWeight: '500' },
  drawerDivider: { height: 1, marginVertical: 12 },
});
