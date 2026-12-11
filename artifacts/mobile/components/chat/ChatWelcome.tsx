import { Feather } from '@expo/vector-icons';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import type { ChatColors } from './chatTheme';

const WELCOME_TOOLS = [
  { label: 'Image Generator', icon: 'image' as const },
  { label: 'Code Helper', icon: 'code' as const },
  { label: 'Creative Ideas', icon: 'sun' as const },
  { label: 'Study Helper', icon: 'book-open' as const },
  { label: 'General Chat', icon: 'message-circle' as const },
  { label: 'Music Assistant', icon: 'music' as const },
  { label: 'Android Control', icon: 'smartphone' as const },
  { label: 'More Tools', icon: 'grid' as const },
];

interface ChatWelcomeProps {
  colors: ChatColors;
  onOpenTools: () => void;
  onSelectTool?: (label: string) => void;
}

/** First-run hero shown until the conversation has a message. */
export function ChatWelcome({ colors, onOpenTools, onSelectTool }: ChatWelcomeProps) {
  return (
    <View style={styles.welcome}>
      <View style={[styles.welcomeCard, { borderColor: colors.border, backgroundColor: colors.card }]}>
        <Image
          source={require('../../assets/images/badboy-chat-hero.jpg')}
          resizeMode="cover"
          style={styles.welcomeArt}
          accessibilityLabel="Badboy AI hooded character artwork"
        />
        <View style={styles.welcomeCopy}>
          <View style={styles.welcomeCrown}>
            <Feather name="award" size={19} color="#d946ef" />
            <Text style={[styles.welcomeIntro, { color: colors.foreground }]}>Welcome to</Text>
          </View>
          <Text style={styles.welcomeBrand}>Badboy <Text style={styles.welcomeBrandAccent}>AI</Text></Text>
          <Text style={[styles.welcomeTagline, { color: colors.primary }]}>Smart · Secure · Powerful</Text>
          <Text style={[styles.welcomeText, { color: colors.foreground }]}>Ask anything, explore ideas, get help — I’m here for you!</Text>
          <View style={styles.multiAiPill}>
            <Feather name="zap" size={14} color="#fbbf24" />
            <Text style={styles.multiAiText}>Powered by Multi-AI</Text>
          </View>
          <Text style={[styles.multiAiCaption, { color: colors.mutedForeground }]}>Free · Fast · Reliable</Text>
        </View>
      </View>
      <View style={styles.toolsGrid}>
        {WELCOME_TOOLS.map((tool) => (
          <Pressable
            key={tool.label}
            accessibilityRole="button"
            accessibilityLabel={`Open tool ${tool.label}`}
            onPress={() => {
              if (tool.label === 'More Tools' || !onSelectTool) onOpenTools();
              else onSelectTool(tool.label);
            }}
            style={[styles.toolTile, { borderColor: colors.border, backgroundColor: colors.card }]}
          >
            <Feather name={tool.icon} size={20} color={colors.primary} />
            <Text style={[styles.toolLabel, { color: colors.foreground }]}>{tool.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  welcome: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, paddingBottom: 16, gap: 12 },
  welcomeCard: { width: '100%', flexDirection: 'column', overflow: 'hidden', borderWidth: 1.5, borderRadius: 20, shadowColor: '#c026ff', shadowOpacity: 0.28, shadowRadius: 14, elevation: 6 },
  welcomeArt: { width: '100%', height: 176, backgroundColor: '#100718' },
  welcomeCopy: { alignItems: 'center', paddingVertical: 13, paddingHorizontal: 12, gap: 5 },
  welcomeCrown: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  welcomeIntro: { fontSize: 17, fontWeight: '800' },
  welcomeBrand: { color: '#f5d0fe', fontSize: 27, fontWeight: '900', fontStyle: 'italic', letterSpacing: -1.2 },
  welcomeBrandAccent: { color: '#ff315e' },
  welcomeTagline: { fontSize: 11, fontWeight: '800', letterSpacing: 0.2 },
  multiAiPill: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: '#8b2cff', borderRadius: 18, paddingHorizontal: 9, paddingVertical: 6, backgroundColor: '#241038', marginTop: 3 },
  multiAiText: { color: '#f5e9ff', fontSize: 10, fontWeight: '800' },
  multiAiCaption: { fontSize: 10, textAlign: 'center' },
  welcomeText: { fontSize: 14, lineHeight: 22, textAlign: 'center', marginTop: 8, maxWidth: 360 },
  toolsGrid: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  toolTile: {
    width: '23%', minWidth: 68, flexGrow: 1, flexShrink: 1, minHeight: 78, borderWidth: 1, borderRadius: 14,
    paddingVertical: 12, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', gap: 7,
  },
  toolLabel: { fontSize: 11, fontWeight: '700', textAlign: 'center' },
});
