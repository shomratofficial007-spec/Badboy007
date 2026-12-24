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
  hasStoredProviderApiKey,
  isBannedProviderModelId,
  isValidProviderModelId,
  normalizeProviderBaseUrl,
  saveProviderApiKey,
  type AIProviderId,
  type ModelCapability,
  type ProviderModelEntry,
} from '@/lib/assistant/providerSettings';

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
  const [hasStoredKey, setHasStoredKey] = useState(false);
  const [models, setModels] = useState<ProviderModelEntry[]>([]);
  const [modelsSource, setModelsSource] = useState<ModelsSource | null>(null);
  const [manualModelId, setManualModelId] = useState('');
  const [loadingModels, setLoadingModels] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [error, setError] = useState('');
  const requestIdRef = useRef(0);
  const routingVersionRef = useRef(0);
  const storedKeyPresenceVersionRef = useRef(0);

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

  // Track whether this provider has any stored credential, even one bound to a
  // different endpoint, so Remove stays reachable for stale or mismatched keys.
  useEffect(() => {
    const version = ++storedKeyPresenceVersionRef.current;
    if (!enabled) {
      setHasStoredKey(false);
      return;
    }
    setHasStoredKey(false);
    void hasStoredProviderApiKey(selectedProvider)
      .then((hasStored) => {
        if (storedKeyPresenceVersionRef.current !== version) return;
        setHasStoredKey((current) => current || hasStored);
      })
      .catch(() => {
        /* keep any key presence already confirmed by a lookup or save */
      });
  }, [enabled, selectedProvider]);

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
    setKeyConfigured(false);

    const requestId = ++requestIdRef.current;
    let active = true;
    void getProviderApiKey(selectedProvider, nextBaseUrl)
      .then((storedKey) => {
        if (!active || requestIdRef.current !== requestId) return;
        const hasKey = Boolean(storedKey) && Boolean(nextBaseUrl.trim());
        setKeyConfigured(hasKey);
        if (storedKey) {
          setHasStoredKey(true);
          if (hasKey) {
            void loadModelsFor(selectedProvider, nextBaseUrl, storedKey);
          }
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
    setKeyConfigured(false);

    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeProviderBaseUrl(value);
    } catch {
      return;
    }
    const providerId = selectedProvider;
    const requestId = requestIdRef.current;
    void getProviderApiKey(providerId, normalizedUrl)
      .then((storedKey) => {
        if (requestIdRef.current !== requestId) return;
        const hasKey = Boolean(storedKey);
        setKeyConfigured(hasKey);
        if (!storedKey) return;
        setHasStoredKey(true);
        void loadModelsFor(providerId, normalizedUrl, storedKey);
      })
      .catch(() => {
        if (requestIdRef.current === requestId) {
          setKeyConfigured(false);
        }
      });
  };

  const handleToggle = (next: boolean) => {
    requestIdRef.current += 1;
    routingVersionRef.current += 1;
    storedKeyPresenceVersionRef.current += 1;
    setEnabled(next);
    setKeyDraft('');
    setManualModelId('');
    setModels([]);
    setModelsSource(null);
    setError('');
    setLoadingModels(false);
    setHasStoredKey(false);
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
    storedKeyPresenceVersionRef.current += 1;
    setHasStoredKey(false);
    setSelectedProvider(id);
  };

  const handleSaveKey = async () => {
    const cleanKey = keyDraft.trim();
    if (!cleanKey) return;
    const routingVersion = routingVersionRef.current;
    const providerId = selectedProvider;
    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeProviderBaseUrl(baseUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'API Key সংরক্ষণ করা যায়নি।');
      return;
    }
    setSavingKey(true);
    setError('');
    try {
      await saveProviderApiKey(providerId, cleanKey, normalizedUrl);
      if (routingVersionRef.current !== routingVersion) return;
      storedKeyPresenceVersionRef.current += 1;
      setKeyConfigured(true);
      setHasStoredKey(true);
      setKeyDraft('');
      await loadModelsFor(providerId, normalizedUrl, cleanKey);
    } catch (cause) {
      if (routingVersionRef.current !== routingVersion) return;
      setError(cause instanceof Error ? cause.message : 'API Key সংরক্ষণ করা যায়নি।');
    } finally {
      setSavingKey(false);
    }
  };

  const handleRemoveKey = async () => {
    const providerId = selectedProvider;
    const endpointUrl = normalizedCurrentBaseUrl;
    if (!endpointUrl) {
      setError('API Key মুছতে সঠিক HTTPS Base URL দিন।');
      return;
    }
    requestIdRef.current += 1;
    routingVersionRef.current += 1;
    const routingVersion = routingVersionRef.current;
    setError('');
    try {
      await deleteProviderApiKey(providerId, endpointUrl);
      if (routingVersionRef.current !== routingVersion) return;
      const stillStored = await hasStoredProviderApiKey(providerId);
      if (routingVersionRef.current !== routingVersion) return;
      storedKeyPresenceVersionRef.current += 1;
      setKeyConfigured(false);
      setHasStoredKey(stillStored);
      setKeyDraft('');
      setManualModelId('');
      setModels([]);
      setModelsSource(null);
      setLoadingModels(false);
      const activePreset = AI_PROVIDER_PRESETS.find((item) => item.id === providerId);
      let activeEndpoint: string | null = null;
      if (settings.aiProvider === providerId) {
        try {
          activeEndpoint = normalizeProviderBaseUrl(settings.aiBaseUrl || activePreset?.baseUrl || '');
        } catch {
          activeEndpoint = null;
        }
      }
      if (settings.aiProvider === providerId && activeEndpoint === endpointUrl) {
        updateSettings({
          aiProvider: 'server',
          aiBaseUrl: '',
          aiModel: DEFAULT_SERVER_MODEL,
          localOmniRouteEnabled: false,
        });
      }
      Alert.alert('মুছে ফেলা হয়েছে', 'এই Endpoint-এর API Key নিরাপদে সরানো হয়েছে।');
    } catch (cause) {
      if (routingVersionRef.current !== routingVersion) return;
      setError(cause instanceof Error ? cause.message : 'API Key মুছতে সমস্যা হয়েছে।');
    }
  };

  const handleRemoveAllKeys = async () => {
    const providerId = selectedProvider;
    requestIdRef.current += 1;
    routingVersionRef.current += 1;
    const routingVersion = routingVersionRef.current;
    setError('');
    try {
      await deleteProviderApiKey(providerId);
      if (routingVersionRef.current !== routingVersion) return;
      storedKeyPresenceVersionRef.current += 1;
      setKeyConfigured(false);
      setHasStoredKey(false);
      setKeyDraft('');
      setManualModelId('');
      setModels([]);
      setModelsSource(null);
      setLoadingModels(false);
      if (settings.aiProvider === providerId) {
        updateSettings({
          aiProvider: 'server',
          aiBaseUrl: '',
          aiModel: DEFAULT_SERVER_MODEL,
          localOmniRouteEnabled: false,
        });
      }
      Alert.alert('মুছে ফেলা হয়েছে', 'এই Provider-এর সব API Key নিরাপদে সরানো হয়েছে।');
    } catch (cause) {
      if (routingVersionRef.current !== routingVersion) return;
      setError(cause instanceof Error ? cause.message : 'API Key মুছতে সমস্যা হয়েছে।');
    }
  };

  const handleRefreshModels = async () => {
    setError('');
    const routingVersion = routingVersionRef.current;
    const providerId = selectedProvider;
    try {
      const normalizedUrl = normalizeProviderBaseUrl(baseUrl);
      const storedKey = await getProviderApiKey(providerId, normalizedUrl);
      if (routingVersionRef.current !== routingVersion) return;
      if (!storedKey) {
        setKeyConfigured(false);
        setError('প্রথমে API Key সংরক্ষণ করুন।');
        return;
      }
      setKeyConfigured(true);
      setHasStoredKey(true);
      await loadModelsFor(providerId, normalizedUrl, storedKey);
    } catch (cause) {
      if (routingVersionRef.current !== routingVersion) return;
      setError(cause instanceof Error ? cause.message : 'মডেল লিস্ট লোড করা যায়নি।');
    }
  };

  const requireStoredProviderKey = async (
    providerId: ExternalProviderId,
    routingVersion: number,
    endpointUrl: string,
  ) => {
    const storedKey = await getProviderApiKey(providerId, endpointUrl);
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
      if (!(await requireStoredProviderKey(providerId, routingVersion, normalizedUrl))) return;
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
      if (!(await requireStoredProviderKey(providerId, routingVersion, normalizedUrl))) return;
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
            {hasStoredKey ? (
              <Pressable
                onPress={() => void handleRemoveAllKeys()}
                accessibilityRole="button"
                accessibilityLabel="Remove all keys"
                style={styles.removeAllButton}
              >
                <Text style={{ color: colors.destructive, fontWeight: '700', fontSize: 11 }}>
                  Remove all keys
                </Text>
              </Pressable>
            ) : null}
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

          {keyConfigured || loadingModels || visibleModels.length > 0 || (hasStoredKey && Boolean(normalizedCurrentBaseUrl)) ? (
            <View style={{ gap: 8 }}>
              <View style={styles.modelsHeader}>
                <Text style={[styles.label, { color: colors.foreground }]}>Models</Text>
                {normalizedCurrentBaseUrl && (keyConfigured || hasStoredKey) ? (
                  <Pressable
                    onPress={() => void handleRefreshModels()}
                    disabled={loadingModels || !normalizedCurrentBaseUrl}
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
  removeAllButton: {
    alignSelf: 'flex-start',
    paddingVertical: 4,
    paddingHorizontal: 2,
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
