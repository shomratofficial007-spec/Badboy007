import { StyleSheet, Switch, Text, View } from 'react-native';

import type { SettingsColors } from './settingsTheme';

interface SettingSwitchProps {
  colors: SettingsColors;
  title: string;
  subtitle: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
}

/** Labelled row with a native switch used across the Settings sections. */
export function SettingSwitch({ colors, title, subtitle, value, onValueChange }: SettingSwitchProps) {
  return (
    <View style={styles.switchRow}>
      <View style={styles.switchCopy}>
        <Text style={[styles.label, { color: colors.foreground }]}>{title}</Text>
        <Text style={[styles.body, { color: colors.mutedForeground }]}>{subtitle}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: colors.border, true: colors.primary }}
        // The thumb must contrast with the primary track; colors.card made it
        // blend into the row background so ON switches looked half-clipped.
        thumbColor={colors.primaryForeground ?? colors.foreground}
        accessibilityLabel={title}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 5 },
  switchCopy: { flex: 1, gap: 4 },
  label: { fontSize: 13, fontWeight: '700' },
  body: { fontSize: 12, lineHeight: 18 },
});
