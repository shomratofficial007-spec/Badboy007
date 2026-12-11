import { Feather } from '@expo/vector-icons';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { SettingsColors } from './settingsTheme';

export interface SettingsCategory {
  id: string;
  label: string;
  description: string;
  keywords: string;
  icon: ComponentProps<typeof Feather>['name'];
}

export const SETTINGS_CATEGORIES: readonly SettingsCategory[] = [
  { id: 'jarvis', label: 'Jarvis Assistant', description: 'Floating Bubble and Screen Awareness permissions', keywords: 'jarvis bubble floating assistant screen awareness accessibility', icon: 'aperture' },
  { id: 'account', label: 'Account & Security', description: 'Owner login, token access and chat history', keywords: 'owner login token security access sign out history', icon: 'user' },
  { id: 'ai', label: 'AI & Models', description: 'AI provider, model, fallback and agent tools', keywords: 'provider model api fallback smart agent online ai', icon: 'cpu' },
  { id: 'appearance', label: 'Appearance', description: 'Theme, colors and visual preferences', keywords: 'theme color dark light appearance', icon: 'sliders' },
  { id: 'privacy', label: 'Privacy & Personalization', description: 'Online AI, memory, personality and data controls', keywords: 'privacy data memory personality online ai consent', icon: 'shield' },
  { id: 'developer', label: 'Developer Mode', description: 'Agent, repository, project brain, QA and integrations', keywords: 'developer github repository agent project brain qa code review', icon: 'code' },
  { id: 'voice', label: 'Voice & Device', description: 'Voice input/output, wake word and Android actions', keywords: 'voice microphone speech wake word device reminder calendar', icon: 'mic' },
  { id: 'management', label: 'More Settings', description: 'Roadmap, Telegram and app integrations', keywords: 'more roadmap telegram integrations bot automation', icon: 'layers' },
];

export interface SettingsCategoryGroup {
  id: string;
  label: string;
  icon: ComponentProps<typeof Feather>['name'];
  categoryIds: readonly string[];
}

/** Screenshot-style grouping; every existing category stays reachable. */
export const SETTINGS_GROUPS: readonly SettingsCategoryGroup[] = [
  // Jarvis stays first in the first group so it remains visible without scrolling.
  { id: 'account-access', label: 'Account & Access', icon: 'user', categoryIds: ['jarvis', 'account', 'privacy'] },
  { id: 'ai-features', label: 'AI & Features', icon: 'cpu', categoryIds: ['ai', 'developer', 'voice'] },
  { id: 'appearance', label: 'Appearance', icon: 'sliders', categoryIds: ['appearance'] },
  { id: 'app-management', label: 'App Management', icon: 'settings', categoryIds: ['management'] },
];

const CATEGORY_SHORT_LABELS: Record<string, string> = {
  management: 'More',
  developer: 'Developer',
  jarvis: 'Jarvis',
  voice: 'Voice',
  appearance: 'Appearance',
  privacy: 'Privacy',
  ai: 'AI',
  account: 'Account',
};

interface SettingsCategoryListProps {
  colors: SettingsColors;
  categories?: readonly SettingsCategory[];
  searchQuery: string;
  onChangeSearch: (value: string) => void;
  onSelectCategory: (id: string) => void;
}

/** Search box plus the settings category list shown on the Settings home view. */
export function SettingsCategoryList({
  colors,
  categories = SETTINGS_CATEGORIES,
  searchQuery,
  onChangeSearch,
  onSelectCategory,
}: SettingsCategoryListProps) {
  const query = searchQuery.trim().toLocaleLowerCase();
  const filteredCategories = categories.filter((item) => {
    return !query || `${item.label} ${item.description} ${item.keywords}`.toLocaleLowerCase().includes(query);
  });

  return (
    <View style={{ gap: 12 }}>
      <TextInput
        value={searchQuery}
        onChangeText={onChangeSearch}
        placeholder="Search settings"
        placeholderTextColor={colors.mutedForeground}
        accessibilityLabel="Search settings"
        returnKeyType="search"
        style={[styles.searchInput, { color: colors.foreground, borderColor: colors.input }]}
      />
      {SETTINGS_GROUPS.map((group) => {
        const items = filteredCategories.filter((category) => group.categoryIds.includes(category.id));
        if (items.length === 0) return null;
        return (
          <View key={group.id} style={{ gap: 8 }}>
            <View style={styles.groupHeading}>
              <Feather name={group.icon} size={16} color={colors.primary} />
              <Text style={[styles.groupTitle, { color: colors.primary }]}>{group.label}</Text>
            </View>
            <View style={[styles.list, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {items.map((category, index) => (
                <Pressable
                  key={category.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Go to ${CATEGORY_SHORT_LABELS[category.id] ?? category.label} settings`}
                  onPress={() => onSelectCategory(category.id)}
                  style={[
                    styles.row,
                    {
                      borderBottomWidth: index === items.length - 1 ? 0 : StyleSheet.hairlineWidth,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <View style={[styles.iconWrap, { backgroundColor: colors.secondary }]}>
                    <Feather name={category.icon} size={17} color={colors.primary} />
                  </View>
                  <View style={styles.copy}>
                    <Text style={[styles.label, { color: colors.foreground }]}>{category.label}</Text>
                    <Text style={[styles.body, { color: colors.mutedForeground }]}>{category.description}</Text>
                  </View>
                  <Feather name="chevron-right" size={18} color={colors.mutedForeground} />
                </Pressable>
              ))}
            </View>
          </View>
        );
      })}
      {filteredCategories.length === 0 ? (
        <Text style={[styles.empty, { color: colors.mutedForeground }]}>No matching settings categories</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  searchInput: { borderWidth: 1, borderRadius: 13, paddingHorizontal: 12, paddingVertical: 11, fontSize: 14 },
  groupHeading: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  groupTitle: { fontSize: 14, fontWeight: '800' },
  list: { borderWidth: 1, borderRadius: 14, padding: 14, paddingVertical: 4 },
  row: { minHeight: 66, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  iconWrap: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  copy: { flex: 1, gap: 3 },
  label: { fontSize: 13, fontWeight: '700' },
  body: { fontSize: 12, lineHeight: 18 },
  empty: { fontSize: 12, lineHeight: 18, padding: 14 },
});
