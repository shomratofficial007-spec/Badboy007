import { Feather } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useAssistant } from '@/context/AssistantContext';
import { useColors } from '@/hooks/useColors';
import {
  AI_PROVIDER_PRESETS,
  deleteProviderApiKey,
  fetchProviderModelEntries,
  getProviderApiKey,
  isBannedProviderModelId,
  isValidProviderModelId,
  normalizeProviderBaseUrl,
  saveProviderApiKey,
  type AIProviderId,
  type ModelCapability,
  type ProviderModelEntry,
} from '@/lib/assistant/providerSettings';
import { isSupportedGroqFallbackModel, normalizeLocalOmniRouteBaseUrl } from '@/lib/assistant/localOmniRouteCore';

type ExternalProviderId = Exclude<AIProviderId, 'server'>;
type ModelsSource = { providerId: ExternalProviderId; baseUrl: string };

const DEFAULT_SERVER_MODEL = 'qwen/qwen3.8-27b';

const CAPABILITY_LABELS: Record<ModelCapability, string> = {
  text: 'Text',
  vision: 'Vision',
  tool: 'Tool',
};

function initialExternalProvider(aiProvider?: AIProviderId): ExternalProviderId {
  if (aiProvider && aiProvider !== 'server') return aiProvider;
  return AI_PROVIDER_PRESETS[0]?.id ?? 'groq';
}

export function ProviderManagerSection() {
  const colors = useColors();
  const { settings, updateSettings } = useAssistant();
  const providerId = settings.aiProvider ?? 'server';
  const preset = AI_PROVIDER_PRESETS.find((item) => item.id === providerId);
  const [baseUrl, setBaseUrl] = useState(settings.aiBaseUrl || preset?.baseUrl || '');
  const [model, setModel] = useState(settings.aiModel || 'qwen/qwen3.8-27b');
  const activeExternal = settings.aiProvider !== 'server';

  const [enabled, setEnabled] = useState(activeExternal);
  const [selectedProvider, setSelectedProvider] = useState<ExternalProviderId>(() =>
    initialExternalProvider(settings.aiProvider),
  );
  const preset = AI_PROVIDER_PRESETS.find((item) => item.id === selectedProvider);
  const requiresCustomBaseUrl = !preset?.baseUrl;

  const [baseUrl, setBaseUrl] = useState(
    settings.aiProvider === selectedProvider && settings.aiBaseUrl
      ? settings.aiBaseUrl
      : (preset?.baseUrl ?? ''),
  );
  const [keyDraft, setKeyDraft] = useState('');
  const [keyConfigured, setKeyConfigured] = useState(false);
  const [models, setModels] = useState<ProviderModelEntry[]>([]);
  const [modelsSource, setModelsSource] = useState<ModelsSource | null>(null);
  const [manualModelId, setManualModelId] = useState('');
  const [loadingModels, setLoadingModels] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [error, setError] = useState('');
  const [fallbackProvider, setFallbackProvider] = useState(settings.aiFallbackProvider ?? 'none');
  const [fallbackModel, setFallbackModel] = useState(settings.aiFallbackModel ?? '');
  const [fallbackKeyConfigured, setFallbackKeyConfigured] = useState(false);
  const [localUrl, setLocalUrl] = useState(settings.localOmniRouteBaseUrl ?? '');
  const [localModel, setLocalModel] = useState(settings.localOmniRouteModel ?? '');
  const [localFallbackModel, setLocalFallbackModel] = useState(settings.localOmniRouteFallbackModel ?? 'qwen/qwen3.8-27b');
  const [localKeyDraft, setLocalKeyDraft] = useState('');
  const [localKeyConfigured, setLocalKeyConfigured] = useState(false);
  const [freeBackupKeyConfigured, setFreeBackupKeyConfigured] = useState(false);

  useEffect(() => {
    setLocalUrl(settings.localOmniRouteBaseUrl ?? '');
    setLocalModel(settings.localOmniRouteModel ?? '');
    setLocalFallbackModel(settings.localOmniRouteFallbackModel ?? 'qwen/qwen3.8-27b');
    let active = true;
    void Promise.all([getLocalOmniRouteApiKey(), getStoredProviderApiKey('groq')]).then(([localKey, backupKey]) => {
      if (active) {
        setLocalKeyConfigured(Boolean(localKey));
        setFreeBackupKeyConfigured(Boolean(backupKey));
  const requestIdRef = useRef(0);
  const routingVersionRef = useRef(0);

  const selectedModel = settings.aiProvider === selectedProvider ? settings.aiModel : '';
  const normalizedCurrentBaseUrl = (() => {
    try {
      return normalizeProviderBaseUrl(baseUrl);
    } catch {
      return null;
    }
  })();
  const visibleModels = modelsSource &&
    modelsSource.providerId === selectedProvider &&
    normalizedCurrentBaseUrl &&
    modelsSource.baseUrl === normalizedCurrentBaseUrl
    ? models
    : [];

  const loadModelsFor = useCallback(
    async (providerId: ExternalProviderId, endpointUrl: string, apiKey: string) => {
      const requestId = ++requestIdRef.current;
      setLoadingModels(true);
      setError('');
      try {
        const normalizedUrl = normalizeProviderBaseUrl(endpointUrl);
        const found = await fetchProviderModelEntries(normalizedUrl, apiKey, providerId);
        if (requestIdRef.current !== requestId) return;
        const allowed = found.filter((entry) => isValidProviderModelId(entry.id));
        setModels(allowed);
        setModelsSource({ providerId, baseUrl: normalizedUrl });
        if (allowed.length === 0) {
          setError(found.length > 0
            ? 'এই তালিকায় অনুমোদিত কোনো মডেল নেই।'
            : 'এই Provider কোনো মডেল ফেরত দেয়নি।');
        }
      } catch (cause) {
        if (requestIdRef.current !== requestId) return;
        setModels([]);
        setModelsSource(null);
        setError(cause instanceof Error ? cause.message : 'মডেল লিস্ট লোড করা যায়নি।');
      } finally {
        if (requestIdRef.current === requestId) {
          setLoadingModels(false);
        }
      }
    },
    [],
  );

  // Sync toggle & provider selection if settings change externally.
  useEffect(() => {
    if (settings.aiProvider !== 'server') {
      routingVersionRef.current += 1;
      setEnabled(true);
      setSelectedProvider(settings.aiProvider);
    }
  }, [settings.aiProvider]);

  // Legacy Local OmniRoute can outlive the old UI and takes priority over cloud
  // routing in streamAgenticReply. Disable only the flag; keep its URL/key intact.
  useEffect(() => {
    if (enabled && settings.aiProvider !== 'server' && settings.localOmniRouteEnabled) {
      updateSettings({ localOmniRouteEnabled: false });
    }
  }, [enabled, settings.aiProvider, settings.localOmniRouteEnabled, updateSettings]);

  // Whenever the picker is open and provider changes, check SecureStore and auto-load models.
  useEffect(() => {
    if (!enabled) return;
    const nextPreset = AI_PROVIDER_PRESETS.find((item) => item.id === selectedProvider);
    const nextBaseUrl =
      settings.aiProvider === selectedProvider && settings.aiBaseUrl
        ? settings.aiBaseUrl
        : (nextPreset?.baseUrl ?? '');

    setBaseUrl(nextBaseUrl);
    setKeyDraft('');
    setManualModelId('');
    setModels([]);
    setModelsSource(null);
    setError('');
    setFallbackProvider(settings.aiFallbackProvider ?? 'none');
    setFallbackModel(settings.aiFallbackModel ?? '');
  }, [providerId, settings.aiBaseUrl, settings.aiModel, settings.aiFallbackProvider, settings.aiFallbackModel, preset?.baseUrl]);

  useEffect(() => {
    if (providerId === 'server' || !baseUrl.trim()) { setKeyConfigured(false); return; }
    let active = true;
    void getProviderApiKey(providerId, baseUrl).then((key) => {
      if (active) setKeyConfigured(Boolean(key));
    }).catch(() => { if (active) setKeyConfigured(false); });
    return () => { active = false; };
  }, [providerId, baseUrl]);

  const fallbackPreset = AI_PROVIDER_PRESETS.find((item) => item.id === fallbackProvider);
  useEffect(() => {
    if (fallbackProvider === 'none' || !fallbackPreset?.baseUrl) { setFallbackKeyConfigured(false); return; }
    let active = true;
    void getProviderApiKey(fallbackProvider, fallbackPreset.baseUrl).then((key) => {
      if (active) setFallbackKeyConfigured(Boolean(key));
    }).catch(() => { if (active) setFallbackKeyConfigured(false); });
    return () => { active = false; };
  }, [fallbackProvider, fallbackPreset?.baseUrl]);

  const selectProvider = (id: AIProviderId) => {
    const nextPreset = AI_PROVIDER_PRESETS.find((item) => item.id === id);
    const nextBaseUrl = id === 'server' ? '' : (nextPreset?.baseUrl ?? '');
    updateSettings({
      aiProvider: id,
      aiBaseUrl: nextBaseUrl,
      aiModel: id === 'server' ? 'qwen/qwen3.8-27b' : '',
    });
    setBaseUrl(nextBaseUrl);
    setModel(id === 'server' ? 'qwen/qwen3.8-27b' : '');

    const requestId = ++requestIdRef.current;
    let active = true;
    void getProviderApiKey(selectedProvider)
      .then((storedKey) => {
        if (!active || requestIdRef.current !== requestId) return;
        const hasKey = Boolean(storedKey);
        setKeyConfigured(hasKey);
        if (storedKey && nextBaseUrl.trim()) {
          void loadModelsFor(selectedProvider, nextBaseUrl, storedKey);
        }
      })
      .catch(() => {
        if (active && requestIdRef.current === requestId) {
          setKeyConfigured(false);
        }
      });

    return () => {
      active = false;
      requestIdRef.current += 1;
    };
  }, [enabled, selectedProvider, settings.aiProvider, settings.aiBaseUrl, loadModelsFor]);

  const handleBaseUrlChange = (value: string) => {
    requestIdRef.current += 1;
    routingVersionRef.current += 1;
    setBaseUrl(value);
    setManualModelId('');
    setModels([]);
    setModelsSource(null);
    setLoadingModels(false);
    setError('');
  };

  const handleToggle = (next: boolean) => {
    requestIdRef.current += 1;
    routingVersionRef.current += 1;
    setEnabled(next);
    setKeyDraft('');
    setManualModelId('');
    setModels([]);
    setModelsSource(null);
    setError('');
    setLoadingModels(false);
    if (!next) {
      updateSettings({
        aiProvider: 'server',
        aiBaseUrl: '',
        aiModel: DEFAULT_SERVER_MODEL,
        localOmniRouteEnabled: false,
      });
    } else if (settings.localOmniRouteEnabled) {
      updateSettings({ localOmniRouteEnabled: false });
    }
  };

  const handleSelectProvider = (id: ExternalProviderId) => {
    if (id === selectedProvider) return;
    requestIdRef.current += 1;
    routingVersionRef.current += 1;
    setSelectedProvider(id);
  };

  const handleSaveKey = async () => {
    const cleanKey = keyDraft.trim();
    if (!cleanKey) return;
    setSavingKey(true);
    setError('');
    try {
      await saveProviderApiKey(providerId, keyDraft, baseUrl);
      setKeyConfigured(true);
      if (providerId === 'groq') setFreeBackupKeyConfigured(true);
      await saveProviderApiKey(selectedProvider, cleanKey);
      setKeyConfigured(true);
      setKeyDraft('');
      if (baseUrl.trim()) {
        await loadModelsFor(selectedProvider, baseUrl, cleanKey);
      } else {
        setError('API Key সংরক্ষিত হয়েছে। মডেল লোড করতে HTTPS Base URL দিন।');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'API Key সংরক্ষণ করা যায়নি।');
    } finally {
      setSavingKey(false);
    }
  };

  const handleRemoveKey = async () => {
    requestIdRef.current += 1;
    routingVersionRef.current += 1;
    try {
      await deleteProviderApiKey(selectedProvider);
      setKeyConfigured(false);
      if (providerId === 'groq') setFreeBackupKeyConfigured(false);
      setKeyDraft('');
      setManualModelId('');
      setModels([]);
      setModelsSource(null);
      setError('');
      if (settings.aiProvider === selectedProvider) {
        updateSettings({
          aiProvider: 'server',
          aiBaseUrl: '',
          aiModel: DEFAULT_SERVER_MODEL,
          localOmniRouteEnabled: false,
        });
      }
      Alert.alert('মুছে ফেলা হয়েছে', 'এই Provider-এর API Key নিরাপদে সরানো হয়েছে।');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'API Key মুছতে সমস্যা হয়েছে।');
    }
  };

  const handleRefreshModels = async () => {
    setError('');
    try {
      const key = await getProviderApiKey(providerId, baseUrl);
      if (!key) throw new Error('প্রথমে API Key সংরক্ষণ করুন।');
      const found = await fetchProviderModels(baseUrl, key, providerId);
      setModels(found);
      if (found.length === 0) setError('এই Provider কোনো Model ফেরত দেয়নি। Model ID নিজে লিখতে পারো।');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Model list পাওয়া যায়নি।');
    } finally {
      setBusy(false);
    }
  };

  const saveLocalConfiguration = () => {
    try {
      const normalized = normalizeLocalOmniRouteBaseUrl(localUrl);
      if (!localModel.trim() || !/^[\w./:-]{1,200}$/.test(localModel.trim())) throw new Error('Local OmniRoute Model ID সঠিক নয়।');
      if (!localKeyConfigured) throw new Error('OmniRoute-এর Bearer API Key SecureStore-এ সংরক্ষণ করুন।');
      if (!isSupportedGroqFallbackModel(localFallbackModel) || !freeBackupKeyConfigured) {
        throw new Error('Backup-এর জন্য Groq SecureStore-এ Key এবং সচল Groq Model ID (যেমন qwen/qwen3.8-27b) প্রয়োজন।');
      const storedKey = await getProviderApiKey(selectedProvider);
      if (!storedKey) {
        setKeyConfigured(false);
        setError('প্রথমে API Key সংরক্ষণ করুন।');
        return;
      }
      await loadModelsFor(selectedProvider, baseUrl, storedKey);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'মডেল লিস্ট লোড করা যায়নি।');
    }
  };

  const requireStoredProviderKey = async (
    providerId: ExternalProviderId,
    routingVersion: number,
  ) => {
    const storedKey = await getProviderApiKey(providerId);
    if (routingVersionRef.current !== routingVersion) return false;
    if (!storedKey) {
      setKeyConfigured(false);
      throw new Error('প্রথমে API Key সংরক্ষণ করুন।');
    }
    return true;
  };

  const handleSelectModel = async (modelId: string) => {
    try {
      const routingVersion = routingVersionRef.current;
      const providerId = selectedProvider;
      const normalizedUrl = normalizeProviderBaseUrl(baseUrl);
      if (!modelsSource ||
        modelsSource.providerId !== providerId ||
        modelsSource.baseUrl !== normalizedUrl) {
        throw new Error('URL বদলেছে—নতুন URL-এর মডেল লিস্ট লোড করে তারপর মডেল বাছুন।');
      }
      if (!isValidProviderModelId(modelId)) {
        throw new Error('এই মডেলটি অনুমোদিত নয়; বৈধ Model ID বেছে নিন।');
      }
      if (!(await requireStoredProviderKey(providerId, routingVersion))) return;
      updateSettings({
        aiProvider: providerId,
        aiBaseUrl: normalizedUrl,
        aiModel: modelId,
        localOmniRouteEnabled: false,
      });
      setError('');
      Alert.alert('সংরক্ষিত', 'নির্বাচিত মডেল সেট করা হয়েছে।');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Provider URL সঠিক নয়।');
    }
  };

  const saveSelection = async () => {
    try {
      const normalizedBaseUrl = providerId === 'server' ? '' : normalizeProviderBaseUrl(baseUrl);
      if (providerId !== 'server' && !(await getProviderApiKey(providerId, normalizedBaseUrl))) {
        throw new Error('এই Base URL-এর জন্য সংরক্ষিত API Key নেই। আগে এই endpoint-এ API Key Save করুন।');
      }
      if (fallbackProvider !== 'none') {
        const fallbackEndpoint = fallbackPreset?.baseUrl;
        if (
          providerId === 'server'
          || fallbackProvider === providerId
          || !fallbackModel.trim()
          || !fallbackEndpoint
          || !(await getProviderApiKey(fallbackProvider, fallbackEndpoint))
        ) {
          throw new Error('Fallback চালাতে আলাদা Provider, Model এবং সেই Provider-এর Secure Storage API Key প্রয়োজন।');
        }
  const handleSaveManualModel = async () => {
    try {
      const routingVersion = routingVersionRef.current;
      const providerId = selectedProvider;
      const normalizedUrl = normalizeProviderBaseUrl(baseUrl);
      const cleanModel = manualModelId.trim();
      if (!cleanModel) throw new Error('Manual Model ID দিন।');
      if (isBannedProviderModelId(cleanModel)) {
        throw new Error('এই মডেলটি অনুমোদিত নয়; অন্য মডেল বেছে নিন।');
      }
      if (!isValidProviderModelId(cleanModel)) {
        throw new Error('Model ID-এর ফরম্যাট সঠিক নয় (1–200 অনুমোদিত অক্ষর)।');
      }
      if (!(await requireStoredProviderKey(providerId, routingVersion))) return;
      updateSettings({
        aiProvider: providerId,
        aiBaseUrl: normalizedUrl,
        aiModel: cleanModel,
        localOmniRouteEnabled: false,
      });
      setError('');
      Alert.alert('সংরক্ষিত', 'ম্যানুয়াল মডেল সেট করা হয়েছে।');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Model ID সঠিক নয়।');
    }
  };

  return (
    <View style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <View style={styles.toggleRow}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.title, { color: colors.foreground }]}>Select / Add Provider</Text>
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
            {enabled
              ? 'নিজের API Key দিয়ে প্রোভাইডার ও মডেল বেছে নিন'
              : 'বন্ধ আছে — Badboy / Badboy007 নীরবে চলছে'}
          </Text>
        </View>
        <TextInput value={localUrl} onChangeText={setLocalUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="http://127.0.0.1:20128/v1" placeholderTextColor={colors.mutedForeground} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 11, padding: 10, color: colors.foreground, fontSize: 12 }} />
        <TextInput value={localModel} onChangeText={setLocalModel} autoCapitalize="none" autoCorrect={false} placeholder="Local model ID" placeholderTextColor={colors.mutedForeground} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 11, padding: 10, color: colors.foreground, fontSize: 12 }} />
        <Text style={{ color: colors.mutedForeground, fontSize: 10 }}>OmniRoute-এর /v1/models থেকে exact Model ID দিন; ছবি বুঝতে vision-capable model লাগবে।</Text>
        <TextInput value={localKeyDraft} onChangeText={setLocalKeyDraft} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder={localKeyConfigured ? 'Local OmniRoute Bearer Key saved · replace if needed' : 'Required OmniRoute Bearer API Key'} placeholderTextColor={colors.mutedForeground} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 11, padding: 10, color: colors.foreground, fontSize: 12 }} />
        <Text style={{ color: colors.mutedForeground, fontSize: 10 }}>OmniRoute-এর Authorization: Bearer key প্রয়োজন; Key শুধু এই ফোনের Secure Storage-এ থাকবে।</Text>
        <View style={{ flexDirection: 'row', gap: 7 }}>
          <Pressable onPress={() => void saveLocalKey()} disabled={!localKeyDraft.trim() || busy} style={{ flex: 1, minHeight: 38, borderRadius: 10, backgroundColor: colors.secondary, alignItems: 'center', justifyContent: 'center', opacity: !localKeyDraft.trim() || busy ? 0.5 : 1 }}>
            <Text style={{ color: colors.secondaryForeground, fontSize: 11, fontWeight: '700' }}>Save Local Key</Text>
          </Pressable>
          {localKeyConfigured ? <Pressable onPress={() => void removeLocalKey()} style={{ paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, borderColor: colors.destructive, justifyContent: 'center' }}><Text style={{ color: colors.destructive, fontSize: 11 }}>Remove Key</Text></Pressable> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: '600' }}>Groq API backup</Text>
          <Text style={{ color: colors.primary, fontSize: 11, fontWeight: '800' }}>ALWAYS ON</Text>
        </View>
        <TextInput value={localFallbackModel} onChangeText={setLocalFallbackModel} autoCapitalize="none" autoCorrect={false} placeholder="qwen/qwen3.8-27b" placeholderTextColor={colors.mutedForeground} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 11, padding: 10, color: colors.foreground, fontSize: 12 }} />
        <Text style={{ color: freeBackupKeyConfigured ? colors.primary : colors.mutedForeground, fontSize: 10 }}>{freeBackupKeyConfigured ? 'Groq backup key SecureStore-এ আছে।' : 'Backup ব্যবহারের জন্য Provider Manager-এ Groq key সংরক্ষণ করুন।'}</Text>
        <Pressable onPress={saveLocalConfiguration} style={{ minHeight: 40, borderRadius: 10, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: colors.primaryForeground, fontWeight: '800', fontSize: 12 }}>Save Local OmniRoute</Text>
        </Pressable>
      </View>
      <Text style={{ color: colors.mutedForeground, fontSize: 11, fontWeight: '700' }}>PROVIDER</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
        {PROVIDERS.map((provider) => {
          const selected = provider.id === providerId;
          return (
            <Pressable key={provider.id} onPress={() => selectProvider(provider.id)} accessibilityRole="button" accessibilityState={{ selected }} style={{ borderWidth: 1, borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.secondary : colors.background, borderRadius: 12, paddingHorizontal: 12, minHeight: 40, justifyContent: 'center' }}>
              <Text style={{ color: selected ? colors.primary : colors.foreground, fontSize: 12, fontWeight: selected ? '800' : '600' }}>{provider.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {providerId === 'server' ? (
        <View style={{ borderRadius: 12, padding: 12, backgroundColor: colors.secondary, gap: 4 }}>
          <Text style={{ color: colors.foreground, fontWeight: '700', fontSize: 13 }}>Owner-managed Server AI</Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 12, lineHeight: 18 }}>বর্তমান Server AI Groq route ব্যবহার হবে। Server-এর API Key ফোনে দেখানো বা সংরক্ষণ করা হয় না।</Text>
        </View>
      ) : (
        <>
          <Text style={{ color: colors.foreground, fontWeight: '700', fontSize: 13 }}>API Base URL / Proxy Endpoint</Text>
          <TextInput value={baseUrl} onChangeText={setBaseUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://api.example.com/v1" placeholderTextColor={colors.mutedForeground} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 11, color: colors.foreground, fontSize: 13 }} />
          <Text style={{ color: colors.mutedForeground, fontSize: 11, lineHeight: 16 }}>{['cloudflare', 'cohere', 'nvidia'].includes(providerId) ? (providerId === 'cloudflare' ? 'Cloudflare Workers AI Base URL-এ Account ID যুক্ত করুন: https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1 । Model ID হাতে লিখুন।' : 'এই Provider-এর Model ID হাতে লিখুন। Chat request Cloudflare Worker-এর মাধ্যমে যাবে; Worker API Key সংরক্ষণ করে না।') : 'Groq-compatible HTTPS endpoint প্রয়োজন। Chat ও model-list request Cloudflare Worker-এর মাধ্যমে যাবে; Worker API Key সংরক্ষণ করে না। Custom proxy-তে localhost বা private IP ব্যবহার করা যাবে না.'}</Text>
          <Text style={{ color: colors.foreground, fontWeight: '700', fontSize: 13 }}>API Key</Text>
          <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 12, flexDirection: 'row', alignItems: 'center', paddingRight: 10 }}>
            <TextInput value={keyDraft} onChangeText={setKeyDraft} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder={keyConfigured ? 'Saved key আছে • নতুন Key দিলে replace হবে' : 'Paste your provider API key'} placeholderTextColor={colors.mutedForeground} style={{ flex: 1, padding: 11, color: colors.foreground, fontSize: 13 }} />
            <Feather name="lock" size={15} color={colors.primary} />
        <Switch
          accessibilityLabel="Select / Add Provider"
          value={enabled}
          onValueChange={handleToggle}
        />
      </View>

      {enabled ? (
        <View style={[styles.body, { borderTopColor: colors.border }]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.providerList}
          >
            {AI_PROVIDER_PRESETS.map((item) => {
              const selected = item.id === selectedProvider;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => handleSelectProvider(item.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={[
                    styles.providerChip,
                    {
                      borderColor: selected ? colors.primary : colors.border,
                      backgroundColor: selected ? colors.secondary : colors.background,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: selected ? colors.primary : colors.foreground,
                      fontSize: 12,
                      fontWeight: selected ? '800' : '600',
                    }}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {requiresCustomBaseUrl ? (
            <View style={{ gap: 6 }}>
              <Text style={[styles.label, { color: colors.foreground }]}>HTTPS Base URL</Text>
              <TextInput
                value={baseUrl}
                onChangeText={handleBaseUrlChange}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                placeholder={
                  selectedProvider === 'cloudflare'
                    ? 'https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1'
                    : 'https://api.example.com/v1'
                }
                placeholderTextColor={colors.mutedForeground}
                style={[
                  styles.input,
                  { borderColor: colors.border, color: colors.foreground },
                ]}
              />
            </View>
          ) : null}

          <View style={{ gap: 6 }}>
            <Text style={[styles.label, { color: colors.foreground }]}>
              {preset?.label ?? 'Provider'} API Key
            </Text>
            <View style={[styles.keyRow, { borderColor: colors.border }]}>
              <TextInput
                value={keyDraft}
                onChangeText={setKeyDraft}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel={`${preset?.label ?? 'Provider'} API Key`}
                placeholder={
                  keyConfigured
                    ? 'API Key সেভ আছে • নতুন Key দিলে replace হবে'
                    : 'Paste your API key'
                }
                placeholderTextColor={colors.mutedForeground}
                style={[styles.keyInput, { color: colors.foreground }]}
              />
              <Feather name="lock" size={15} color={colors.primary} />
            </View>
            <Text style={[styles.hint, { color: keyConfigured ? colors.primary : colors.mutedForeground }]}>
              {keyConfigured
                ? 'API Key শুধু ফোনের Secure Storage-এ সংরক্ষিত আছে।'
                : 'API Key শুধু ফোনের Secure Storage-এ রাখা হবে; কোথাও লগ করা হয় না।'}
            </Text>
            <View style={styles.buttonRow}>
              <Pressable
                onPress={() => void handleSaveKey()}
                accessibilityRole="button"
                accessibilityState={{ disabled: !keyDraft.trim() || savingKey }}
                disabled={!keyDraft.trim() || savingKey}
                style={[
                  styles.saveButton,
                  {
                    backgroundColor: colors.primary,
                    opacity: !keyDraft.trim() || savingKey ? 0.5 : 1,
                  },
                ]}
              >
                {savingKey ? (
                  <ActivityIndicator size="small" color={colors.primaryForeground} />
                ) : (
                  <Text style={{ color: colors.primaryForeground, fontWeight: '800', fontSize: 12 }}>
                    Save API Key
                  </Text>
                )}
              </Pressable>
              {keyConfigured ? (
                <Pressable
                  onPress={() => void handleRemoveKey()}
                  accessibilityRole="button"
                  style={[styles.removeButton, { borderColor: colors.destructive }]}
                >
                  <Text style={{ color: colors.destructive, fontWeight: '700', fontSize: 12 }}>
                    Remove
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          {error ? (
            <Text accessibilityRole="alert" style={[styles.errorText, { color: colors.destructive }]}>
              {error}
            </Text>
          ) : null}

          <View style={{ gap: 6 }}>
            <Text style={[styles.label, { color: colors.foreground }]}>Manual Model ID</Text>
            <Text style={[styles.hint, { color: colors.mutedForeground }]}>
              ক্যাটালগ এন্ডপয়েন্ট না থাকলে বা মডেল লিস্ট না এলে বৈধ Model ID দিন।
            </Text>
            <View style={styles.buttonRow}>
              <TextInput
                value={manualModelId}
                onChangeText={setManualModelId}
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel="Manual Model ID"
                placeholder="Model ID (যেমন qwen/qwen3.8-27b)"
                placeholderTextColor={colors.mutedForeground}
                style={[
                  styles.manualInput,
                  { borderColor: colors.border, color: colors.foreground },
                ]}
              />
              <Pressable
                onPress={() => void handleSaveManualModel()}
                disabled={!manualModelId.trim() || !baseUrl.trim()}
                accessibilityRole="button"
                accessibilityLabel="Save Model ID"
                style={[
                  styles.saveButton,
                  {
                    backgroundColor: colors.primary,
                    opacity: !manualModelId.trim() || !baseUrl.trim() ? 0.45 : 1,
                  },
                ]}
              >
                <Text style={{ color: colors.primaryForeground, fontWeight: '800', fontSize: 12 }}>
                  Save Model ID
                </Text>
              </Pressable>
            </View>
          </View>

          {keyConfigured || loadingModels || visibleModels.length > 0 ? (
            <View style={{ gap: 8 }}>
              <View style={styles.modelsHeader}>
                <Text style={[styles.label, { color: colors.foreground }]}>Models</Text>
                {keyConfigured ? (
                  <Pressable
                    onPress={() => void handleRefreshModels()}
                    disabled={loadingModels || !baseUrl.trim()}
                    accessibilityRole="button"
                    accessibilityLabel="Refresh models"
                    style={styles.refreshBtn}
                  >
                    <Feather name="refresh-cw" size={13} color={colors.primary} />
                    <Text style={{ color: colors.primary, fontSize: 11, fontWeight: '700' }}>
                      Refresh
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              {loadingModels ? (
                <View style={styles.loadingRow}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={[styles.hint, { color: colors.mutedForeground }]}>
                    মডেল লিস্ট লোড হচ্ছে...
                  </Text>
                </View>
              ) : visibleModels.length > 0 ? (
                <ScrollView
                  nestedScrollEnabled
                  style={[styles.modelList, { borderColor: colors.border }]}
                  contentContainerStyle={styles.modelListContent}
                >
                  {visibleModels.map((entry) => {
                    const isSelected = selectedModel === entry.id;
                    return (
                      <Pressable
                        key={entry.id}
                        onPress={() => void handleSelectModel(entry.id)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                        style={[
                          styles.modelRow,
                          {
                            backgroundColor: isSelected ? colors.secondary : colors.background,
                            borderColor: isSelected ? colors.primary : colors.border,
                          },
                        ]}
                      >
                        <View style={{ flex: 1, gap: 5 }}>
                          <Text
                            numberOfLines={1}
                            style={{
                              color: isSelected ? colors.primary : colors.foreground,
                              fontSize: 12,
                              fontWeight: isSelected ? '800' : '600',
                            }}
                          >
                            {entry.id}
                          </Text>
                          <View style={styles.tagRow}>
                            {entry.capabilities.map((cap) => (
                              <View
                                key={cap}
                                style={[
                                  styles.tag,
                                  {
                                    backgroundColor: colors.card,
                                    borderColor: colors.border,
                                  },
                                ]}
                              >
                                <Text style={[styles.tagText, { color: colors.mutedForeground }]}>
                                  {CAPABILITY_LABELS[cap]}
                                </Text>
                              </View>
                            ))}
                          </View>
                        </View>
                        {isSelected ? (
                          <Feather name="check-circle" size={16} color={colors.primary} />
                        ) : null}
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}
            </View>
          ) : null}
          {models.length > 0 ? <ScrollView nestedScrollEnabled style={{ maxHeight: 180, borderWidth: 1, borderColor: colors.border, borderRadius: 11 }} contentContainerStyle={{ padding: 6, gap: 4 }}>
            {models.map((item) => <Pressable key={item} onPress={() => setModel(item)} style={{ padding: 9, borderRadius: 8, backgroundColor: model === item ? colors.secondary : colors.background }}>
              <Text style={{ color: model === item ? colors.primary : colors.foreground, fontSize: 12, fontWeight: model === item ? '800' : '500' }}>{item}</Text>
            </Pressable>)}
          </ScrollView> : null}
        </>
      )}
      <View style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: 11, gap: 8 }}>
        <Text style={{ color: colors.foreground, fontWeight: '800', fontSize: 13 }}>Multi-AI Fallback Routing</Text>
        <Text style={{ color: colors.mutedForeground, fontSize: 11, lineHeight: 16 }}>External Primary provider unavailable হলে প্রথম উত্তর আসার আগেই বিকল্প Provider-এ চেষ্টা করবে। Server AI-এর fallback তার নিজস্ব server routing দিয়ে নিয়ন্ত্রিত। উত্তর আংশিক আসার পর fallback হবে না, যাতে duplicate reply না হয়।</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {[{ id: 'none', label: 'Off' }, ...AI_PROVIDER_PRESETS.filter((item) => item.id !== 'custom' && item.id !== 'cloudflare').map((item) => ({ id: item.id, label: item.label }))].map((item) => {
            const selected = fallbackProvider === item.id;
            return <Pressable key={item.id} onPress={() => setFallbackProvider(item.id as typeof fallbackProvider)} disabled={providerId === 'server' && item.id !== 'none'} style={{ minHeight: 36, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.secondary : colors.background, justifyContent: 'center', opacity: providerId === 'server' && item.id !== 'none' ? 0.4 : 1 }}><Text style={{ color: selected ? colors.primary : colors.foreground, fontSize: 11, fontWeight: selected ? '800' : '600' }}>{item.label}</Text></Pressable>;
          })}
        </ScrollView>
        {fallbackProvider !== 'none' ? <View style={{ gap: 7 }}>
          <TextInput value={fallbackModel} onChangeText={setFallbackModel} autoCapitalize="none" autoCorrect={false} placeholder="Fallback Model ID" placeholderTextColor={colors.mutedForeground} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 11, padding: 10, color: colors.foreground, fontSize: 12 }} />
          <Text style={{ color: fallbackKeyConfigured ? colors.primary : colors.mutedForeground, fontSize: 11 }}>{fallbackKeyConfigured ? 'Fallback API Key Secure Storage-এ আছে।' : 'Fallback Key যোগ করতে উপরে এই Provider নির্বাচন করে API Key Save করুন, তারপর Primary Provider-এ ফিরে আসুন।'}</Text>
        </View> : null}
      </View>
      {error ? <Text accessibilityRole="alert" style={{ color: colors.destructive, fontSize: 12, lineHeight: 17 }}>{error}</Text> : null}
      <Pressable onPress={() => void saveSelection()} disabled={(providerId !== 'server' && (!model.trim() || !baseUrl.trim() || !keyConfigured)) || (fallbackProvider !== 'none' && (providerId === 'server' || fallbackProvider === providerId || !fallbackModel.trim() || !fallbackKeyConfigured))} style={{ minHeight: 44, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', opacity: ((providerId !== 'server' && (!model.trim() || !baseUrl.trim() || !keyConfigured)) || (fallbackProvider !== 'none' && (providerId === 'server' || fallbackProvider === providerId || !fallbackModel.trim() || !fallbackKeyConfigured))) ? 0.45 : 1 }}>
        <Text style={{ color: colors.primaryForeground, fontWeight: '800' }}>Save Provider & Model</Text>
      </Pressable>
      <Text style={{ color: colors.mutedForeground, fontSize: 11, lineHeight: 16 }}>API Key শুধু এই Provider-এর জন্য ফোনের Secure Storage-এ রাখা হয়। Chat ও model-list request Owner Login যাচাইয়ের পর Cloudflare Worker-এর মাধ্যমে নির্বাচিত HTTPS provider/proxy-তে যায়; Worker Key persist বা application log করে না। Owner Token provider-এর কাছে পাঠানো হয় না। Server AI mode-এ Agent tools থাকে; custom provider mode-এ Groq-compatible text chat ব্যবহৃত হয়.</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 12,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  title: {
    fontSize: 15,
    fontWeight: '800',
  },
  subtitle: {
    fontSize: 12,
    lineHeight: 17,
  },
  body: {
    borderTopWidth: 1,
    paddingTop: 12,
    gap: 12,
  },
  providerList: {
    gap: 7,
  },
  providerChip: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: 38,
    justifyContent: 'center',
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 11,
    fontSize: 13,
  },
  keyRow: {
    borderWidth: 1,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 10,
  },
  keyInput: {
    flex: 1,
    padding: 11,
    fontSize: 13,
  },
  manualInput: {
    flex: 1,
    minHeight: 42,
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontSize: 12,
  },
  hint: {
    fontSize: 11,
    lineHeight: 16,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 8,
  },
  saveButton: {
    flex: 1,
    minHeight: 42,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeButton: {
    minHeight: 42,
    paddingHorizontal: 13,
    borderRadius: 11,
    borderWidth: 1,
    justifyContent: 'center',
  },
  errorText: {
    fontSize: 12,
    lineHeight: 17,
  },
  modelsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  modelList: {
    maxHeight: 240,
    borderWidth: 1,
    borderRadius: 12,
  },
  modelListContent: {
    padding: 6,
    gap: 6,
  },
  modelRow: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  tag: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  tagText: {
    fontSize: 10,
    fontWeight: '700',
  },
});
