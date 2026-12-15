import { Feather } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

export type ChatErrorBannerColors = {
  destructive: string;
  destructiveForeground: string;
};

export type ChatErrorBannerProps = {
  colors: ChatErrorBannerColors;
  error: string;
  showOwnerLoginAction?: boolean;
  onOwnerLoginPress?: () => void;
};

export function ChatErrorBanner({
  colors,
  error,
  showOwnerLoginAction = false,
  onOwnerLoginPress,
}: ChatErrorBannerProps) {
  return (
    <View style={[styles.errorBox, { backgroundColor: colors.destructive }]}>
      <Feather name="alert-triangle" size={16} color={colors.destructiveForeground} />
      <View style={{ flex: 1, gap: 8 }}>
        <Text style={{ color: colors.destructiveForeground, fontSize: 13, lineHeight: 18 }}>{error}</Text>
        {showOwnerLoginAction ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Owner Login খুলুন"
            onPress={onOwnerLoginPress}
            style={{
              alignSelf: 'flex-start',
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 10,
              backgroundColor: colors.destructiveForeground,
            }}
          >
            <Text style={{ color: colors.destructive, fontWeight: '800', fontSize: 13 }}>Owner Login খুলুন</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  errorBox: {
    marginHorizontal: 12,
    marginBottom: 8,
    borderRadius: 10,
    padding: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
});
