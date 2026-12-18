import { Feather } from '@expo/vector-icons';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { AgenticAttachmentInput } from '@/lib/assistant/api';
import { getComposerPrimaryAction } from '@/lib/assistant/composerActions';
import { CHAT_DRAFT_MAX_LENGTH } from '@/lib/assistant/screenContextCore';

import type { ChatColors, ChatInsets } from './chatTheme';

export type ChatVoiceSessionMode = 'wake' | 'manual' | 'live' | null;

interface ChatComposerProps {
  colors: ChatColors;
  insets: ChatInsets;
  compactLayout: boolean;
  responsiveScale: number;
  fontScale: number;
  draft: string;
  onChangeDraft: (value: string) => void;
  onSend: () => void;
  /** When provided and busy, the primary action switches to Stop generating. */
  onStopGenerating?: () => void;
  onPickAttachment: () => void;
  pendingAttachments: AgenticAttachmentInput[];
  onRemoveAttachment: (attachment: AgenticAttachmentInput) => void;
  attachmentBusy: boolean;
  busy: boolean;
  voiceSessionMode: ChatVoiceSessionMode;
  listening: boolean;
  transcribing: boolean;
  voiceInputEnabled: boolean;
  voiceProcessingConsent: boolean;
  onToggleVoice: () => void;
  /** Starts a new live-voice conversation; must never stop an active one. */
  onStartLiveVoice: () => void;
  /** Always stops the active voice conversation; never starts a new one. */
  onStopLiveVoice: () => void;
}

/** Composer row: attachments, text input, dictation and send/live-voice action. */
export function ChatComposer({
  colors,
  insets,
  compactLayout,
  responsiveScale,
  fontScale,
  draft,
  onChangeDraft,
  onSend,
  onStopGenerating,
  onPickAttachment,
  pendingAttachments,
  onRemoveAttachment,
  attachmentBusy,
  busy,
  voiceSessionMode,
  listening,
  transcribing,
  voiceInputEnabled,
  voiceProcessingConsent,
  onToggleVoice,
  onStartLiveVoice,
  onStopLiveVoice,
}: ChatComposerProps) {
  const voiceButtonLabel =
    voiceSessionMode === 'wake' || voiceSessionMode === 'live'
      ? 'লাইভ ভয়েস কথোপকথন চলছে'
      : transcribing
        ? 'কথা রূপান্তর হচ্ছে'
        : voiceSessionMode === 'manual' || listening
          ? 'ভয়েস গ্রহণ বন্ধ করুন'
          : 'ভয়েস অন করুন';
  const voiceActive =
    listening || transcribing || voiceSessionMode === 'manual' || voiceSessionMode === 'wake' || voiceSessionMode === 'live';
  const voiceDisabled =
    !voiceInputEnabled || !voiceProcessingConsent || voiceSessionMode === 'wake' || voiceSessionMode === 'live';
  const primaryAction = getComposerPrimaryAction(
    draft,
    pendingAttachments?.length ?? 0,
    busy && Boolean(onStopGenerating),
  );
  const liveVoiceActive = voiceSessionMode === 'wake' || voiceSessionMode === 'live';
  const liveVoiceDisabled =
    !voiceInputEnabled ||
    !voiceProcessingConsent ||
    ((transcribing || busy) && !liveVoiceActive) ||
    (listening && voiceSessionMode === 'manual');

  return (
    <View
      style={[
        styles.composer,
        {
          borderColor: colors.border,
          backgroundColor: colors.card,
          marginHorizontal: compactLayout ? 6 : 12,
          gap: compactLayout ? 4 : 6,
          minHeight: 52 * responsiveScale,
          maxHeight: Math.min(220, 130 * Math.max(1, fontScale)),
          marginBottom: Platform.OS === 'web' ? 12 : Math.max(insets.bottom, 8) + 16,
        },
      ]}
    >
      <Pressable
        onPress={onPickAttachment}
        disabled={attachmentBusy || pendingAttachments.length >= 4 || busy}
        accessibilityRole="button"
        accessibilityLabel="ছবি বা ফাইল সংযুক্ত করুন"
        testID="chat-attach"
        style={[styles.roundButton, { backgroundColor: colors.secondary, opacity: attachmentBusy || busy ? 0.5 : 1 }]}
      >
        {attachmentBusy ? <ActivityIndicator size="small" color={colors.primary} /> : <Feather name="paperclip" size={17} color={colors.foreground} />}
      </Pressable>
      {pendingAttachments.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, maxWidth: 110 }}>
          {pendingAttachments.map((attachment) => (
            <Pressable
              key={attachment.reference.id}
              onPress={() => onRemoveAttachment(attachment)}
              accessibilityRole="button"
              accessibilityLabel={attachment.reference.name + ' সরান'}
              style={{ paddingHorizontal: 6, paddingVertical: 4, borderRadius: 7, backgroundColor: colors.secondary }}
            >
              <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 9, maxWidth: 90 }}>
                {attachment.reference.name} ×
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <TextInput
        value={draft}
        onChangeText={onChangeDraft}
        placeholder="Badboy-কে কিছু বলুন…"
        placeholderTextColor={colors.mutedForeground}
        multiline
        maxLength={CHAT_DRAFT_MAX_LENGTH}
        returnKeyType="default"
        style={[styles.input, { color: colors.foreground, maxHeight: Math.min(180, 110 * Math.max(1, fontScale)) }]}
        accessibilityLabel="আপনার প্রশ্ন"
        testID="chat-input"
      />
      <Pressable
        onPress={onToggleVoice}
        accessibilityRole="button"
        accessibilityLabel={voiceButtonLabel}
        disabled={voiceDisabled}
        style={[
          styles.roundButton,
          {
            backgroundColor: voiceActive ? colors.primary : colors.secondary,
            opacity: transcribing || voiceSessionMode === 'wake' || voiceSessionMode === 'live' ? 0.45 : 1,
          },
        ]}
      >
        {voiceActive ? (
          <Feather name="mic-off" size={18} color={colors.primaryForeground} />
        ) : (
          <Feather name="mic" size={18} color={colors.foreground} />
        )}
      </Pressable>
      {primaryAction === 'stop' && onStopGenerating ? (
        <>
          <Pressable
            onPress={onStopGenerating}
            accessibilityRole="button"
            accessibilityLabel="উত্তর তৈরি বন্ধ করুন"
            testID="chat-stop"
            style={[styles.roundButton, { backgroundColor: colors.secondary }]}
          >
            <Feather name="square" size={16} color={colors.foreground} />
          </Pressable>
          {liveVoiceActive ? (
            <Pressable
              onPress={onStopLiveVoice}
              accessibilityRole="button"
              accessibilityLabel="লাইভ ভয়েস কথোপকথন বন্ধ করুন"
              style={[styles.roundButton, { backgroundColor: colors.primary }]}
            >
              <Feather name="phone-off" size={18} color={colors.primaryForeground} />
            </Pressable>
          ) : null}
        </>
      ) : primaryAction === 'send' ? (
        <>
          <Pressable
            onPress={onSend}
            disabled={busy || attachmentBusy}
            accessibilityRole="button"
            accessibilityLabel="পাঠান"
            testID="chat-send"
            style={[styles.roundButton, { backgroundColor: colors.primary, opacity: busy || attachmentBusy ? 0.4 : 1 }]}
          >
            {busy ? (
              <ActivityIndicator size="small" color={colors.primaryForeground} />
            ) : (
              <Feather name="arrow-up" size={20} color={colors.primaryForeground} />
            )}
          </Pressable>
          {liveVoiceActive ? (
            <Pressable
              onPress={onStopLiveVoice}
              accessibilityRole="button"
              accessibilityLabel="লাইভ ভয়েস কথোপকথন বন্ধ করুন"
              style={[styles.roundButton, { backgroundColor: colors.primary }]}
            >
              <Feather name="phone-off" size={18} color={colors.primaryForeground} />
            </Pressable>
          ) : null}
        </>
      ) : (
        <Pressable
          onPress={liveVoiceActive ? onStopLiveVoice : onStartLiveVoice}
          accessibilityRole="button"
          accessibilityLabel={liveVoiceActive ? 'লাইভ ভয়েস কথোপকথন বন্ধ করুন' : 'লাইভ ভয়েস কথোপকথন শুরু করুন'}
          disabled={liveVoiceDisabled}
          style={[
            styles.roundButton,
            {
              backgroundColor: liveVoiceActive ? colors.primary : colors.secondary,
              opacity: liveVoiceDisabled ? 0.45 : 1,
            },
          ]}
        >
          <Feather
            name={liveVoiceActive ? 'phone-off' : 'headphones'}
            size={18}
            color={liveVoiceActive ? colors.primaryForeground : colors.foreground}
          />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  composer: { borderWidth: 1, borderRadius: 20, minHeight: 52, maxHeight: 130, paddingHorizontal: 8, paddingVertical: 6, flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  input: { flex: 1, minHeight: 38, maxHeight: 110, paddingHorizontal: 8, paddingTop: 8, paddingBottom: 8, fontSize: 15 },
  roundButton: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
