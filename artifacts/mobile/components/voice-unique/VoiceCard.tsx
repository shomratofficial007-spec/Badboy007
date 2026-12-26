import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { colors, radius, space, type } from './theme/tokens';
import { Voice } from './utils/voices';
import { WaveBars } from './WaveBars';
import { VoiceOrb } from './VoiceOrb';

type Props = {
  voice: Voice;
  selected: boolean;
  previewing: boolean;
  downloading: boolean;
  onSelect: () => void;
  onAction: () => void;
};

export function VoiceCard({
  voice,
  selected,
  previewing,
  downloading,
  onSelect,
  onAction,
}: Props) {
  const accent =
    voice.gender === 'female'
      ? colors.female
      : voice.gender === 'male'
        ? colors.male
        : colors.accent;

  const soft =
    voice.gender === 'female'
      ? colors.femaleSoft
      : voice.gender === 'male'
        ? colors.maleSoft
        : colors.accentSoft;

  return (
    <Pressable
      onPress={onSelect}
      style={({ pressed }) => [
        styles.card,
        selected && {
          borderColor: accent,
          backgroundColor: soft,
        },
        pressed && { opacity: 0.88 },
      ]}
    >
      <VoiceOrb
        active={previewing}
        gender={voice.gender}
        size={44}
      />

      <View style={styles.meta}>
        <Text style={styles.name}>{voice.name}</Text>
        <Text style={styles.tag}>{voice.tag}</Text>
        <Text style={styles.locale}>{voice.locale}</Text>
      </View>

      <View style={styles.right}>
        <WaveBars
          values={voice.wave}
          active={previewing}
          color={accent}
          height={22}
        />

        <Pressable
          onPress={onAction}
          hitSlop={12}
          style={[styles.action, { backgroundColor: soft, borderColor: accent }]}
        >
          {downloading ? (
            <ActivityIndicator size="small" color={accent} />
          ) : (
            <Text style={[styles.actionText, { color: accent }]}>
              {voice.ready ? '▶' : '↓'}
            </Text>
          )}
        </Pressable>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.elevated,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: space.md,
    paddingHorizontal: space.md,
    marginBottom: space.sm,
    gap: space.md,
  },
  meta: {
    flex: 1,
    gap: 2,
  },
  name: {
    ...type.title,
    color: colors.text,
  },
  tag: {
    ...type.caption,
    color: colors.textDim,
  },
  locale: {
    ...type.micro,
    color: colors.textMute,
    marginTop: 2,
  },
  right: {
    alignItems: 'flex-end',
    gap: 8,
  },
  action: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: {
    fontSize: 13,
    fontWeight: '700',
  },
});
