import { Feather } from '@expo/vector-icons';
import { Pressable, Text, View } from 'react-native';

import { SettingSwitch } from '@/components/settings/SettingSwitch';
import type { AssistantSettings } from '@/lib/assistant/types';

type Props = {
  colors: any;
  styles: any;
  sectionCard: any;
  settings: AssistantSettings;
  screenAwarenessEnabled: boolean;
  overlayPermissionGranted: boolean;
  recordSettingsSection: (key: string) => (event: any) => void;
  onStartBubble: () => void;
  onStopBubble: () => void;
  onConfigureScreenAwareness: () => void;
  onGrantOverlayPermission: () => void;
  onScreenContextAutoSendChange: (value: boolean) => void;
};

export function SettingsJarvisSection({
  colors,
  styles,
  sectionCard,
  settings,
  screenAwarenessEnabled,
  overlayPermissionGranted,
  recordSettingsSection,
  onStartBubble,
  onStopBubble,
  onConfigureScreenAwareness,
  onGrantOverlayPermission,
  onScreenContextAutoSendChange,
}: Props) {
  return (
    <View onLayout={recordSettingsSection('jarvis')} style={[styles.section, sectionCard]}>
      <View style={styles.sectionTitleRow}>
        <Feather name="aperture" size={17} color={colors.primary} />
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Jarvis Assistant & Quick Access</Text>
      </View>
      <Text style={[styles.body, { color: colors.mutedForeground }]}>
        অন্য অ্যাপের উপর Badboy bubble দেখাবে। Bubble ট্যাপ করলে Chat খুলবে; long-press করলে অনুমোদিত Screen Awareness service থেকে দৃশ্যমান লেখা সংগ্রহ করবে। Default-এ লেখা Chat draft-এ আসে — নিচের Auto-send toggle ON করলেই শুধু সরাসরি AI-তে পাঠাবে।
      </Text>
      <Text style={[styles.label, { color: colors.foreground, marginTop: 10 }]}>Display over other apps · {overlayPermissionGranted ? 'Granted' : 'Not granted'}</Text>
      {!overlayPermissionGranted ? (
        <Pressable accessibilityRole="button" onPress={onGrantOverlayPermission} style={[styles.secondaryButton, { backgroundColor: colors.secondary, marginTop: 8 }]}>
          <Feather name="smartphone" size={14} color={colors.secondaryForeground} /><Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Grant Overlay Permission</Text>
        </Pressable>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
        <Pressable accessibilityRole="button" onPress={onStartBubble} style={[styles.secondaryButton, { backgroundColor: colors.secondary, flexGrow: 1 }]}>
          <Feather name="circle" size={14} color={colors.secondaryForeground} /><Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Start Bubble</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onStopBubble} style={[styles.secondaryButton, { backgroundColor: colors.secondary, flexGrow: 1 }]}>
          <Feather name="x-circle" size={14} color={colors.secondaryForeground} /><Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Stop Bubble</Text>
        </Pressable>
      </View>
      <View style={[styles.rule, { backgroundColor: colors.border }]} />
      <Text style={[styles.label, { color: colors.foreground }]}>Screen Awareness · {screenAwarenessEnabled ? 'Enabled' : 'Not enabled'}</Text>
      <Text style={[styles.smallNote, { color: colors.mutedForeground }]}>এই permission শুধু দৃশ্যমান UI text পড়তে ব্যবহৃত হয়। Password ও editable field বাদ দেওয়া হয়; email/phone pattern mask হয়। কোনো click, typing বা background recording নেই। Android Accessibility settings-এ গিয়ে “Badboy Screen Reader” নিজে enable করতে হবে।</Text>
      <Pressable accessibilityRole="button" onPress={onConfigureScreenAwareness} style={[styles.secondaryButton, { backgroundColor: colors.secondary, marginTop: 8 }]}>
        <Feather name="eye" size={14} color={colors.secondaryForeground} /><Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Configure Screen Awareness</Text>
      </Pressable>
      <View style={[styles.rule, { backgroundColor: colors.border }]} />
      <SettingSwitch
        colors={colors}
        title="Screen Context Auto-send"
        subtitle="ON হলে long-press-এ পড়া স্ক্রিনের লেখা draft ছাড়াই সরাসরি AI-তে পাঠাবে (খালি composer-এ)। OFF (default) হলে আগের মতো draft-এ আসবে, তুমি দেখে Send করবে।"
        value={settings.screenContextAutoSend}
        onValueChange={onScreenContextAutoSendChange}
      />
      <Text style={[styles.smallNote, { color: colors.mutedForeground }]}>Floating bubble: {settings.floatingAssistantEnabled ? 'On' : 'Off'}. পরিচিত sensitive pattern best-effort redacted হয়, সবকিছু ধরা নিশ্চিত নয়—draft মোডে Send করার আগে নিজে যাচাই করবে; Auto-send ON হলে লেখা যাচাই ছাড়াই যাবে।</Text>
    </View>
  );
}
