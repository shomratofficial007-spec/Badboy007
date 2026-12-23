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

type ExternalProviderId = Exclude<AIProviderId, 'server'>;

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
  const [models, setModels] = useState<ProviderModelEntry[]>([]);
  const [modelsSource, setModelsSource] = useState<{ providerId: ExternalProviderId; baseUrl: string } | null>(null);
  const [manualModelId, setManualModelId] = useState('');
  const [loadingModels, setLoadingModels] = useState(false);
  const routingVersionRef = useRef(0);
  const [savingKey, setSavingKey] = useState(false);
  const [error, setError] = useState('');
  const requestIdRef = useRef(0);

  const selectedModel = settings.aiProvider === selectedProvider ? settings.aiModel : '';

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
          setError('αªÅαªç Provider αªòαºïαª¿αºï αª«αªíαºçαª▓ αª½αºçαª░αªñ αªªαºçαºƒαª¿αª┐αÑñ');
        }
      } catch (cause) {
        if (requestIdRef.current !== requestId) return;
        setModels([]);
        setError(cause instanceof Error ? cause.message : 'αª«αªíαºçαª▓ αª▓αª┐αª╕αºìαªƒ αª▓αºïαªí αªòαª░αª╛ αª»αª╛αºƒαª¿αª┐αÑñ');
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
      setEnabled(true);
      setSelectedProvider(settings.aiProvider);
    }
  }, [settings.aiProvider]);

  useEffect(() => {
    if (enabled && settings.localOmniRouteEnabled) {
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
    setModels([]);
    setError('');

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
    };
  }, [enabled, selectedProvider, settings.aiProvider, settings.aiBaseUrl, loadModelsFor]);

  const handleToggle = (next: boolean) => {
    requestIdRef.current += 1;
    routingVersionRef.current += 1;
    setEnabled(next);
    setKeyDraft('');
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
    }
  };

  const handleSelectProvider = (id: ExternalProviderId) => {
    if (id === selectedProvider) return;
    requestIdRef.current += 1;
    setSelectedProvider(id);
  };

  const handleSaveKey = async () => {
    const cleanKey = keyDraft.trim();
    if (!cleanKey) return;
    setSavingKey(true);
    setError('');
    try {
      await saveProviderApiKey(selectedProvider, cleanKey);
      setKeyConfigured(true);
      setKeyDraft('');
      if (baseUrl.trim()) {
        await loadModelsFor(selectedProvider, baseUrl, cleanKey);
      } else {
        setError('API Key αª╕αªéαª░αªòαºìαª╖αª┐αªñ αª╣αºƒαºçαª¢αºçαÑñ αª«αªíαºçαª▓ αª▓αºïαªí αªòαª░αªñαºç HTTPS Base URL αªªαª┐αª¿αÑñ');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'API Key αª╕αªéαª░αªòαºìαª╖αªú αªòαª░αª╛ αª»αª╛αºƒαª¿αª┐αÑñ');
    } finally {
      setSavingKey(false);
    }
  };

  const handleRemoveKey = async () => {
    requestIdRef.current += 1;
    try {
      await deleteProviderApiKey(selectedProvider);
      setKeyConfigured(false);
      setKeyDraft('');
      setModels([]);
      setError('');
      if (settings.aiProvider === selectedProvider) {
        updateSettings({
          aiProvider: 'server',
          aiBaseUrl: '',
          aiModel: DEFAULT_SERVER_MODEL,
        });
      }
      Alert.alert('αª«αºüαª¢αºç αª½αºçαª▓αª╛ αª╣αºƒαºçαª¢αºç', 'αªÅαªç Provider-αªÅαª░ API Key αª¿αª┐αª░αª╛αª¬αªªαºç αª╕αª░αª╛αª¿αºï αª╣αºƒαºçαª¢αºçαÑñ');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'API Key αª«αºüαª¢αªñαºç αª╕αª«αª╕αºìαª»αª╛ αª╣αºƒαºçαª¢αºçαÑñ');
    }
  };

  const handleRefreshModels = async () => {
    setError('');
    try {
      const storedKey = await getProviderApiKey(selectedProvider);
      if (!storedKey) {
        setKeyConfigured(false);
        setError('αª¬αºìαª░αªÑαª«αºç API Key αª╕αªéαª░αªòαºìαª╖αªú αªòαª░αºüαª¿αÑñ');
        return;
      }
      await loadModelsFor(selectedProvider, baseUrl, storedKey);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'αª«αªíαºçαª▓ αª▓αª┐αª╕αºìαªƒ αª▓αºïαªí αªòαª░αª╛ αª»αª╛αºƒαª¿αª┐αÑñ');
    }
  };

  const handleSelectModel = async (modelId: string) => {
    const routingVersion = routingVersionRef.current;
    try {
      const normalizedUrl = normalizeProviderBaseUrl(baseUrl);
      if (!modelsSource || modelsSource.providerId !== selectedProvider || modelsSource.baseUrl !== normalizedUrl) {
        throw new Error('URL বদলেছে—নতুন URL-এর মডেল লিস্ট লোড করে তারপর মডেল বাছুন।');
      }
      const storedKey = await getProviderApiKey(selectedProvider, normalizedUrl);
      if (routingVersionRef.current !== routingVersion) return;
      if (!storedKey) throw new Error('প্রথমে API Key সংরক্ষণ করুন।');
      updateSettings({
        aiProvider: selectedProvider,
        aiBaseUrl: normalizedUrl,
        aiModel: modelId,
        localOmniRouteEnabled: false,
      });
      setError('');
      Alert.alert('αª╕αªéαª░αªòαºìαª╖αª┐αªñ', 'αª¿αª┐αª░αºìαª¼αª╛αªÜαª┐αªñ αª«αªíαºçαª▓ αª╕αºçαªƒ αªòαª░αª╛ αª╣αºƒαºçαª¢αºçαÑñ');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Provider URL αª╕αªáαª┐αªò αª¿αºƒαÑñ');
    }
  };

  const handleSaveManualModel = async () => {
    try {
      const routingVersion = routingVersionRef.current;
      const cleanModel = manualModelId.trim();
      if (!cleanModel) throw new Error('Manual Model ID দিন।');
      if (isBannedProviderModelId(cleanModel)) throw new Error('এই মডেলটি অনুমোদিত নয়।');
      if (!isValidProviderModelId(cleanModel)) throw new Error('Model ID-এর ফরম্যাট সঠিক নয়।');
      const normalizedUrl = normalizeProviderBaseUrl(baseUrl);
      const urlAtSave = normalizedUrl;
      const storedKey = await getProviderApiKey(selectedProvider, urlAtSave);
      if (routingVersionRef.current !== routingVersion) return;
      if (normalizeProviderBaseUrl(baseUrl) !== urlAtSave) return;
      if (!storedKey) {
        setKeyConfigured(false);
        throw new Error('প্রথমে API Key সংরক্ষণ করুন।');
      }
      updateSettings({
        aiProvider: selectedProvider,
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
              ? 'αª¿αª┐αª£αºçαª░ API Key αªªαª┐αºƒαºç αª¬αºìαª░αºïαª¡αª╛αªçαªíαª╛αª░ αªô αª«αªíαºçαª▓ αª¼αºçαª¢αºç αª¿αª┐αª¿'
              : 'αª¼αª¿αºìαªº αªåαª¢αºç ΓÇö Badboy / Badboy007 αª¿αºÇαª░αª¼αºç αªÜαª▓αª¢αºç'}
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
                onChangeText={(value) => {
                  requestIdRef.current += 1;
                  routingVersionRef.current += 1;
                  setBaseUrl(value);
                  setManualModelId('');
                  setModels([]);
                  setModelsSource(null);
                  setLoadingModels(false);
                  setError('');
                }}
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
                    ? 'API Key αª╕αºçαª¡ αªåαª¢αºç ΓÇó αª¿αªñαºüαª¿ Key αªªαª┐αª▓αºç replace αª╣αª¼αºç'
                    : 'Paste your API key'
                }
                placeholderTextColor={colors.mutedForeground}
                style={[styles.keyInput, { color: colors.foreground }]}
              />
              <Feather name="lock" size={15} color={colors.primary} />
            </View>
            <Text style={[styles.hint, { color: keyConfigured ? colors.primary : colors.mutedForeground }]}>
              {keyConfigured
                ? 'API Key αª╢αºüαªºαºü αª½αºïαª¿αºçαª░ Secure Storage-αªÅ αª╕αªéαª░αªòαºìαª╖αª┐αªñ αªåαª¢αºçαÑñ'
                : 'API Key αª╢αºüαªºαºü αª½αºïαª¿αºçαª░ Secure Storage-αªÅ αª░αª╛αªûαª╛ αª╣αª¼αºç; αªòαºïαªÑαª╛αªô αª▓αªù αªòαª░αª╛ αª╣αºƒ αª¿αª╛αÑñ'}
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

          <View style={{ gap: 6 }}>
            <Text style={[styles.label, { color: colors.foreground }]}>Manual Model ID</Text>
            <TextInput
              accessibilityLabel="Manual Model ID"
              value={manualModelId}
              onChangeText={setManualModelId}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Type a valid model ID"
              placeholderTextColor={colors.mutedForeground}
              style={[styles.input, { borderColor: colors.border, color: colors.foreground }]}
            />
            <Pressable
              onPress={() => void handleSaveManualModel()}
              accessibilityRole="button"
              style={[styles.saveButton, { backgroundColor: colors.primary }]}
            >
              <Text style={{ color: colors.primaryForeground, fontWeight: '800', fontSize: 12 }}>Save Model ID</Text>
            </Pressable>
          </View>

          {error ? (
            <Text accessibilityRole="alert" style={[styles.errorText, { color: colors.destructive }]}>
              {error}
            </Text>
          ) : null}

          {keyConfigured || loadingModels || models.length > 0 ? (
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
                    αª«αªíαºçαª▓ αª▓αª┐αª╕αºìαªƒ αª▓αºïαªí αª╣αªÜαºìαª¢αºç...
                  </Text>
                </View>
              ) : models.length > 0 ? (
                <ScrollView
                  nestedScrollEnabled
                  style={[styles.modelList, { borderColor: colors.border }]}
                  contentContainerStyle={styles.modelListContent}
                >
                  {models.map((entry) => {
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
