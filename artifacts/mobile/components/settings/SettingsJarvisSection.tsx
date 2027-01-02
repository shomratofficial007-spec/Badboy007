import { Feather } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { SettingSwitch } from '@/components/settings/SettingSwitch';
import type { AssistantSettings } from '@/lib/assistant/types';
import {
  formatMonitoringRemaining,
  SCREEN_MONITORING_DURATION_OPTIONS_MIN,
  SCREEN_MONITORING_INTERVAL_OPTIONS_SEC,
  type ScreenMonitoringStatus,
} from '@/lib/assistant/screenMonitoringCore';

export interface JarvisBriefingSettings {
  enabled: boolean;
  hour: number;
  minute: number;
  timezone: string;
}

export interface JarvisRoutineSettings {
  briefing: JarvisBriefingSettings | null;
  deadlineHours: number | null;
}

type Props = {
  colors: any;
  styles: any;
  sectionCard: any;
  settings: AssistantSettings;
  screenAwarenessEnabled: boolean;
  overlayPermissionGranted: boolean;
  monitoringStatus: ScreenMonitoringStatus;
  monitoringDurationMin: number;
  monitoringIntervalSec: number;
  recordSettingsSection: (key: string) => (event: any) => void;
  onStartBubble: () => void;
  onStopBubble: () => void;
  /** Optional Phase 1 entry point to the Jarvis Mode panel (additive). */
  onOpenJarvisMode?: () => void;
  jarvisRoutines?: JarvisRoutineSettings | null;
  routinesBusy?: boolean;
  routinesError?: string | null;
  onSaveBriefingRoutine?: (input: JarvisBriefingSettings) => void;
  onSaveDeadlineThreshold?: (hours: number) => void;
  onConfigureScreenAwareness: () => void;
  onGrantOverlayPermission: () => void;
  onScreenContextAutoSendChange: (value: boolean) => void;
  onSelectMonitoringDuration: (durationMin: number) => void;
  onSelectMonitoringInterval: (intervalSec: number) => void;
  onStartMonitoring: () => void;
  onStopMonitoring: () => void;
  onSendMonitoringCaptures: () => void;
  onClearMonitoringCaptures: () => void;
};

function formatIntervalLabel(intervalSec: number): string {
  return intervalSec < 60 ? `${intervalSec}s` : `${intervalSec / 60}m`;
}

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
  onOpenJarvisMode,
  jarvisRoutines,
  routinesBusy = false,
  routinesError,
  onSaveBriefingRoutine,
  onSaveDeadlineThreshold,
  onConfigureScreenAwareness,
  onGrantOverlayPermission,
  onScreenContextAutoSendChange,
  monitoringStatus,
  monitoringDurationMin,
  monitoringIntervalSec,
  onSelectMonitoringDuration,
  onSelectMonitoringInterval,
  onStartMonitoring,
  onStopMonitoring,
  onSendMonitoringCaptures,
  onClearMonitoringCaptures,
}: Props) {
  const monitoringActive = monitoringStatus.active;
  const captureCount = monitoringStatus.captureCount;
  const [briefingDraft, setBriefingDraft] = useState<JarvisBriefingSettings>(
    jarvisRoutines?.briefing ?? { enabled: true, hour: 8, minute: 0, timezone: 'Asia/Kolkata' },
  );
  useEffect(() => {
    if (jarvisRoutines?.briefing) setBriefingDraft(jarvisRoutines.briefing);
  }, [jarvisRoutines?.briefing]);

  const adjustBriefing = (field: 'hour' | 'minute', delta: number) => {
    setBriefingDraft((current) => {
      const next = field === 'hour'
        ? (current.hour + delta + 24) % 24
        : (current.minute + delta + 60) % 60;
      return { ...current, [field]: next };
    });
  };
  return (
    <View onLayout={recordSettingsSection('jarvis')} style={[styles.section, sectionCard]}>
      <View style={styles.sectionTitleRow}>
        <Feather name="aperture" size={17} color={colors.primary} />
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Jarvis Assistant & Quick Access</Text>
      </View>
      <Text style={[styles.body, { color: colors.mutedForeground }]}>
        অন্য অ্যাপের উপর Badboy bubble দেখাবে। Bubble ট্যাপ করলে Chat খুলবে; long-press করলে অনুমোদিত Screen Awareness service থেকে দৃশ্যমান লেখা সংগ্রহ করবে। Default-এ লেখা Chat draft-এ আসে — নিচের Auto-send toggle ON করলেই শুধু সরাসরি AI-তে পাঠাবে। Screen Monitoring চালু করলে তুমি-set করা সময় পর্যন্ত মাঝে মাঝে স্ক্রিনের লেখা phone-এই জমা হবে — নিজে পাঠালে তবেই AI-তে যাবে।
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
      {onOpenJarvisMode ? (
        <>
          <Pressable accessibilityRole="button" accessibilityLabel="Open Jarvis Mode" onPress={onOpenJarvisMode} style={[styles.secondaryButton, { backgroundColor: colors.secondary, marginTop: 8 }]}>
            <Feather name="zap" size={14} color={colors.secondaryForeground} /><Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Open Jarvis Mode</Text>
          </Pressable>
          <Text style={[styles.smallNote, { color: colors.mutedForeground }]}>
            Jarvis Mode: on/off ও quiet toggle, ambient/listening/working/result/error phase, orchestrated answer router, briefing ও commitments।
          </Text>
        </>
      ) : null}
      {jarvisRoutines ? (
        <>
          <View style={[styles.rule, { backgroundColor: colors.border }]} />
          <Text style={[styles.label, { color: colors.foreground }]}>Jarvis Proactive Routines</Text>
          <Text style={[styles.smallNote, { color: colors.mutedForeground }]}>
            Local window &amp; deadline threshold live in jarvis_routines.config_json. Off/quiet mode stays silent.
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
            <Text style={[styles.label, { color: colors.foreground }]}>Morning briefing</Text>
            <Switch
              accessibilityLabel="Morning briefing"
              value={briefingDraft.enabled}
              disabled={routinesBusy}
              onValueChange={(enabled) => setBriefingDraft((current) => ({ ...current, enabled }))}
            />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Briefing hour -" disabled={routinesBusy} onPress={() => adjustBriefing('hour', -1)}>
              <Text style={{ color: colors.foreground, fontSize: 18 }}>−</Text>
            </Pressable>
            <Text accessibilityLabel="Briefing time" style={[styles.body, { color: colors.foreground }]}>
              {`${String(briefingDraft.hour).padStart(2, '0')}:${String(briefingDraft.minute).padStart(2, '0')}`}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Briefing hour +" disabled={routinesBusy} onPress={() => adjustBriefing('hour', 1)}>
              <Text style={{ color: colors.foreground, fontSize: 18 }}>+</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Briefing minute +15" disabled={routinesBusy} onPress={() => adjustBriefing('minute', 15)}>
              <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>+15m</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Save briefing routine"
              disabled={routinesBusy || !onSaveBriefingRoutine}
              onPress={() => onSaveBriefingRoutine?.(briefingDraft)}
              style={[styles.secondaryButton, { backgroundColor: colors.secondary }]}
            >
              <Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Save briefing</Text>
            </Pressable>
          </View>
          <Text style={[styles.smallNote, { color: colors.mutedForeground }]}>
            {`Timezone: ${briefingDraft.timezone}`}
          </Text>
          <Text style={[styles.label, { color: colors.foreground, marginTop: 10 }]}>
            {`Deadline threshold · ${jarvisRoutines.deadlineHours ?? 24}h`}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
            {[12, 24, 48, 72].map((hours) => (
              <Pressable
                key={hours}
                accessibilityRole="button"
                accessibilityLabel={`Deadline threshold ${hours} hours`}
                disabled={routinesBusy || !onSaveDeadlineThreshold}
                onPress={() => onSaveDeadlineThreshold?.(hours)}
                style={[styles.secondaryButton, { backgroundColor: jarvisRoutines.deadlineHours === hours ? colors.primary : colors.secondary }]}
              >
                <Text style={{ color: jarvisRoutines.deadlineHours === hours ? colors.primaryForeground : colors.secondaryForeground, fontWeight: '700' }}>
                  {`${hours}h`}
                </Text>
              </Pressable>
            ))}
          </View>
          {routinesError ? <Text style={{ color: colors.destructive ?? colors.foreground, fontSize: 12, marginTop: 6 }}>{routinesError}</Text> : null}
        </>
      ) : null}
      <View style={[styles.rule, { backgroundColor: colors.border }]} />
      <Text style={[styles.label, { color: colors.foreground }]}>Screen Awareness · {screenAwarenessEnabled ? 'Enabled' : 'Not enabled'}</Text>
      <Text style={[styles.smallNote, { color: colors.mutedForeground }]}>এই permission শুধু দৃশ্যমান UI text পড়তে ব্যবহৃত হয়। Password ও editable field বাদ দেওয়া হয়; email/phone pattern mask হয়। কোনো click, typing, screenshot বা video recording নেই। Monitoring শুধু তুমি Start করলে, set করা সময় শেষ হলেই auto বন্ধ। Android Accessibility settings-এ গিয়ে “Badboy Screen Reader” নিজে enable করতে হবে।</Text>
      <Pressable accessibilityRole="button" onPress={onConfigureScreenAwareness} style={[styles.secondaryButton, { backgroundColor: colors.secondary, marginTop: 8 }]}>
        <Feather name="eye" size={14} color={colors.secondaryForeground} /><Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Configure Screen Awareness</Text>
      </Pressable>

      <View style={[styles.rule, { backgroundColor: colors.border }]} />
      <Text style={[styles.label, { color: colors.foreground }]}>
        Screen Monitoring · {monitoringActive
          ? `চলছে — বাকি ${formatMonitoringRemaining(monitoringStatus.remainingMs)} · ${captureCount}টি capture`
          : captureCount > 0
            ? `বন্ধ · ${captureCount}টি capture জমা আছে`
            : 'বন্ধ'}
      </Text>
      <Text style={[styles.smallNote, { color: colors.mutedForeground }]}>
        Duration ও interval বেছে নাও। Monitoring চলাকালীন অন্য অ্যাপের দৃশ্যমান লেখা তোমার phone-এই জমা হয় (সর্বোচ্চ 100টি); Chat-এ পাঠানো বা Clear না করা পর্যন্ত থাকে। সময় শেষ হলে নিজে বন্ধ হয়ে যায়।
      </Text>
      <Text style={[styles.label, { color: colors.foreground, marginTop: 8 }]}>Duration</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
        {SCREEN_MONITORING_DURATION_OPTIONS_MIN.map((option) => {
          const selected = option === monitoringDurationMin;
          return (
            <Pressable
              key={option}
              accessibilityRole="button"
              accessibilityLabel={`Monitoring duration ${option} minutes`}
              onPress={() => onSelectMonitoringDuration(option)}
              style={[styles.secondaryButton, { backgroundColor: selected ? colors.primary : colors.secondary }]}
            >
              <Text style={{ color: selected ? colors.primaryForeground : colors.secondaryForeground, fontWeight: '700' }}>{option} min</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[styles.label, { color: colors.foreground, marginTop: 10 }]}>Capture interval</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
        {SCREEN_MONITORING_INTERVAL_OPTIONS_SEC.map((option) => {
          const selected = option === monitoringIntervalSec;
          return (
            <Pressable
              key={option}
              accessibilityRole="button"
              accessibilityLabel={`Monitoring interval ${option} seconds`}
              onPress={() => onSelectMonitoringInterval(option)}
              style={[styles.secondaryButton, { backgroundColor: selected ? colors.primary : colors.secondary }]}
            >
              <Text style={{ color: selected ? colors.primaryForeground : colors.secondaryForeground, fontWeight: '700' }}>{formatIntervalLabel(option)}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
        {monitoringActive ? (
          <Pressable accessibilityRole="button" onPress={onStopMonitoring} style={[styles.secondaryButton, { backgroundColor: colors.secondary, flexGrow: 1 }]}>
            <Feather name="square" size={14} color={colors.secondaryForeground} /><Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Stop Monitoring</Text>
          </Pressable>
        ) : (
          <Pressable accessibilityRole="button" onPress={onStartMonitoring} style={[styles.secondaryButton, { backgroundColor: colors.secondary, flexGrow: 1 }]}>
            <Feather name="play" size={14} color={colors.secondaryForeground} /><Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Start Monitoring</Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={onSendMonitoringCaptures}
          disabled={captureCount === 0}
          style={[styles.secondaryButton, { backgroundColor: colors.secondary, flexGrow: 1, opacity: captureCount === 0 ? 0.45 : 1 }]}
        >
          <Feather name="send" size={14} color={colors.secondaryForeground} /><Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Chat-এ পাঠান</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={onClearMonitoringCaptures}
          disabled={captureCount === 0}
          style={[styles.secondaryButton, { backgroundColor: colors.secondary, flexGrow: 1, opacity: captureCount === 0 ? 0.45 : 1 }]}
        >
          <Feather name="trash-2" size={14} color={colors.secondaryForeground} /><Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Captures Clear</Text>
        </Pressable>
      </View>
      <View style={[styles.rule, { backgroundColor: colors.border }]} />
      <SettingSwitch
        colors={colors}
        title="Screen Context Auto-send"
        subtitle="ON হলে long-press-এ পড়া স্ক্রিনের লেখা draft ছাড়াই সরাসরি AI-তে পাঠাবে (খালি composer-এ)। OFF (default) হলে আগের মতো draft-এ আসবে, তুমি দেখে Send করবে।"
        value={settings.screenContextAutoSend}
        onValueChange={onScreenContextAutoSendChange}
      />
      <Text style={[styles.smallNote, { color: colors.mutedForeground }]}>Floating bubble: {settings.floatingAssistantEnabled ? 'On' : 'Off'}. পরিচিত sensitive pattern best-effort redacted হয়, সবকিছু ধরা নিশ্চিত নয়—draft মোডে Send করার আগে নিজে যাচাই করবে; Auto-send ON হলে লেখা যাচাই ছাড়াই যাবে।</Text>
    </View>
  );
}
