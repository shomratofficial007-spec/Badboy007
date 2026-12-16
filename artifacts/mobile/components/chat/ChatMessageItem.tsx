import { Feather } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { MarkdownText } from '@/components/MarkdownText';
import { extractYouTubeIntent } from '@/lib/assistant/youtube';
import type { ChatMessage } from '@/lib/assistant/types';

export type ChatMessageItemColors = {
  primary: string;
  primaryForeground: string;
  card: string;
  border: string;
  foreground: string;
  mutedForeground: string;
  secondary: string;
  destructive: string;
};

export type ChatMessageItemProps = {
  item: ChatMessage;
  colors: ChatMessageItemColors;
  busy: boolean;
  voiceOutputEnabled: boolean;
  speakingMessageId: string | null;
  onOpenYouTube: (webUrl: string, appUrl: string) => void;
  /** Plays the YouTube query inside the app when provided; falls back to onOpenYouTube. */
  onPlayYouTubeInApp?: (query: string) => void;
  onPlayMessage: (message: ChatMessage) => void;
  onShareMessage: (message: ChatMessage) => void;
  onExpertReview: (content: string) => void;
  onRegenerate: (message: ChatMessage) => void;
};

/**
 * Presentational chat bubble + assistant actions.
 * Extracted from the main Chat screen so message rendering can be unit-tested
 * without mounting the full voice/wake-word/session stack.
 */
export function ChatMessageItem({
  item,
  colors,
  busy,
  voiceOutputEnabled,
  speakingMessageId,
  onOpenYouTube,
  onPlayYouTubeInApp,
  onPlayMessage,
  onShareMessage,
  onExpertReview,
  onRegenerate,
}: ChatMessageItemProps) {
  const isUser = item.role === 'user';
  const messageContent = typeof item.content === 'string' ? item.content : '';
  const ytIntent = !isUser ? extractYouTubeIntent(messageContent) : null;

  return (
    <View style={[styles.messageRow, isUser && styles.userRow]}>
      <View
        style={[
          styles.messageBubble,
          {
            backgroundColor: isUser ? colors.primary : colors.card,
            borderColor: isUser ? colors.primary : colors.border,
          },
          isUser && styles.userBubble,
        ]}
      >
        <MarkdownText
          selectable
          style={{
            color: isUser ? colors.primaryForeground : colors.foreground,
            fontSize: 15,
            lineHeight: 22,
          }}
        >
          {messageContent || (busy && item.role === 'assistant' ? 'Badboy ভাবছে…' : '')}
        </MarkdownText>

        {item.attachments?.length ? (
          <View style={styles.attachmentRow}>
            {item.attachments.map((attachment) => (
              <View
                key={attachment.id}
                style={[
                  styles.attachmentChip,
                  { backgroundColor: isUser ? 'rgba(255,255,255,0.16)' : colors.secondary },
                ]}
              >
                <Feather
                  name="paperclip"
                  size={12}
                  color={isUser ? colors.primaryForeground : colors.mutedForeground}
                />
                <Text
                  numberOfLines={1}
                  style={{
                    maxWidth: 150,
                    color: isUser ? colors.primaryForeground : colors.foreground,
                    fontSize: 11,
                  }}
                >
                  {attachment.name}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {ytIntent ? (
          <Pressable
            onPress={() => {
              if (onPlayYouTubeInApp) {
                onPlayYouTubeInApp(ytIntent.query);
              } else {
                onOpenYouTube(ytIntent.url, ytIntent.appUrl);
              }
            }}
            style={({ pressed }) => [
              styles.ytButton,
              { backgroundColor: colors.destructive, opacity: pressed ? 0.8 : 1 },
            ]}
            accessibilityRole="button"
            accessibilityLabel={`YouTube-এ ${ytIntent.query} খুলুন`}
          >
            <Feather name="youtube" size={16} color="#ffffff" />
            <Text style={styles.ytButtonText}>YouTube-এ "{ytIntent.query}" প্লে করুন</Text>
          </Pressable>
        ) : null}

        {!isUser && messageContent.trim() ? (
          <View style={styles.messageActions}>
            {voiceOutputEnabled ? (
              <Pressable
                onPress={() => onPlayMessage(item)}
                accessibilityRole="button"
                accessibilityLabel={
                  speakingMessageId === item.id ? 'পড়া বন্ধ করুন' : 'উত্তর পড়ে শুনুন'
                }
                style={[styles.messageAction, { borderColor: colors.border }]}
              >
                <Feather
                  name={speakingMessageId === item.id ? 'volume-x' : 'volume-2'}
                  size={13}
                  color={colors.mutedForeground}
                />
                <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
                  {speakingMessageId === item.id ? 'বন্ধ' : 'শুনুন'}
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => onShareMessage(item)}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="উত্তর শেয়ার করুন"
              style={[styles.messageAction, { borderColor: colors.border, opacity: busy ? 0.5 : 1 }]}
            >
              <Feather name="share-2" size={13} color={colors.mutedForeground} />
              <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>শেয়ার</Text>
            </Pressable>

            <Pressable
              onPress={() => onExpertReview(messageContent)}
              accessibilityRole="button"
              accessibilityLabel="Expert Review-এ পাঠান"
              style={[styles.messageAction, { borderColor: colors.border }]}
            >
              <Feather name="clipboard" size={13} color={colors.mutedForeground} />
              <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>Expert Review</Text>
            </Pressable>

            <Pressable
              onPress={() => onRegenerate(item)}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="উত্তর আবার তৈরি করুন"
              style={[
                styles.messageAction,
                { borderColor: colors.border, opacity: busy ? 0.5 : 1 },
              ]}
            >
              <Feather name="refresh-cw" size={13} color={colors.mutedForeground} />
              <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>আবার উত্তর</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  messageRow: { width: '100%', alignItems: 'flex-start', marginVertical: 4 },
  userRow: { alignItems: 'flex-end' },
  messageBubble: {
    maxWidth: '85%',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
  },
  userBubble: { borderBottomRightRadius: 4 },
  attachmentRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  attachmentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  ytButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  ytButtonText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  messageActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 7,
    marginLeft: 3,
  },
  messageAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
});
