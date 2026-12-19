import { Feather } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';

import {
  buildYouTubeEmbedUrl,
  cleanSongQuery,
  fetchFirstYouTubeVideoId,
  getYouTubeUrls,
} from '@/lib/assistant/youtube';

/**
 * In-app YouTube playback. Resolves the query to the top search result and
 * plays it in an embedded WebView player. When the video cannot be resolved
 * (or a video forbids embedding), it falls back to showing the YouTube
 * search results page in-app, with an explicit button to open the official
 * YouTube app instead. Playback never leaves Badboy silently.
 */
export default function YouTubePlayerScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ q?: string | string[] }>();
  const rawQuery = Array.isArray(params.q) ? params.q[0] : params.q;
  const query = cleanSongQuery(`${rawQuery ?? ''}`.trim() || 'Bangla songs');
  const { url: resultsUrl, appUrl } = getYouTubeUrls(query);

  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [usingResultsFallback, setUsingResultsFallback] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const resolvePlayback = useCallback(async () => {
    setSourceUrl(null);
    setLoadError(null);
    setUsingResultsFallback(false);
    if (Platform.OS === 'web') {
      // No WebView embed on web builds; send the user to the results page.
      setSourceUrl(resultsUrl);
      setUsingResultsFallback(true);
      return;
    }
    const videoId = await fetchFirstYouTubeVideoId(query);
    if (videoId) {
      setSourceUrl(buildYouTubeEmbedUrl(videoId));
    } else {
      setSourceUrl(resultsUrl);
      setUsingResultsFallback(true);
    }
  }, [query, resultsUrl]);

  useEffect(() => {
    void resolvePlayback();
  }, [resolvePlayback]);

  const openInYouTubeApp = useCallback(() => {
    void (async () => {
      try {
        const canOpenApp = await Linking.canOpenURL(appUrl).catch(() => false);
        await Linking.openURL(canOpenApp ? appUrl : resultsUrl);
      } catch {
        await Linking.openURL(resultsUrl).catch(() => undefined);
      }
    })();
  }, [appUrl, resultsUrl]);

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="পিছনে যান"
          onPress={() => router.back()}
          style={styles.headerButton}
        >
          <Feather name="chevron-left" size={22} color="#ffffff" />
        </Pressable>
        <Text style={styles.title} numberOfLines={1}>{query}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="YouTube অ্যাপে খুলুন"
          onPress={openInYouTubeApp}
          style={styles.headerButton}
        >
          <Feather name="youtube" size={20} color="#ffffff" />
        </Pressable>
      </View>

      <View style={styles.playerWrap}>
        {sourceUrl ? (
          <WebView
            source={{ uri: sourceUrl }}
            style={styles.webView}
            javaScriptEnabled
            domStorageEnabled
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            allowsFullscreenVideo
            setSupportMultipleWindows={false}
            onError={() => setLoadError('ভিডিও লোড করা যায়নি। YouTube অ্যাপে খুলে দেখো।')}
            onHttpError={(event: { nativeEvent: { statusCode: number } }) => {
              if (event.nativeEvent.statusCode >= 400) {
                setLoadError('ভিডিও লোড করা যায়নি। YouTube অ্যাপে খুলে দেখো।');
              }
            }}
          />
        ) : (
          <View style={styles.loading}>
            <ActivityIndicator size="large" color="#ff0033" />
            <Text style={styles.loadingText}>ভিডিও খুঁজছি…</Text>
          </View>
        )}
      </View>

      {usingResultsFallback && sourceUrl ? (
        <Text style={styles.hint}>সরাসরি প্লে করা যায়নি — নিচের ফলাফল থেকে ভিডিওটি বেছে নাও।</Text>
      ) : null}
      {loadError ? <Text style={styles.errorText}>{loadError}</Text> : null}

      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={openInYouTubeApp} style={styles.primaryButton}>
          <Feather name="youtube" size={16} color="#ffffff" />
          <Text style={styles.buttonText}>YouTube অ্যাপে খুলুন</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => void resolvePlayback()} style={styles.secondaryButton}>
          <Feather name="refresh-cw" size={15} color="#ffffff" />
          <Text style={styles.buttonText}>আবার চেষ্টা করুন</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  headerButton: { padding: 8 },
  title: { flex: 1, color: '#ffffff', fontSize: 16, fontWeight: '700' },
  playerWrap: { aspectRatio: 16 / 9, width: '100%', backgroundColor: '#111111' },
  webView: { flex: 1, backgroundColor: '#000000' },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { color: '#aaaaaa', fontSize: 14 },
  hint: { color: '#cccccc', fontSize: 13, paddingHorizontal: 16, paddingTop: 12 },
  errorText: { color: '#ff8095', fontSize: 13, paddingHorizontal: 16, paddingTop: 12 },
  actions: { flexDirection: 'row', gap: 10, padding: 16 },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ff0033',
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#333333',
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  buttonText: { color: '#ffffff', fontWeight: '700', fontSize: 14 },
});
