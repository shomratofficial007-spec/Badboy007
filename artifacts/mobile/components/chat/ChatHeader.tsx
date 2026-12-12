import { Feather } from '@expo/vector-icons';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';

import { BadboyLogo } from '@/components/BadboyLogo';

import type { ChatColors } from './chatTheme';

interface ChatHeaderProps {
  colors: ChatColors;
  compactLayout: boolean;
  pulse: Animated.Value;
  developerMode: boolean;
  onlineAI: boolean;
  localOmniRouteEnabled: boolean;
  aiProvider?: string;
  localOmniRouteModel?: string;
  aiModel?: string;
  languageLabel: string;
  statusText: string;
  statusColor: string;
  onOpenDrawer: () => void;
  onOpenSettings: () => void;
  onOpenProviderSettings?: () => void;
  onOpenModelSettings?: () => void;
  onOpenTools: () => void;
  onOpenOptions: () => void;
  onToggleLanguage: () => void;
  onNewChat: () => void;
}

/** Top brand bar plus the provider/model/status strip. */
export function ChatHeader({
  colors,
  compactLayout,
  pulse,
  developerMode,
  onlineAI,
  localOmniRouteEnabled,
  aiProvider,
  localOmniRouteModel,
  aiModel,
  languageLabel,
  statusText,
  statusColor,
  onOpenDrawer,
  onOpenSettings,
  onOpenProviderSettings,
  onOpenModelSettings,
  onOpenTools,
  onOpenOptions,
  onToggleLanguage,
  onNewChat,
}: ChatHeaderProps) {
  const providerLabel = localOmniRouteEnabled
    ? 'Local OmniRoute'
    : aiProvider && aiProvider !== 'server'
      ? aiProvider
      : 'Server AI';
  const modelLabel = localOmniRouteEnabled
    ? localOmniRouteModel || 'Model not set'
    : aiModel || 'Auto Free Model';

  return (
    <>
      <View
        style={[
          styles.header,
          {
            paddingHorizontal: compactLayout ? 8 : 14,
            paddingTop: 8,
            backgroundColor: colors.card,
            borderBottomColor: colors.border,
          },
        ]}
      >
        <Pressable
          onPress={onOpenDrawer}
          accessibilityRole="button"
          accessibilityLabel="সাইড মেনু খুলুন"
          style={[styles.iconButton, { backgroundColor: colors.secondary, marginRight: 8 }]}
        >
          <Feather name="menu" size={20} color={colors.foreground} />
        </Pressable>
        <View style={styles.brand}>
          <Animated.View style={[{ transform: [{ scale: pulse }] }]}>
            <BadboyLogo size={38} />
          </Animated.View>
          <View style={{ flexShrink: 1, minWidth: 0 }}>
            <View style={styles.titleRow}>
              <Text numberOfLines={1} style={[styles.brandTitle, { color: colors.foreground }]}>Badboy AI</Text>
              <View style={[styles.statusBadge, { backgroundColor: statusColor }]}>
                <Text numberOfLines={1} style={styles.statusBadgeText}>{statusText}</Text>
              </View>
            </View>
            <Text numberOfLines={1} style={[styles.brandSub, { color: colors.mutedForeground }]}>
              {developerMode ? 'Developer Mode · Auto Skills Active' : onlineAI ? 'তোমার AI সহকারী' : 'অফলাইন মোড'}
            </Text>
          </View>
        </View>

        <Pressable
          onPress={onOpenSettings}
          accessibilityRole="button"
          accessibilityLabel="Settings"
          style={[styles.iconButton, { backgroundColor: colors.secondary, marginLeft: 6 }]}
        >
          <Feather name="settings" size={19} color={colors.primary} />
        </Pressable>

        <Pressable
          onPress={onOpenTools}
          accessibilityRole="button"
          accessibilityLabel="সব AI Tools খুলুন"
          style={[styles.iconButton, { backgroundColor: colors.secondary, marginLeft: 6 }]}
        >
          <Feather name="grid" size={19} color={colors.primary} />
        </Pressable>
        <Pressable
          onPress={onOpenOptions}
          accessibilityRole="button"
          accessibilityLabel="চ্যাট অপশন খুলুন"
          style={[styles.iconButton, { backgroundColor: colors.secondary, marginLeft: 6 }]}
        >
          <Feather name="more-horizontal" size={19} color={colors.foreground} />
        </Pressable>

        <Pressable
          onPress={onToggleLanguage}
          style={[styles.langToggle, { borderColor: colors.border, backgroundColor: colors.secondary }]}
          accessibilityRole="button"
          accessibilityLabel="ভাষা পরিবর্তন করুন"
        >
          <Text style={[styles.langText, { color: colors.primary }]}>{languageLabel}</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="নতুন চ্যাট শুরু করুন"
          onPress={onNewChat}
          style={[styles.iconButton, { backgroundColor: colors.secondary, marginLeft: 4 }]}
        >
          <Feather name="plus" size={19} color={colors.foreground} />
        </Pressable>
      </View>

      <View style={[styles.providerStrip, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Pressable
          onPress={onOpenProviderSettings ?? onOpenSettings}
          accessibilityRole="button"
          accessibilityLabel={`AI Provider: ${providerLabel}`}
          style={styles.providerCell}
        >
          <Feather name="hexagon" size={18} color={colors.primary} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.providerLabel, { color: colors.mutedForeground }]}>PROVIDER</Text>
            <Text numberOfLines={1} style={[styles.providerValue, { color: colors.foreground }]}>{providerLabel}</Text>
          </View>
          <Feather name="chevron-down" size={13} color={colors.primary} />
        </Pressable>
        <View style={[styles.providerDivider, { backgroundColor: colors.border }]} />
        <Pressable
          onPress={onOpenModelSettings ?? onOpenSettings}
          accessibilityRole="button"
          accessibilityLabel={`Model: ${modelLabel}`}
          style={styles.providerCell}
        >
          <Feather name="cpu" size={18} color={colors.primary} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.providerLabel, { color: colors.mutedForeground }]}>MODEL</Text>
            <Text numberOfLines={1} style={[styles.providerValue, { color: colors.foreground }]}>{modelLabel}</Text>
          </View>
          <Feather name="chevron-down" size={13} color={colors.primary} />
        </Pressable>
        <View style={[styles.providerDivider, { backgroundColor: colors.border }]} />
        <View style={styles.providerStatus}>
          <View style={[styles.onlineDot, { backgroundColor: onlineAI ? '#00e676' : '#f97316' }]} />
          <View>
            <Text style={[styles.providerValue, { color: colors.foreground }]}>{onlineAI ? 'Online' : 'Offline'}</Text>
            <Text style={[styles.providerLabel, { color: colors.mutedForeground }]}>STATUS</Text>
          </View>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 14, paddingBottom: 10, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', borderBottomWidth: 1, columnGap: 6, rowGap: 8 },
  iconButton: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  // minWidth: 0 + shrinkable badge: with a fixed 150px floor the long listening
  // status text overflowed the brand box and slid under the settings gear
  // button on narrow screens (seen on device). The badge now shrinks (its
  // text ellipsizes to one line) instead of overflowing its row.
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, flexShrink: 1, minWidth: 0 },
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 },
  brandTitle: { fontSize: 16, fontWeight: '700', letterSpacing: 0.5, flexShrink: 1 },
  statusBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, maxWidth: 150, flexShrink: 1, minWidth: 0 },
  statusBadgeText: { fontSize: 10, fontWeight: '600', color: '#ffffff' },
  brandSub: { fontSize: 11, marginTop: 2 },
  langToggle: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, marginHorizontal: 2, maxWidth: '100%' },
  langText: { fontSize: 11, fontWeight: '700' },
  providerStrip: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 14, marginHorizontal: 12, marginTop: 8, marginBottom: 4, paddingHorizontal: 10, paddingVertical: 9, shadowColor: '#c026ff', shadowOpacity: 0.16, shadowRadius: 8, elevation: 3 },
  providerCell: { flex: 1.15, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  providerDivider: { width: 1, alignSelf: 'stretch', marginHorizontal: 10 },
  providerStatus: { flex: 0.72, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  onlineDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#00e676' },
  providerLabel: { fontSize: 9, fontWeight: '800', letterSpacing: 0.8 },
  providerValue: { fontSize: 11, fontWeight: '800', marginTop: 2 },
});
