import React, { useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { colors, radius, space, type } from './theme/tokens';
import { CORE_VOICES, CLOUD_VOICES } from './utils/voices';
import { useVoiceEngine } from './hooks/useVoiceEngine';
import { VoiceCard } from './VoiceCard';
import { VoiceOrb } from './VoiceOrb';

/**
 * Badboy Voice — completely new interaction surface.
 * No leftover cloud-description blocks.
 * Orb + live wave + gender-tinted cards.
 * Standard Azure Neural voices.
 */

export default function BadboyVoiceScreen() {
  const engine = useVoiceEngine('bn-nabanita');
  const [query, setQuery] = useState('');
  const [muteSample, setMuteSample] = useState(false);
  const [filter, setFilter] = useState<'all' | 'female' | 'male'>('all');

  const selected = useMemo(
    () =>
      [...CORE_VOICES, ...CLOUD_VOICES].find((v) => v.id === engine.selectedId),
    [engine.selectedId]
  );

  const coreFiltered = CORE_VOICES.filter(
    (v) => filter === 'all' || v.gender === filter
  );

  const cloudFiltered = CLOUD_VOICES.filter((v) => {
    const matchGender = filter === 'all' || v.gender === filter;
    const matchQuery =
      !query ||
      v.name.toLowerCase().includes(query.toLowerCase()) ||
      v.locale.toLowerCase().includes(query.toLowerCase());
    return matchGender && matchQuery;
  });

  const handleAction = (id: string, ready: boolean) => {
    if (muteSample) return;
    if (!ready) {
      void engine.download(id);
    } else {
      void engine.preview(id);
    }
  };

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View>
          <Text style={styles.kicker}>BADBOY</Text>
          <Text style={styles.hero}>Voice</Text>
        </View>

        {selected && (
          <View style={styles.nowPlaying}>
            <VoiceOrb
              active={engine.activePreviewId === selected.id}
              gender={selected.gender}
              size={40}
            />
            <View>
              <Text style={styles.nowLabel}>এখন চলছে</Text>
              <Text style={styles.nowName}>{selected.name}</Text>
            </View>
          </View>
        )}
      </View>

      <View style={styles.chips}>
        {(['all', 'female', 'male'] as const).map((f) => {
          const active = filter === f;
          const label =
            f === 'all' ? 'সব' : f === 'female' ? 'মহিলা' : 'পুরুষ';
          return (
            <Pressable
              key={f}
              onPress={() => setFilter(f)}
              style={[styles.chip, active && styles.chipOn]}
            >
              <Text style={[styles.chipText, active && styles.chipTextOn]}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
      >
        <Text style={styles.section}>মূল কণ্ঠ</Text>
        {coreFiltered.map((v) => (
          <VoiceCard
            key={v.id}
            voice={v}
            selected={engine.selectedId === v.id}
            previewing={engine.activePreviewId === v.id}
            downloading={
              engine.status === 'downloading' &&
              engine.activePreviewId === v.id
            }
            onSelect={() => engine.select(v.id)}
            onAction={() => handleAction(v.id, true)}
          />
        ))}

        <Text style={[styles.section, { marginTop: space.xl }]}>
          আরও ভয়েস
        </Text>

        <View style={styles.searchWrap}>
          <TextInput
            style={styles.search}
            placeholder="নাম বা locale খুঁজুন…"
            placeholderTextColor={colors.textMute}
            value={query}
            onChangeText={setQuery}
          />
        </View>

        {cloudFiltered.length === 0 ? (
          <Text style={styles.empty}>কিছু পাওয়া যায়নি</Text>
        ) : (
          cloudFiltered.map((v) => (
            <VoiceCard
              key={v.id}
              voice={{ ...v, ready: engine.isReady(v.id) }}
              selected={engine.selectedId === v.id}
              previewing={engine.activePreviewId === v.id}
              downloading={
                engine.status === 'downloading' &&
                engine.activePreviewId === v.id
              }
              onSelect={() => engine.select(v.id)}
              onAction={() =>
                handleAction(v.id, engine.isReady(v.id))
              }
            />
          ))
        )}

        <Pressable
          style={styles.muteRow}
          onPress={() => setMuteSample((m) => !m)}
        >
          <View style={[styles.box, muteSample && styles.boxOn]}>
            {muteSample && <Text style={styles.check}>✓</Text>}
          </View>
          <Text style={styles.muteText}>নমুনা শব্দ বন্ধ রাখো</Text>
        </Pressable>

        <View style={{ height: 48 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.void,
  },
  header: {
    paddingHorizontal: space.lg,
    paddingTop: space.xl,
    paddingBottom: space.md,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  kicker: {
    ...type.micro,
    color: colors.accent,
    letterSpacing: 2,
  },
  hero: {
    ...type.hero,
    color: colors.text,
    marginTop: 2,
  },
  nowPlaying: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.glass,
    borderRadius: radius.lg,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  nowLabel: {
    ...type.micro,
    color: colors.textMute,
  },
  nowName: {
    ...type.body,
    color: colors.text,
  },
  chips: {
    flexDirection: 'row',
    paddingHorizontal: space.lg,
    gap: 8,
    marginBottom: space.md,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.elevated,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipOn: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.borderActive,
  },
  chipText: {
    ...type.caption,
    color: colors.textDim,
  },
  chipTextOn: {
    color: colors.accent,
    fontWeight: '600',
  },
  scroll: {
    paddingHorizontal: space.lg,
    paddingBottom: space.xxl,
  },
  section: {
    ...type.title,
    color: colors.textDim,
    marginBottom: space.sm,
    marginTop: space.sm,
  },
  searchWrap: {
    marginBottom: space.md,
  },
  search: {
    backgroundColor: colors.elevated,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space.md,
    paddingVertical: 12,
    color: colors.text,
    fontSize: 14,
  },
  empty: {
    ...type.caption,
    color: colors.textMute,
    textAlign: 'center',
    marginVertical: space.lg,
  },
  muteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: space.xl,
  },
  box: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: colors.textMute,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  check: {
    color: colors.void,
    fontSize: 12,
    fontWeight: '700',
  },
  muteText: {
    ...type.body,
    color: colors.textDim,
  },
});
