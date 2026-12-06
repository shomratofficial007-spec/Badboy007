import { Feather } from '@expo/vector-icons';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { ChatMessage } from '@/lib/assistant/types';

import type { ChatColors, ChatInsets } from './chatTheme';

export type ChatModalMode = 'search' | 'history' | 'options' | 'newChat' | 'tools' | null;

interface ChatModalProps {
  mode: ChatModalMode;
  colors: ChatColors;
  insets: ChatInsets;
  developerMode: boolean;
  messages: ChatMessage[];
  search: string;
  onChangeSearch: (value: string) => void;
  onClose: () => void;
  onOpenDeveloper: () => void;
  onSelectTool: (label: string) => void;
  onCaptureScreen: () => void;
  onChooseAiStyle: () => void;
  onShowCreativeOptions: () => void;
  onRequestNewChat: () => void;
  onConfirmNewChat: () => void;
  onShareConversation: () => void;
  onClearChat: () => void;
}

const TOOLS = [
  { label: 'Image Generator', icon: 'image' as const },
  { label: 'Code Helper', icon: 'code' as const },
  { label: 'Creative Ideas', icon: 'sun' as const },
  { label: 'Study Helper', icon: 'book-open' as const },
  { label: 'General Chat', icon: 'message-circle' as const },
  { label: 'Music Assistant', icon: 'music' as const },
  { label: 'Android Control', icon: 'smartphone' as const },
  { label: 'Read Current Screen', icon: 'eye' as const },
  { label: 'More Tools', icon: 'grid' as const },
];

const OPTIONS = [
  { label: 'AI ব্যক্তিত্ব / উত্তর-স্টাইল', action: 'aiStyle' as const },
  { label: 'গল্প, কবিতা, স্ক্রিপ্ট', action: 'creative' as const },
  { label: 'নতুন চ্যাট', action: 'newChat' as const },
  { label: 'চ্যাট শেয়ার', action: 'share' as const },
  { label: 'চ্যাট মুছুন', action: 'clear' as const },
];

/** Bottom sheet used for tools, search, history, options and new-chat confirmation. */
export function ChatModal({
  mode,
  colors,
  insets,
  developerMode,
  messages,
  search,
  onChangeSearch,
  onClose,
  onOpenDeveloper,
  onSelectTool,
  onCaptureScreen,
  onChooseAiStyle,
  onShowCreativeOptions,
  onRequestNewChat,
  onConfirmNewChat,
  onShareConversation,
  onClearChat,
}: ChatModalProps) {
  const runOption = (action: (typeof OPTIONS)[number]['action']) => {
    if (action === 'aiStyle') onChooseAiStyle();
    else if (action === 'creative') onShowCreativeOptions();
    else if (action === 'newChat') onRequestNewChat();
    else if (action === 'share') onShareConversation();
    else onClearChat();
  };

  const title =
    mode === 'search'
      ? 'চ্যাট খুঁজুন'
      : mode === 'tools'
        ? 'Badboy AI Tools'
        : mode === 'options'
          ? 'আরও অপশন'
          : mode === 'newChat'
            ? 'নতুন চ্যাট'
            : 'চ্যাট হিস্টোরি';

  // Only the search/history sheets list conversation messages. Rendering the
  // list under tools/options/new-chat created a second competing ScrollView and
  // showed unrelated history beneath those menus.
  const showsConversation = mode === 'search' || mode === 'history';

  const visibleMessages = messages.filter((item) => {
    if (mode !== 'search' || !search.trim()) return true;
    const content = typeof item.content === 'string' ? item.content : '';
    return content.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
  });

  return (
    <Modal visible={mode !== null} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View
          style={[
            styles.chatModal,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              paddingBottom: Math.max(insets.bottom, 16),
            },
          ]}
        >
          <View style={styles.modalHeader}>
            <Text style={[styles.title, { color: colors.foreground }]}>{title}</Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="বন্ধ করুন" style={styles.iconButton}>
              <Feather name="x" size={20} color={colors.foreground} />
            </Pressable>
          </View>

          {mode === 'tools' ? (
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 20, gap: 14 }}>
              {developerMode ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open Developer Platform"
                  onPress={onOpenDeveloper}
                  style={[
                    styles.toolsLauncher,
                    { borderColor: colors.border, backgroundColor: colors.background, flexDirection: 'row', alignItems: 'center', gap: 10 },
                  ]}
                >
                  <Feather name="code" size={20} color={colors.primary} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.foreground, fontWeight: '700', fontSize: 14 }}>Developer Platform</Text>
                    <Text style={{ color: colors.mutedForeground, fontSize: 12, marginTop: 3 }}>
                      Analysis Copilot, QA, Project Brain, GitHub preview ও developer controls
                    </Text>
                  </View>
                  <Feather name="chevron-right" size={18} color={colors.mutedForeground} />
                </Pressable>
              ) : null}
              <View style={styles.toolsGrid}>
                {TOOLS.filter((tool) => tool.label !== 'Read Current Screen' || Platform.OS === 'android').map((tool) => (
                  <Pressable
                    key={tool.label}
                    accessibilityRole="button"
                    onPress={() => {
                      if (tool.label === 'Read Current Screen') onCaptureScreen();
                      else onSelectTool(tool.label);
                    }}
                    style={[styles.toolTile, { borderColor: colors.border, backgroundColor: colors.secondary }]}
                  >
                    <Feather name={tool.icon} size={21} color={colors.primary} />
                    <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: '700', textAlign: 'center' }}>{tool.label}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={{ color: colors.mutedForeground, fontSize: 12, fontWeight: '700' }}>MORE CHAT OPTIONS</Text>
              {OPTIONS.map((option) => (
                <Pressable
                  key={option.label}
                  accessibilityRole="button"
                  onPress={() => runOption(option.action)}
                  style={[styles.drawerItem, { minHeight: 46, backgroundColor: colors.secondary }]}
                >
                  <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: '600' }}>{option.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : mode === 'options' ? (
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 20, gap: 10 }}>
              {OPTIONS.map((option) => (
                <Pressable
                  key={option.label}
                  accessibilityRole="button"
                  onPress={() => runOption(option.action)}
                  style={[styles.drawerItem, { minHeight: 50, backgroundColor: colors.secondary }]}
                >
                  <Text style={{ color: colors.foreground, fontSize: 14, fontWeight: '600' }}>{option.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : mode === 'newChat' ? (
            <View style={{ paddingVertical: 18, gap: 16 }}>
              <Text style={{ color: colors.foreground, fontSize: 14, lineHeight: 22 }}>
                বর্তমান কথোপকথনটি বন্ধ করে নতুন চ্যাট শুরু করতে চাও?
              </Text>
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10 }}>
                <Pressable
                  accessibilityRole="button"
                  onPress={onClose}
                  style={[styles.drawerItem, { paddingHorizontal: 16, backgroundColor: colors.secondary }]}
                >
                  <Text style={{ color: colors.foreground }}>বাতিল</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={onConfirmNewChat}
                  style={[styles.drawerItem, { paddingHorizontal: 16, backgroundColor: colors.primary }]}
                >
                  <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>নতুন চ্যাট শুরু</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {showsConversation ? (
            <>
              {mode === 'search' ? (
                <TextInput
                  value={search}
                  onChangeText={onChangeSearch}
                  placeholder="এই কথোপকথনে খুঁজুন..."
                  placeholderTextColor={colors.mutedForeground}
                  autoFocus
                  style={[styles.searchInput, { color: colors.foreground, borderColor: colors.border }]}
                />
              ) : null}

              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 20 }}>
                {visibleMessages
                  .slice()
                  .reverse()
                  .map((item) => (
                    <View key={item.id} style={[styles.historyItem, { borderBottomColor: colors.border }]}>
                      <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700', marginBottom: 4 }}>
                        {item.role === 'user' ? 'আপনি' : 'Badboy AI'}
                      </Text>
                      <Text selectable style={{ color: colors.foreground, fontSize: 14, lineHeight: 21 }}>
                        {typeof item.content === 'string' && item.content ? item.content : 'বার্তা খালি'}
                      </Text>
                      <Text style={{ color: colors.mutedForeground, fontSize: 11, marginTop: 5 }}>
                        {new Date(item.createdAt).toLocaleString()}
                      </Text>
                    </View>
                  ))}
                {visibleMessages.length === 0 ? (
                  <Text style={{ color: colors.mutedForeground, textAlign: 'center', padding: 24 }}>
                    {mode === 'search' ? 'কোনো মিল পাওয়া যায়নি।' : 'এখনো কোনো চ্যাট মেসেজ নেই।'}
                  </Text>
                ) : null}
              </ScrollView>
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  chatModal: { maxHeight: '82%', minHeight: '45%', borderTopLeftRadius: 22, borderTopRightRadius: 22, borderWidth: 1, paddingHorizontal: 18, paddingTop: 16 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 12 },
  title: { fontSize: 16, fontWeight: '700', letterSpacing: 0.5, flexShrink: 1 },
  iconButton: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  toolsLauncher: { minHeight: 48, borderWidth: 1, borderRadius: 14, paddingHorizontal: 13 },
  toolsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  toolTile: { width: '31%', minWidth: 96, minHeight: 84, borderWidth: 1, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', gap: 8, flexGrow: 1 },
  drawerItem: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 10, borderRadius: 10 },
  searchInput: { minHeight: 44, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, marginBottom: 10 },
  historyItem: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
});
