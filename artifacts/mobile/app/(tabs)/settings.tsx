import { Feather } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useAssistant } from '@/context/AssistantContext';
import { useOwnerAuth } from '@/context/OwnerAuthContext';
import { VOICE_LANGUAGES, rememberVoiceForLanguage, selectVoiceForLanguage, speak, stopSpeaking } from '@/lib/assistant/voice';
import { disconnectGithubOAuth, getGithubOAuthConfig, getGithubOAuthStatus, startGithubOAuth, streamDeveloperAnalysis, streamReply } from '@/lib/assistant/api';
import {
  addDeveloperProjectMemory,
  deleteDeveloperProjectMemory,
  getAnalysisProjectNotes,
  listDeveloperProjectMemory,
  listDeveloperProjects,
  saveDeveloperProject,
  type DeveloperProjectMemoryRecord,
  type DeveloperProjectRecord,
} from '@/lib/assistant/developerData';
import { buildExpertReviewPrompt, inspectBadboyRepository, type RepositoryEvidence } from '@/lib/assistant/expertReview';
import { useColors } from '@/hooks/useColors';
import { ProviderManagerSection } from '@/components/ProviderManagerSection';
import { SettingsCategoryList, SETTINGS_CATEGORIES } from '@/components/settings/SettingsCategoryList';
import { SettingsHeader } from '@/components/settings/SettingsHeader';
import { SettingsAccountSection } from '@/components/settings/SettingsAccountSection';
import { SettingsAiSection } from '@/components/settings/SettingsAiSection';
import { SettingsAppearanceSection } from '@/components/settings/SettingsAppearanceSection';
import { SettingsDeveloperSection } from '@/components/settings/SettingsDeveloperSection';
import { SettingsJarvisSection } from '@/components/settings/SettingsJarvisSection';
import { SettingsManagementSection } from '@/components/settings/SettingsManagementSection';
import { SettingsPrivacySection } from '@/components/settings/SettingsPrivacySection';
import { SettingsVoiceSection } from '@/components/settings/SettingsVoiceSection';
import { SettingsTelegramSection } from '@/components/settings/SettingsTelegramSection';
import {
  canDrawFloatingAssistant,
  clearScreenMonitoringCaptures,
  getScreenMonitoringStatus,
  openFloatingAssistantPermissionSettings,
  readScreenMonitoringCaptures,
  startFloatingAssistant,
  startScreenMonitoring,
  stopFloatingAssistant,
  stopScreenMonitoring,
  isScreenAwarenessEnabled,
  openScreenAwarenessSettings,
} from '@/lib/assistant/jarvis';
import {
  buildMonitoringContextTextDetailed,
  type ScreenMonitoringStatus,
} from '@/lib/assistant/screenMonitoringCore';
import {
  listJarvisRoutineConfigs,
  saveDeadlineThresholdRoutine,
  saveMorningBriefingRoutine,
} from '@/lib/assistant/jarvisRoutinesClient';
import type { JarvisBriefingSettings, JarvisRoutineSettings } from '@/components/settings/SettingsJarvisSection';

import {
  bindTelegramOwnerChat,
  checkTelegramMessages,
  connectTelegramBot,
  disconnectTelegramBot,
  getTelegramOwnerChatId,
  hasTelegramBot,
  parseTelegramOwnerCommand,
  sendTelegramMessage,
} from '@/lib/assistant/telegram';
import {
  AgentExecutionResult,
  DevPlan,
  ModuleCategory,
  PRResult,
  PluginItem,
  ProjectBrain,
  QAResult,
  previewGitHubChanges,
  executeAgentTask,
  generateDevelopmentPlan,
  getGitHubToken,
  getPluginRegistryStatus,
  getProjectBrainSummary,
  removeGitHubToken,
  runAutoQASuite,
  saveGitHubToken,
} from '@/lib/assistant/developer';
import { resolveDeveloperEngine } from '@/lib/assistant/developerEngine';
import type { DeveloperEngineMode } from '@/lib/assistant/types';
import { openAllowedApp, openCalendarDraft, openDeviceSettings, scheduleLocalReminder, type AllowedAppId, type DeviceSettingsId } from '@/lib/assistant/deviceControl';

const ROADMAP_ITEMS = [
  ['webDevelopment', 'Web Development', 'ওয়েব অ্যাপ, API ও Cloudflare উন্নয়ন'],
  ['appDevelopment', 'App Development', 'Android / iOS অ্যাপ ও APK workflow'],
  ['selfDevelopment', 'Self Development', 'Badboy-এর নিজের সক্ষমতা উন্নয়ন'],
  ['autonomousAgent', 'Autonomous Task Manager', 'অনুমোদিত কাজ পরিকল্পনা ও ধাপে ধাপে সম্পাদন'],
  ['projectBrain', 'Project Brain', 'প্রজেক্ট ফাইল, আর্কিটেকচার ও সিদ্ধান্তের জ্ঞানভান্ডার'],
  ['autoQA', 'Auto QA & Testing', 'স্বয়ংক্রিয় পরীক্ষা, bug detection ও validation'],
  ['pluginMarketplace', 'Plugin Marketplace', 'নতুন টুল ও external app সংযোগ'],
  ['providerManager', 'AI Provider Manager', 'একাধিক AI provider, model ও fallback নিয়ন্ত্রণ'],
  ['automationHub', 'Automation Hub', 'রিমাইন্ডার, সময়সূচি ও recurring workflow'],
  ['releaseRecovery', 'Release & Recovery', 'Preview, release, rollback ও recovery workflow'],
  ['integrations', 'App Integrations', 'Telegram এবং ভবিষ্যতের app integrations'],
  ['localMemoryControls', 'Advanced Memory', 'মেমোরি review, edit, export ও delete controls'],
] as const;

interface LocalTelegramMessage {
  id: number;
  chatId: number;
  sender: string;
  text: string;
  date: number;
}

export default function SettingsScreen() {
  const colors = useColors();
  const router = useRouter();
  const routeParams = useLocalSearchParams<{ section?: string | string[] }>();
  const insets = useSafeAreaInsets();
  const { settings, updateSettings, clearChat, expertReviewDraft, clearExpertReviewDraft } = useAssistant();
  const { authenticated, signOut } = useOwnerAuth();
  const [personalityDraft, setPersonalityDraft] = useState(settings.personality);
  const [botTokenDraft, setBotTokenDraft] = useState('');
  const [telegramConnected, setTelegramConnected] = useState(false);
  const [telegramOwnerChatId, setTelegramOwnerChatId] = useState<number | null>(null);
  const [botUsername, setBotUsername] = useState('');
  const [telegramMessage, setTelegramMessage] = useState('');
  const [telegramItems, setTelegramItems] = useState<LocalTelegramMessage[]>([]);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [telegramError, setTelegramError] = useState<string | null>(null);
  const [languageSearch, setLanguageSearch] = useState('');
  const [reminderTitle, setReminderTitle] = useState('');
  const [reminderBody, setReminderBody] = useState('');
  const [reminderAt, setReminderAt] = useState('');
  const [deviceActionBusy, setDeviceActionBusy] = useState(false);
  const [deviceActionError, setDeviceActionError] = useState<string | null>(null);
  const [screenAwarenessEnabled, setScreenAwarenessEnabled] = useState(isScreenAwarenessEnabled);
  const [jarvisRoutineSettings, setJarvisRoutineSettings] = useState<JarvisRoutineSettings | null>(null);
  const [routinesBusy, setRoutinesBusy] = useState(false);
  const [routinesError, setRoutinesError] = useState<string | null>(null);

  const loadJarvisRoutines = async () => {
    try {
      const rows = await listJarvisRoutineConfigs();
      const briefingRow = rows.find((row) => row.kind === 'morning_briefing' || row.kind === 'briefing');
      const thresholdRow = rows.find((row) => row.kind === 'deadline_threshold');
      const hour = typeof briefingRow?.config.hour === 'number' ? briefingRow.config.hour : 8;
      const minute = typeof briefingRow?.config.minute === 'number' ? briefingRow.config.minute : 0;
      const timezone = typeof briefingRow?.config.timezone === 'string' ? briefingRow.config.timezone : 'Asia/Kolkata';
      const deadlineHours = typeof thresholdRow?.config.hours === 'number'
        ? thresholdRow.config.hours
        : typeof briefingRow?.config.deadlineHours === 'number'
          ? briefingRow.config.deadlineHours
          : 24;
      setJarvisRoutineSettings({
        briefing: {
          enabled: briefingRow ? briefingRow.active : true,
          hour,
          minute,
          timezone,
        },
        deadlineHours,
      });
      setRoutinesError(null);
    } catch {
      setJarvisRoutineSettings(null);
    }
  };

  useEffect(() => {
    if (!authenticated) return;
    void loadJarvisRoutines();
  }, [authenticated]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    // Both Jarvis permissions are granted in system Settings; refresh them
    // when the user returns to the app so the section never shows stale state.
    const refreshJarvisPermissions = () => {
      setScreenAwarenessEnabled(isScreenAwarenessEnabled());
      setOverlayPermissionGranted(canDrawFloatingAssistant());
      setMonitoringStatus(getScreenMonitoringStatus());
    };
    refreshJarvisPermissions();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshJarvisPermissions();
    });
    return () => subscription.remove();
  }, []);

  // Agent Execution System States
  const [agentPrompt, setAgentPrompt] = useState('');
  const [agentResult, setAgentResult] = useState<AgentExecutionResult | null>(null);
  const [agentBusy, setAgentBusy] = useState(false);

  // Developer Control Center States
  const [activeDevTab, setActiveDevTab] = useState<ModuleCategory>('self');
  const [githubToken, setGithubToken] = useState('');
  const [githubTokenDraft, setGithubTokenDraft] = useState('');
  const [featureRequestInput, setFeatureRequestInput] = useState('');
  const [currentPlan, setCurrentPlan] = useState<DevPlan | null>(null);
  const [devBusy, setDevBusy] = useState(false);
  const [prResult, setPrResult] = useState<PRResult | null>(null);
  const [devError, setDevError] = useState<string | null>(null);

  // Brain & QA Inspection
  const [projectBrain, setProjectBrain] = useState<ProjectBrain | null>(null);
  const [qaResult, setQaResult] = useState<QAResult | null>(null);
  const [plugins, setPlugins] = useState<PluginItem[]>([]);
  const [expertReviewInput, setExpertReviewInput] = useState('');
  const [expertReviewReport, setExpertReviewReport] = useState('');
  const [expertReviewEvidence, setExpertReviewEvidence] = useState<RepositoryEvidence | null>(null);
  const [expertReviewBusy, setExpertReviewBusy] = useState(false);
  const [expertReviewError, setExpertReviewError] = useState<string | null>(null);
  const [developerAnalysisPrompt, setDeveloperAnalysisPrompt] = useState('');
  const [developerAnalysisReport, setDeveloperAnalysisReport] = useState('');
  const [developerAnalysisError, setDeveloperAnalysisError] = useState<string | null>(null);
  const [developerAnalysisBusy, setDeveloperAnalysisBusy] = useState(false);
  const [developerAnalysisEngine, setDeveloperAnalysisEngine] = useState('');
  const [developerAnalysisFallback, setDeveloperAnalysisFallback] = useState('');
  const [developerProjects, setDeveloperProjects] = useState<DeveloperProjectRecord[]>([]);
  const [selectedDeveloperProjectId, setSelectedDeveloperProjectId] = useState('');
  const [developerMemories, setDeveloperMemories] = useState<DeveloperProjectMemoryRecord[]>([]);
  const [developerMemoryDraft, setDeveloperMemoryDraft] = useState('');
  const [developerDataBusy, setDeveloperDataBusy] = useState(false);
  const [developerDataError, setDeveloperDataError] = useState<string | null>(null);

  const refreshDeveloperProjects = async () => {
    try {
      const projects = await listDeveloperProjects();
      setDeveloperProjects(projects);
      if (!selectedDeveloperProjectId && projects[0]) {
        setSelectedDeveloperProjectId(projects[0].project_id);
      }
    } catch (cause) {
      setDeveloperDataError(cause instanceof Error ? cause.message : 'Project তালিকা লোড করা যায়নি।');
    }
  };

  const handleSaveProjectBrain = async () => {
    if (!projectBrain || developerDataBusy) return;
    setDeveloperDataBusy(true);
    setDeveloperDataError(null);
    try {
      const project = await saveDeveloperProject({
        projectKey: 'badboy-main',
        name: projectBrain.name,
        summary: [
          projectBrain.architecture,
          ...projectBrain.frameworks,
          ...projectBrain.apiEndpoints,
          ...projectBrain.knownLimitations,
        ].join('\n').slice(0, 4000),
      });
      setSelectedDeveloperProjectId(project.projectId);
      await refreshDeveloperProjects();
    } catch (cause) {
      setDeveloperDataError(cause instanceof Error ? cause.message : 'Project Brain D1-এ সংরক্ষণ করা যায়নি।');
    } finally {
      setDeveloperDataBusy(false);
    }
  };

  const handleAddDeveloperMemory = async () => {
    if (!selectedDeveloperProjectId || !developerMemoryDraft.trim() || developerDataBusy) return;
    setDeveloperDataBusy(true);
    setDeveloperDataError(null);
    try {
      await addDeveloperProjectMemory({
        projectId: selectedDeveloperProjectId,
        category: 'project-note',
        content: developerMemoryDraft.trim(),
        source: 'owner',
        privacyLevel: 'private',
      });
      setDeveloperMemoryDraft('');
      setDeveloperMemories(await listDeveloperProjectMemory(selectedDeveloperProjectId));
    } catch (cause) {
      setDeveloperDataError(cause instanceof Error ? cause.message : 'Private project memory সংরক্ষণ করা যায়নি।');
    } finally {
      setDeveloperDataBusy(false);
    }
  };

  const handleDeleteDeveloperMemory = async (memoryId: string) => {
    if (developerDataBusy) return;
    setDeveloperDataBusy(true);
    setDeveloperDataError(null);
    try {
      await deleteDeveloperProjectMemory(memoryId);
      setDeveloperMemories((previous) => previous.filter((item) => item.memory_id !== memoryId));
    } catch (cause) {
      setDeveloperDataError(cause instanceof Error ? cause.message : 'Project memory মুছে ফেলা যায়নি।');
    } finally {
      setDeveloperDataBusy(false);
    }
  };

  useEffect(() => {
    let active = true;
    hasTelegramBot().then((connected) => {
      if (active) setTelegramConnected(connected);
    }).catch(() => {
      if (active) setTelegramError('ফোনের নিরাপদ স্টোরেজ পরীক্ষা করা যায়নি।');
    });

    getTelegramOwnerChatId().then((chatId) => {
      if (active) setTelegramOwnerChatId(chatId);
    }).catch(() => {
      if (active) setTelegramError('Telegram owner chat যাচাই করা যায়নি।');
    });

    getGitHubToken().then((token) => {
      if (active && token) {
        setGithubToken(token);
      }
    }).catch(() => {
      // Ignore fallback
    });

    // Optional OAuth connection (alternative to PAT): only surface its UI
    // when the server has OAuth configured; failures leave PAT flow alone.
    getGithubOAuthConfig().then(async (config) => {
      if (!active || !config.enabled) return;
      setGithubOAuthEnabled(true);
      const status = await getGithubOAuthStatus().catch(() => null);
      if (active && status?.connected) {
        setGithubConnectedLogin(status.login ?? null);
      }
    }).catch(() => {
      // OAuth discovery is optional; PAT flow remains available.
    });

    setProjectBrain(getProjectBrainSummary());
    setQaResult(runAutoQASuite());
    setPlugins(getPluginRegistryStatus());
    void listDeveloperProjects().then((projects) => {
      if (active) {
        setDeveloperProjects(projects);
        if (projects[0]) setSelectedDeveloperProjectId((current) => current || projects[0].project_id);
      }
    }).catch(() => {});

    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!selectedDeveloperProjectId) return;
    let active = true;
    listDeveloperProjectMemory(selectedDeveloperProjectId)
      .then((memories) => { if (active) setDeveloperMemories(memories); })
      .catch((cause) => { if (active) setDeveloperDataError(cause instanceof Error ? cause.message : 'Project memory লোড করা যায়নি।'); });
    return () => { active = false; };
  }, [selectedDeveloperProjectId]);

  useEffect(() => {
    if (expertReviewDraft.trim()) {
      setExpertReviewInput(expertReviewDraft);
      setExpertReviewReport('');
      clearExpertReviewDraft();
    }
  }, [expertReviewDraft, clearExpertReviewDraft]);

  const handleExpertReview = async () => {
    const pasted = expertReviewInput.trim();
    if (!pasted || expertReviewBusy || !settings.onlineAI) return;
    setExpertReviewBusy(true);
    setExpertReviewError(null);
    setExpertReviewReport('');
    try {
      const evidence = await inspectBadboyRepository();
      setExpertReviewEvidence(evidence);
      const summary = JSON.stringify(getProjectBrainSummary(), null, 2);
      const prompt = buildExpertReviewPrompt(pasted, evidence, summary);
      let report = '';
      await streamReply(prompt, settings, (chunk) => {
        report += chunk;
        setExpertReviewReport(report);
      });
      if (!report.trim()) throw new Error('বিশ্লেষণ থেকে কোনো রিপোর্ট পাওয়া যায়নি।');
    } catch (cause) {
      setExpertReviewError(cause instanceof Error ? cause.message : 'Expert Review সম্পন্ন করা যায়নি।');
    } finally {
      setExpertReviewBusy(false);
    }
  };

  const handleDeveloperAnalysis = async (engineOverride?: DeveloperEngineMode) => {
    const prompt = developerAnalysisPrompt.trim();
    if (!prompt || developerAnalysisBusy || !settings.onlineAI) return;

    const requestedEngine = engineOverride ?? settings.developerEngine;
    // Developer mode has exactly one engine: Badboy Native. Legacy
    // copilot/auto selections resolve to native inside resolveDeveloperEngine.
    const resolution = resolveDeveloperEngine(requestedEngine, false);
    setDeveloperAnalysisError(null);
    setDeveloperAnalysisReport('');
    setDeveloperAnalysisFallback(resolution.reason ?? '');
    setDeveloperAnalysisEngine(
      resolution.status === 'unavailable'
        ? 'GitHub Copilot SDK · not configured'
        : resolution.activeEngine === 'native'
          ? 'Badboy Native'
          : 'GitHub Copilot SDK',
    );

    if (resolution.status === 'unavailable') {
      setDeveloperAnalysisError(resolution.reason ?? 'Copilot SDK runtime এখনো প্রস্তুত নয়।');
      return;
    }

    setDeveloperAnalysisBusy(true);
    try {
      const brain = getProjectBrainSummary();
      const projectMemories = selectedDeveloperProjectId
        ? await listDeveloperProjectMemory(selectedDeveloperProjectId)
        : [];
      const analysisContext = {
        ...brain,
        developerAgentProjectId: selectedDeveloperProjectId || null,
        privateProjectNotes: getAnalysisProjectNotes(projectMemories),
      };
      let report = '';
      await streamDeveloperAnalysis(
        prompt,
        JSON.stringify(analysisContext, null, 2),
        requestedEngine,
        (chunk) => {
          report += chunk;
          setDeveloperAnalysisReport(report);
        },
      );
      if (!report.trim()) throw new Error('বিশ্লেষণ থেকে কোনো রিপোর্ট পাওয়া যায়নি।');
    } catch (cause) {
      setDeveloperAnalysisError(
        cause instanceof Error ? cause.message : 'Developer Agent analysis সম্পন্ন করা যায়নি।',
      );
    } finally {
      setDeveloperAnalysisBusy(false);
    }
  };

  const handleShareExpertReport = async () => {
    if (!expertReviewReport.trim()) return;
    try {
      await Share.share({ title: 'Badboy Expert Review', message: expertReviewReport });
    } catch {
      setExpertReviewError('রিপোর্ট শেয়ার করা যায়নি।');
    }
  };

  const handleRunAgentTask = async (overridePrompt?: string, userConfirmed: boolean = false) => {
    const prompt = (overridePrompt || agentPrompt).trim();
    if (!prompt || agentBusy) return;
    setAgentBusy(true);
    try {
      const res = await executeAgentTask(prompt, settings.onlineAI, userConfirmed);
      const failAction = (message: string) => {
        setAgentResult({
          ...res,
          state: 'failed',
          summary: message,
          logs: [...res.logs, message],
          outputData: undefined,
        });
      };

      if (res.state === 'completed' && res.outputData?.action) {
        const action = res.outputData.action;
        if (action === 'open_youtube_search' || action === 'open_youtube') {
          const query = encodeURIComponent(String(res.outputData.query || prompt));
          try {
            await Linking.openURL('https://www.youtube.com/results?search_query=' + query);
          } catch {
            failAction('YouTube search link could not be opened. No successful launch is being reported.');
            return;
          }
        } else if (action === 'open_allowed_app') {
          const appId = res.outputData.appId;
          const allowedApps = ['youtube', 'chrome', 'gmail', 'maps', 'whatsapp', 'telegram'];
          if (typeof appId !== 'string' || !allowedApps.includes(appId)) {
            failAction('The requested app is not in the verified Android allowlist.');
            return;
          }
          const opened = await openAllowedApp(appId as AllowedAppId);
          if (!opened) {
            failAction('Android could not open the requested app. Check whether it is installed.');
            return;
          }
        } else if (action === 'open_device_settings') {
          const settingId = res.outputData.settingId;
          const allowedSettings = ['wifi', 'bluetooth', 'sound', 'app', 'notifications', 'battery'];
          if (typeof settingId !== 'string' || !allowedSettings.includes(settingId)) {
            failAction('The requested Android Settings screen is not in the verified allowlist.');
            return;
          }
          const opened = await openDeviceSettings(settingId as DeviceSettingsId);
          if (!opened) {
            failAction('Android could not open the requested Settings screen.');
            return;
          }
        } else {
          failAction('No verified UI handler exists for this agent action. No action was performed.');
          return;
        }
      }

      setAgentResult(res);
    } catch (cause) {
      setAgentResult(null);
      Alert.alert(
        'Agent task failed',
        cause instanceof Error ? cause.message : 'The action failed. No successful completion is being reported.',
      );
    } finally {
      setAgentBusy(false);
    }
  };

  const handleSaveGithubToken = async () => {
    const val = githubTokenDraft.trim();
    if (!val) return;
    await saveGitHubToken(val);
    setGithubToken(val);
    setGithubTokenDraft('');
    Alert.alert('সংরক্ষিত', 'GitHub Personal Access Token সফলভাবে সংরক্ষণ করা হয়েছে।');
  };

  const handleRemoveGithubToken = async () => {
    await removeGitHubToken();
    setGithubToken('');
    Alert.alert('মুছে ফেলা হয়েছে', 'GitHub টোকেন সরিয়ে ফেলা হয়েছে।');
  };

  const handleConnectGithub = async () => {
    try {
      const { authorizeUrl } = await startGithubOAuth();
      // Dynamic import: a top-level expo-web-browser import breaks the Node
      // test runner (expo-modules-core logger references the RN __DEV__ global).
      const WebBrowser = await import('expo-web-browser').catch(() => null);
      if (!WebBrowser) throw new Error('Browser খোলা যায়নি। আবার চেষ্টা করুন।');
      await WebBrowser.openBrowserAsync(authorizeUrl);
      const status = await getGithubOAuthStatus().catch(() => null);
      if (status?.connected) {
        setGithubConnectedLogin(status.login ?? null);
        setDevError(null);
      } else {
        setDevError('GitHub connect সম্পন্ন হয়নি। Browser থেকে approve করে ফিরে আসুন।');
      }
    } catch (cause) {
      setDevError(cause instanceof Error ? cause.message : 'GitHub connect শুরু করা যায়নি।');
    }
  };

  const handleDisconnectGithub = async () => {
    try {
      await disconnectGithubOAuth();
      setGithubConnectedLogin(null);
    } catch (cause) {
      setDevError(cause instanceof Error ? cause.message : 'GitHub disconnect করা যায়নি।');
    }
  };

  const handleCreatePlan = () => {
    const prompt = featureRequestInput.trim();
    if (!prompt) return;
    setDevError(null);
    setPrResult(null);
    const plan = generateDevelopmentPlan(prompt);
    setCurrentPlan(plan);
    setActiveDevTab(plan.category);
  };

  const handleExecutePlanAndPR = async () => {
    if (!currentPlan) return;
    if (!githubToken) {
      setDevError('GitHub Personal Access Token প্রয়োজন। নিচে আপনার PAT সেভ করুন।');
      return;
    }

    Alert.alert(
      'GitHub read-only preview তৈরি করবেন?',
      `Repository: shomratofficial007-spec/Badboy-VS-Versel-Ai\nBase branch: main\nFiles: ${currentPlan.filesToModify.length}\n\nএখন শুধু GET/read preview হবে। কোনো branch, file, commit বা Pull Request তৈরি হবে না।`,
      [
        { text: 'বাতিল', style: 'cancel' },
        {
          text: 'Preview দেখুন',
          onPress: async () => {
            setDevBusy(true);
            setDevError(null);
            setPrResult(null);
            try {
              const preview = await previewGitHubChanges({
                githubToken,
                paths: currentPlan.filesToModify,
              });
              if (!preview.success || !preview.baseSha) {
                throw new Error(preview.error || 'GitHub preview তৈরি করা যায়নি।');
              }
              const summary = preview.files.map((file) =>
                `${file.exists ? 'EXISTS' : 'NEW'}  ${file.path}${file.content ? ` (${file.content.length} chars)` : ''}`,
              );
              const previewLog = [
                `Read-only preview SHA: ${preview.baseSha}`,
                ...summary,
                'No repository writes were performed.',
              ];
              setPrResult({
                success: false,
                summary: 'Read-only preview সম্পন্ন; কোনো PR বা file write করা হয়নি।',
                logs: previewLog,
                error: 'পরবর্তী write ধাপে যেতে হলে exact code diff review, explicit owner approval এবং একই base SHA পুনরায় যাচাই আবশ্যক।',
              });
              Alert.alert(
                'GitHub preview সম্পন্ন',
                `Base SHA: ${preview.baseSha.slice(0, 12)}\n\n${summary.join('\n')}\n\nকোনো branch, file বা PR তৈরি হয়নি।`,
              );
            } catch (err) {
              setDevError(err instanceof Error ? err.message : 'GitHub preview ব্যর্থ হয়েছে।');
            } finally {
              setDevBusy(false);
            }
          },
        },
      ],
    );
  };

  const connectBot = () => {
    const token = botTokenDraft.trim();
    if (!token || telegramBusy) return;
    Alert.alert(
      'Telegram bot সংযোগ করবেন?',
      'Bot token ফোনের Secure Storage-এ থাকবে এবং সংযোগ যাচাই করতে সরাসরি Telegram-এ পাঠানো হবে। আপনার চ্যাট বার্তা এই অ্যাপের সার্ভারে যাবে না।',
      [
        { text: 'বাতিল', style: 'cancel' },
        {
          text: 'সংযোগ করুন',
          onPress: () => {
            setTelegramBusy(true);
            setTelegramError(null);
            void connectTelegramBot(token)
              .then((bot) => {
                setTelegramConnected(true);
                setBotUsername(bot.username);
                setBotTokenDraft('');
              })
              .catch((cause) => setTelegramError(cause instanceof Error ? cause.message : 'Bot সংযোগ করা যায়নি।'))
              .finally(() => setTelegramBusy(false));
          },
        },
      ],
    );
  };

  const disconnectBot = () => {
    Alert.alert(
      'Telegram সংযোগ বিচ্ছিন্ন করবেন?',
      'এই ফোনে রাখা bot token মুছে যাবে।',
      [
        { text: 'বাতিল', style: 'cancel' },
        {
          text: 'বিচ্ছিন্ন করুন',
          style: 'destructive',
          onPress: () => {
            void disconnectTelegramBot().then(() => {
              setTelegramConnected(false);
              setTelegramOwnerChatId(null);
              setBotUsername('');
              setTelegramItems([]);
            }).catch(() => setTelegramError('Bot token মুছতে সমস্যা হয়েছে।'));
          },
        },
      ],
    );
  };

  const refreshTelegram = async () => {
    setTelegramBusy(true);
    setTelegramError(null);
    try {
      const messages = await checkTelegramMessages();
      if (messages.length) setTelegramItems((previous) => [...messages, ...previous].slice(0, 12));
      else setTelegramError('নতুন বার্তা নেই। Bot-এ /start পাঠিয়ে আবার দেখুন।');
    } catch (cause) {
      setTelegramError(cause instanceof Error ? cause.message : 'Telegram inbox খোলা যায়নি।');
    } finally {
      setTelegramBusy(false);
    }
  };

  const handleBindTelegramOwnerChat = async (item: LocalTelegramMessage) => {
    if (telegramBusy || telegramOwnerChatId !== null) return;
    Alert.alert(
      'এই Telegram chat-কে Owner হিসেবে bind করবেন?',
      `Chat ID: ${item.chatId}\nSender: ${item.sender}\n\nশুধু এই private chat থেকে আসা অনুমোদিত command-ই Badboy গ্রহণ করবে।`,
      [
        { text: 'বাতিল', style: 'cancel' },
        {
          text: 'Owner chat bind',
          onPress: () => {
            setTelegramBusy(true);
            void bindTelegramOwnerChat(item.chatId)
              .then(() => setTelegramOwnerChatId(item.chatId))
              .catch((cause) => setTelegramError(cause instanceof Error ? cause.message : 'Owner chat bind করা যায়নি।'))
              .finally(() => setTelegramBusy(false));
          },
        },
      ],
    );
  };

  const handleApproveTelegramCommand = (item: LocalTelegramMessage) => {
    if (telegramOwnerChatId !== item.chatId || telegramBusy) return;
    const command = parseTelegramOwnerCommand(item.text);
    if (!command) {
      setTelegramError('এই Telegram command অনুমোদিত নয়। /badboy ask অথবা /badboy youtube ব্যবহার করুন।');
      return;
    }
    const description = command.kind === 'ask'
      ? `AI উত্তর তৈরি করে আপনার bound Telegram chat-এ পাঠাবে:\n${command.prompt}`
      : `YouTube search খুলবে:\n${command.query}`;
    Alert.alert('Telegram request অনুমোদন করবেন?', description, [
      { text: 'বাতিল', style: 'cancel' },
      {
        text: 'অনুমোদন করুন',
        onPress: () => {
          setTelegramBusy(true);
          setTelegramError(null);
          void (async () => {
            if (command.kind === 'ask') {
              if (!settings.onlineAI) throw new Error('AI উত্তর তৈরির জন্য Online AI চালু করুন।');
              let answer = '';
              await streamReply(command.prompt, settings, (chunk) => { answer += chunk; });
              if (!answer.trim()) throw new Error('AI থেকে কোনো উত্তর পাওয়া যায়নি।');
              await sendTelegramMessage(answer.slice(0, 3500));
            } else {
              const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(command.query)}`;
              await Linking.openURL(url);
              await sendTelegramMessage(`YouTube search খোলা হয়েছে: ${command.query}`);
            }
          })().catch((cause) => {
            setTelegramError(cause instanceof Error ? cause.message : 'Telegram request সম্পন্ন হয়নি।');
          }).finally(() => setTelegramBusy(false));
        },
      },
    ]);
  };

  const sendTelegram = () => {
    const text = telegramMessage.trim();
    if (!text || telegramBusy) return;
    Alert.alert(
      'Telegram-এ পাঠাবেন?',
      'এই বার্তাটি শুধু আপনার স্পষ্টভাবে bind করা Owner chat-এ পাঠানো হবে।',
      [
        { text: 'বাতিল', style: 'cancel' },
        {
          text: 'পাঠান',
          onPress: () => {
            setTelegramBusy(true);
            setTelegramError(null);
            void sendTelegramMessage(text)
              .then(() => setTelegramMessage(''))
              .catch((cause) => setTelegramError(cause instanceof Error ? cause.message : 'বার্তা পাঠানো যায়নি।'))
              .finally(() => setTelegramBusy(false));
          },
        },
      ],
    );
  };

  const handleScheduleReminder = async () => {
    if (!reminderTitle.trim() || !reminderAt.trim() || deviceActionBusy) return;
    const at = new Date(reminderAt);
    if (!Number.isFinite(at.getTime())) {
      setDeviceActionError('তারিখ ও সময় YYYY-MM-DDTHH:mm ফরম্যাটে দিন।');
      return;
    }
    setDeviceActionBusy(true);
    setDeviceActionError(null);
    try {
      const result = await scheduleLocalReminder({ title: reminderTitle, body: reminderBody, at });
      setReminderTitle('');
      setReminderBody('');
      setReminderAt('');
      Alert.alert('Reminder সংরক্ষিত', `ফোনে reminder সেট হয়েছে। Android battery saver-এর কারণে notification কিছুটা দেরিতে আসতে পারে।\n\n${new Date(result.scheduledAt).toLocaleString()}`);
    } catch (cause) {
      setDeviceActionError(cause instanceof Error ? cause.message : 'Reminder সেট করা যায়নি।');
    } finally {
      setDeviceActionBusy(false);
    }
  };

  const handleCalendarDraft = async () => {
    if (!reminderTitle.trim() || !reminderAt.trim() || deviceActionBusy) return;
    const start = new Date(reminderAt);
    if (!Number.isFinite(start.getTime())) {
      setDeviceActionError('Calendar-এর তারিখ ও সময় YYYY-MM-DDTHH:mm ফরম্যাটে দিন।');
      return;
    }
    setDeviceActionBusy(true);
    setDeviceActionError(null);
    try {
      await openCalendarDraft({ title: reminderTitle, start, end: new Date(start.getTime() + 60 * 60 * 1000) });
    } catch (cause) {
      setDeviceActionError(cause instanceof Error ? cause.message : 'Calendar খোলা যায়নি।');
    } finally {
      setDeviceActionBusy(false);
    }
  };

  const runDeviceAction = async (action: () => Promise<boolean>, successMessage: string) => {
    if (deviceActionBusy) return;
    setDeviceActionBusy(true);
    setDeviceActionError(null);
    try {
      await action();
      Alert.alert('সম্পন্ন', successMessage);
    } catch (cause) {
      setDeviceActionError(cause instanceof Error ? cause.message : 'Device action সম্পন্ন করা যায়নি।');
    } finally {
      setDeviceActionBusy(false);
    }
  };

  const requestOwnerReauthentication = () => {
    Alert.alert('Owner Token Management', 'বর্তমান Owner Token দেখানো হবে না। নতুন Token দিতে চাইলে বর্তমান session নিরাপদে শেষ করে Owner Login-এ ফিরে যাও।', [
      { text: 'বাতিল', style: 'cancel' },
      { text: 'Replace Token', style: 'destructive', onPress: () => {
        void signOut().catch((cause) => Alert.alert('Sign Out ব্যর্থ', cause instanceof Error ? cause.message : 'Owner Token SecureStore থেকে সরানো যায়নি।'));
      } },
    ]);
  };
  const openOwnerPanel = () => {
    Alert.alert('Owner Panel', 'Owner session: ' + (authenticated ? 'Authenticated' : 'Not authenticated') + '. Owner Token-এর value কখনো এই screen-এ দেখানো হয় না।', [
      { text: 'Manage Owner Token', onPress: requestOwnerReauthentication },
      { text: 'বন্ধ করুন', style: 'cancel' },
    ]);
  };
  const openExternalLink = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch (cause) {
      Alert.alert('লিংক খোলা যায়নি', cause instanceof Error ? cause.message : 'আবার চেষ্টা করুন।');
    }
  };

  const openLoginSecurity = () => {
    Alert.alert('Login Security', 'Owner Login বাধ্যতামূলক। Token Android SecureStore/Keystore-এ রাখা হয় এবং third-party AI Provider-এ পাঠানো হয় না। Security বন্ধ করার কোনো option নেই।', [
      { text: 'Re-authenticate', style: 'destructive', onPress: requestOwnerReauthentication },
      { text: 'বন্ধ করুন', style: 'cancel' },
    ]);
  };

  const handleStartBubble = async () => {
    try {
      if (Platform.OS !== 'android') {
        Alert.alert('Android only', 'Floating assistant শুধু Android-এ পাওয়া যায়।');
        return;
      }
      if (!canDrawFloatingAssistant()) {
        Alert.alert(
          'Permission প্রয়োজন',
          'Bubble দেখানোর জন্য "Display over other apps" permission দরকার। Settings থেকে চালু করে ফিরে এসে আবার Start Bubble চাপো।',
          [
            {
              text: 'Settings খুলুন',
              onPress: () => {
                void openFloatingAssistantPermissionSettings().catch((cause) => {
                  Alert.alert('Settings খোলা যায়নি', cause instanceof Error ? cause.message : 'Unknown error');
                });
              },
            },
            { text: 'বাতিল', style: 'cancel' },
          ],
        );
        return;
      }
      await startFloatingAssistant();
      await updateSettings({ floatingAssistantEnabled: true });
    } catch (cause) {
      Alert.alert('Bubble চালু ব্যর্থ', cause instanceof Error ? cause.message : 'Unknown error');
    }
  };

  const handleStartMonitoring = async () => {
    try {
      await startScreenMonitoring(monitoringIntervalSec, monitoringDurationMin);
      setMonitoringStatus(getScreenMonitoringStatus());
      Alert.alert('Screen Monitoring চালু', `আগামী ${monitoringDurationMin} মিনিট ধরে প্রতি ${monitoringIntervalSec >= 60 ? `${monitoringIntervalSec / 60} মিনিটে` : `${monitoringIntervalSec} সেকেন্ডে`} স্ক্রিনের লেখা phone-এ জমা হবে। সময় শেষ হলে নিজে বন্ধ হয়ে যাবে।`);
    } catch (cause) {
      Alert.alert(
        'Screen Monitoring শুরু হয়নি',
        cause instanceof Error ? cause.message : 'Unknown error',
        [
          {
            text: 'Settings খুলুন',
            onPress: () => {
              void openScreenAwarenessSettings().catch(() => undefined);
            },
          },
          { text: 'বাতিল', style: 'cancel' },
        ],
      );
    }
  };

  const handleStopMonitoring = async () => {
    try {
      await stopScreenMonitoring();
    } catch (cause) {
      Alert.alert('Monitoring বন্ধ করা যায়নি', cause instanceof Error ? cause.message : 'Unknown error');
    } finally {
      setMonitoringStatus(getScreenMonitoringStatus());
    }
  };

  const handleSendMonitoringCaptures = async () => {
    try {
      const captures = await readScreenMonitoringCaptures();
      const result = buildMonitoringContextTextDetailed(captures);
      if (!result.text) {
        Alert.alert('কোনো capture নেই', 'Monitoring চালু করে কিছু capture হলে তবেই Chat-এ পাঠানো যাবে।');
        return;
      }
      // Chronological multi-capture context: Chat must keep the newest tail,
      // so provenance 'multi' resolves to tail at the Chat call site.
      const openChat = () => {
        router.push({
          pathname: '/(tabs)',
          params: { screen_context: result.text, screen_context_type: 'multi' },
        } as never);
      };
      if (result.droppedCount > 0 || result.clipped) {
        // Never silently drop/clip: tell the user how much was sent.
        Alert.alert(
          'Capture পাঠানো হচ্ছে',
          `${result.totalUsableCount}টি capture-এর মধ্যে ${result.keptCount}টি Chat-এ পাঠানো হয়েছে।` +
            (result.clipped ? ' সর্বশেষ capture-টি Chat-এর limit অনুযায়ী ক্লিপ করা হয়েছে।' : ''),
          [{ text: 'ঠিক আছে', onPress: openChat }],
        );
        return;
      }
      openChat();
    } catch (cause) {
      Alert.alert('Captures পাঠানো যায়নি', cause instanceof Error ? cause.message : 'Unknown error');
    }
  };

  const handleClearMonitoringCaptures = async () => {
    try {
      await clearScreenMonitoringCaptures();
      setMonitoringStatus(getScreenMonitoringStatus());
    } catch (cause) {
      Alert.alert('Captures clear করা যায়নি', cause instanceof Error ? cause.message : 'Unknown error');
    }
  };

  const handleGrantOverlayPermission = async () => {
    try {
      await openFloatingAssistantPermissionSettings();
    } catch (cause) {
      Alert.alert('Settings খোলা যায়নি', cause instanceof Error ? cause.message : 'Unknown error');
    }
  };

  const handleStopBubble = async () => {
    let stopError: unknown;
    try {
      await stopFloatingAssistant();
    } catch (cause) {
      stopError = cause;
    }
    try {
      await updateSettings({ floatingAssistantEnabled: false });
    } catch (cause) {
      Alert.alert('Bubble setting update failed', cause instanceof Error ? cause.message : 'Unknown error');
      return;
    }
    if (stopError) {
      Alert.alert('Bubble stop নিশ্চিত হয়নি', 'Setting Off করা হয়েছে, কিন্তু Android service বন্ধ হয়েছে কি না নিশ্চিত করা যায়নি। Bubble দেখা গেলে app restart করে আবার Stop Bubble চাপো।');
    }
  };

  const handleConfigureScreenAwareness = () => {
    if (Platform.OS !== 'android') {
      Alert.alert('Android only', 'Screen Awareness permission শুধু Android-এ পাওয়া যায়।');
      return;
    }
    Alert.alert(
      'Screen Awareness permission',
      'এই Accessibility permission দিলে Badboy তোমার long-press মুহূর্তে অন্য অ্যাপের দৃশ্যমান লেখা পড়তে পারবে, আর তুমি Screen Monitoring Start করলে তোমার set করা সময় পর্যন্ত মাঝে মাঝে (interval অনুযায়ী) লেখা phone-এই জমা হবে। এটি screenshot নেয় না, click/type করে না, video record করে না; monitoring ছাড়া কোনো text store হয় না। Password/editable field বাদ দেওয়া হয় এবং পরিচিত secret/PII best-effort redacted হয়—তবুও Chat-এ পাঠানোর আগে draft নিজে যাচাই করবে।',
      [
        {
          text: 'Android Settings খুলুন',
          onPress: () => {
            void openScreenAwarenessSettings().catch((cause) => {
              Alert.alert('Accessibility Settings খোলা যায়নি', cause instanceof Error ? cause.message : 'Unknown error');
            });
          },
        },
        { text: 'বাতিল', style: 'cancel' },
      ],
    );
  };

  const sectionCard = { backgroundColor: colors.card, borderColor: colors.border };
  const settingsScrollRef = useRef<any>(null);
  const settingsSectionOffsets = useRef<Record<string, number>>({});
  const requestedSection = Array.isArray(routeParams.section) ? routeParams.section[0] : routeParams.section;
  const lastAutoScrolledSection = useRef<string | undefined>(undefined);
  const recordSettingsSection = (key: string) => (event: { nativeEvent: { layout: { y: number } } }) => {
    settingsSectionOffsets.current[key] = event.nativeEvent.layout.y;
    if (requestedSection === key && lastAutoScrolledSection.current !== requestedSection) {
      // Layout can fire repeatedly (for example after text measurement or rotation).
      // Scroll once per requested section to avoid repeatedly jumping the Settings list.
      lastAutoScrolledSection.current = requestedSection;
      const targetY = event.nativeEvent.layout.y;
      setTimeout(() => settingsScrollRef.current?.scrollTo({ y: targetY, animated: true }), 0);
    }
  };
  const [activeSettingsCategory, setActiveSettingsCategory] = useState<string | null>(null);
  const [settingsSearchQuery, setSettingsSearchQuery] = useState('');
  // OAuth state is declared after activeSettingsCategory on purpose: the
  // Node settings-screen harness overrides hooks by index (50 = the category
  // state above; updated when the system voice-list state was removed),
  // and later hooks must not shift earlier indices.
  const [githubOAuthEnabled, setGithubOAuthEnabled] = useState(false);
  const [githubConnectedLogin, setGithubConnectedLogin] = useState<string | null>(null);
  // Overlay permission state also lives after the index-52 category hook (see
  // above); the Jarvis AppState refresh effect near the top closes over it.
  const [overlayPermissionGranted, setOverlayPermissionGranted] = useState(canDrawFloatingAssistant);
  // Screen Monitoring selections/status also live after the index-52 hook.
  const [monitoringDurationMin, setMonitoringDurationMin] = useState(5);
  const [monitoringIntervalSec, setMonitoringIntervalSec] = useState(60);
  const [monitoringStatus, setMonitoringStatus] = useState<ScreenMonitoringStatus>(getScreenMonitoringStatus);

  // While a session runs, refresh its countdown/capture count periodically.
  useEffect(() => {
    if (!monitoringStatus.active) return undefined;
    const timer = setInterval(() => {
      setMonitoringStatus(getScreenMonitoringStatus());
    }, 15_000);
    return () => clearInterval(timer);
  }, [monitoringStatus.active]);

  // Deep links such as Chat's provider/model cells (?section=ai) and the
  // drawer's Developer entry (?section=developer) land directly on that
  // category instead of whatever category was left open in this tab.
  // Applied once per requested section (like the scroll guard above) so
  // manually returning to "All settings" is not overridden on re-render.
  const lastAppliedSection = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!requestedSection || lastAppliedSection.current === requestedSection) return;
    if (!SETTINGS_CATEGORIES.some((item) => item.id === requestedSection)) return;
    lastAppliedSection.current = requestedSection;
    setActiveSettingsCategory(requestedSection);
    setSettingsSearchQuery('');
  }, [requestedSection]);

  const activeSettingsCategoryDetails = SETTINGS_CATEGORIES.find((item) => item.id === activeSettingsCategory);

  const handleSaveBriefingRoutine = async (input: JarvisBriefingSettings) => {
    setRoutinesBusy(true);
    try {
      await saveMorningBriefingRoutine(input);
      await loadJarvisRoutines();
    } catch {
      setRoutinesError('Briefing routine could not be saved.');
    } finally {
      setRoutinesBusy(false);
    }
  };

  const handleSaveDeadlineThreshold = async (hours: number) => {
    setRoutinesBusy(true);
    try {
      await saveDeadlineThresholdRoutine(hours);
      await loadJarvisRoutines();
    } catch {
      setRoutinesError('Deadline threshold could not be saved.');
    } finally {
      setRoutinesBusy(false);
    }
  };

  return (
    <ScrollView
      ref={settingsScrollRef}
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={[styles.content, { paddingTop: Math.max(insets.top, 12) + 14, paddingBottom: Math.max(insets.bottom, 20) + 90 }]}
      keyboardShouldPersistTaps="handled"
    >
      <SettingsHeader colors={colors} onBack={() => router.back()} />

      {activeSettingsCategory === null ? (
        <SettingsCategoryList
          colors={colors}
          searchQuery={settingsSearchQuery}
          onChangeSearch={setSettingsSearchQuery}
          onSelectCategory={(categoryId) => {
            setActiveSettingsCategory(categoryId);
            setSettingsSearchQuery('');
            settingsScrollRef.current?.scrollTo({ y: 0, animated: true });
          }}
        />
      ) : (
        <View style={{ gap: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to Settings categories"
            onPress={() => setActiveSettingsCategory(null)}
            style={{ minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 7 }}
          >
            <Feather name="arrow-left" size={17} color={colors.primary} />
            <Text style={[styles.label, { color: colors.primary }]}>All settings</Text>
          </Pressable>
          <Text style={[styles.title, { color: colors.foreground }]}>{activeSettingsCategoryDetails?.label}</Text>
          <Text style={[styles.body, { color: colors.mutedForeground }]}>{activeSettingsCategoryDetails?.description}</Text>
        </View>
      )}

{activeSettingsCategory === 'all' || activeSettingsCategory === 'account' ? (
        <SettingsAccountSection
          colors={colors}
          styles={styles}
          sectionCard={sectionCard}
          recordSettingsSection={recordSettingsSection}
          onOpenOwnerPanel={openOwnerPanel}
          onRequestOwnerReauthentication={requestOwnerReauthentication}
          onOpenLoginSecurity={openLoginSecurity}
          onClearChat={() => { void clearChat(); }}
          onSignOut={() => { void signOut().catch((cause) => Alert.alert('Sign Out ব্যর্থ', cause instanceof Error ? cause.message : 'SecureStore থেকে Token মুছতে সমস্যা হয়েছে।')); }}
        />
      ) : null}

{activeSettingsCategory === 'all' || activeSettingsCategory === 'ai' ? (
        <>
      <Text onLayout={recordSettingsSection('ai')} style={[styles.eyebrow, { color: colors.primary }]}>AI &amp; FEATURES</Text>
      <SettingsAiSection
        colors={colors}
        settings={settings}
        agentPrompt={agentPrompt}
        agentBusy={agentBusy}
        agentResult={agentResult}
        onChangeAgentPrompt={setAgentPrompt}
        onRunAgentTask={(prompt, confirmed) => { void handleRunAgentTask(prompt, confirmed); }}
      />


        </>
      ) : null}

{activeSettingsCategory === 'all' || activeSettingsCategory === 'appearance' ? (
        <SettingsAppearanceSection
          colors={colors}
          styles={styles}
          sectionCard={sectionCard}
          settings={settings}
          updateSettings={updateSettings}
          recordSettingsSection={recordSettingsSection}
        />
      ) : null}

{activeSettingsCategory === 'all' || activeSettingsCategory === 'privacy' ? (
        <SettingsPrivacySection
          colors={colors}
          styles={styles}
          sectionCard={sectionCard}
          settings={settings}
          updateSettings={updateSettings}
          recordSettingsSection={recordSettingsSection}
          personalityDraft={personalityDraft}
          setPersonalityDraft={setPersonalityDraft}
        />
      ) : null}

{activeSettingsCategory === 'all' || activeSettingsCategory === 'developer' ? (
        <>
      <SettingsDeveloperSection
        colors={colors}
        styles={styles}
        sectionCard={sectionCard}
        settings={settings}
        updateSettings={updateSettings}
        recordSettingsSection={recordSettingsSection}
        expertReviewInput={expertReviewInput}
        setExpertReviewInput={setExpertReviewInput}
        handleExpertReview={() => { void handleExpertReview(); }}
        expertReviewBusy={expertReviewBusy}
        expertReviewEvidence={expertReviewEvidence}
        expertReviewError={expertReviewError}
        expertReviewReport={expertReviewReport}
        handleShareExpertReport={() => { void handleShareExpertReport(); }}
        activeDevTab={activeDevTab}
        setActiveDevTab={setActiveDevTab}
        developerAnalysisPrompt={developerAnalysisPrompt}
        setDeveloperAnalysisPrompt={setDeveloperAnalysisPrompt}
        developerAnalysisBusy={developerAnalysisBusy}
        developerAnalysisEngine={developerAnalysisEngine}
        setDeveloperAnalysisEngine={setDeveloperAnalysisEngine}
        developerAnalysisFallback={developerAnalysisFallback}
        setDeveloperAnalysisFallback={setDeveloperAnalysisFallback}
        developerAnalysisError={developerAnalysisError}
        setDeveloperAnalysisError={setDeveloperAnalysisError}
        developerAnalysisReport={developerAnalysisReport}
        handleDeveloperAnalysis={(engine: DeveloperEngineMode) => { void handleDeveloperAnalysis(engine); }}
        featureRequestInput={featureRequestInput}
        setFeatureRequestInput={setFeatureRequestInput}
        devBusy={devBusy}
        handleCreatePlan={() => { void handleCreatePlan(); }}
        currentPlan={currentPlan}
        handleExecutePlanAndPR={() => { void handleExecutePlanAndPR(); }}
        projectBrain={projectBrain}
        handleSaveProjectBrain={() => { void handleSaveProjectBrain(); }}
        developerDataBusy={developerDataBusy}
        developerProjects={developerProjects}
        selectedDeveloperProjectId={selectedDeveloperProjectId}
        setSelectedDeveloperProjectId={setSelectedDeveloperProjectId}
        developerMemoryDraft={developerMemoryDraft}
        setDeveloperMemoryDraft={setDeveloperMemoryDraft}
        handleAddDeveloperMemory={() => { void handleAddDeveloperMemory(); }}
        developerMemories={developerMemories}
        handleDeleteDeveloperMemory={(id: string) => { void handleDeleteDeveloperMemory(id); }}
        developerDataError={developerDataError}
        qaResult={qaResult}
        plugins={plugins}
        githubToken={githubToken}
        githubTokenDraft={githubTokenDraft}
        setGithubTokenDraft={setGithubTokenDraft}
        handleRemoveGithubToken={() => { void handleRemoveGithubToken(); }}
        handleSaveGithubToken={() => { void handleSaveGithubToken(); }}
        githubOAuthEnabled={githubOAuthEnabled}
        githubConnectedLogin={githubConnectedLogin}
        onConnectGithub={() => { void handleConnectGithub(); }}
        onDisconnectGithub={() => { void handleDisconnectGithub(); }}
        devError={devError}
        prResult={prResult}
      />
        </>
      ) : null}

{activeSettingsCategory === 'all' || activeSettingsCategory === 'ai' ? (
        <>
      <ProviderManagerSection />


        </>
      ) : null}

{activeSettingsCategory === 'all' || activeSettingsCategory === 'jarvis' ? (
        <SettingsJarvisSection
          colors={colors}
          styles={styles}
          sectionCard={sectionCard}
          settings={settings}
          screenAwarenessEnabled={screenAwarenessEnabled}
          overlayPermissionGranted={overlayPermissionGranted}
          recordSettingsSection={recordSettingsSection}
          onStartBubble={() => { void handleStartBubble(); }}
          onStopBubble={() => { void handleStopBubble(); }}
          onOpenJarvisMode={() => { router.push('/jarvis-mode' as never); }}
          jarvisRoutines={jarvisRoutineSettings}
          routinesBusy={routinesBusy}
          routinesError={routinesError}
          onSaveBriefingRoutine={(input) => { void handleSaveBriefingRoutine(input); }}
          onSaveDeadlineThreshold={(hours) => { void handleSaveDeadlineThreshold(hours); }}
          onConfigureScreenAwareness={() => { void handleConfigureScreenAwareness(); }}
          onGrantOverlayPermission={() => { void handleGrantOverlayPermission(); }}
          onScreenContextAutoSendChange={(value) => { void updateSettings({ screenContextAutoSend: value }); }}
          monitoringStatus={monitoringStatus}
          monitoringDurationMin={monitoringDurationMin}
          monitoringIntervalSec={monitoringIntervalSec}
          onSelectMonitoringDuration={setMonitoringDurationMin}
          onSelectMonitoringInterval={setMonitoringIntervalSec}
          onStartMonitoring={() => { void handleStartMonitoring(); }}
          onStopMonitoring={() => { void handleStopMonitoring(); }}
          onSendMonitoringCaptures={() => { void handleSendMonitoringCaptures(); }}
          onClearMonitoringCaptures={() => { void handleClearMonitoringCaptures(); }}
        />
      ) : null}

{activeSettingsCategory === 'all' || activeSettingsCategory === 'voice' ? (
        <>
      <Text onLayout={recordSettingsSection('voice')} style={[styles.eyebrow, { color: colors.primary }]}>VOICE &amp; DEVICE</Text>
      <SettingsVoiceSection
        colors={colors}
        settings={settings}
        languageSearch={languageSearch}
        reminderTitle={reminderTitle}
        reminderBody={reminderBody}
        reminderAt={reminderAt}
        deviceActionBusy={deviceActionBusy}
        deviceActionError={deviceActionError}
        updateSettings={updateSettings}
        onChangeLanguageSearch={setLanguageSearch}
        onChangeReminderTitle={setReminderTitle}
        onChangeReminderBody={setReminderBody}
        onChangeReminderAt={setReminderAt}
        onRunDeviceAction={async (action, message) => { await runDeviceAction(async () => { await action(); return true; }, message); }}
        onScheduleReminder={() => { void handleScheduleReminder(); }}
        onCalendarDraft={() => { void handleCalendarDraft(); }}
        openAllowedApp={async (id) => { await openAllowedApp(id); }}
        openDeviceSettings={async (id) => { await openDeviceSettings(id); }}
      />
        </>
      ) : null}

{activeSettingsCategory === 'all' || activeSettingsCategory === 'management' ? (
        <>
          <SettingsManagementSection
            colors={colors}
            styles={styles}
            sectionCard={sectionCard}
            settings={settings}
            updateSettings={updateSettings}
            recordSettingsSection={recordSettingsSection}
            roadmapItems={ROADMAP_ITEMS}
            openExternalLink={(url) => { void openExternalLink(url); }}
          />
          <SettingsTelegramSection
            colors={colors}
            styles={styles}
            sectionCard={sectionCard}
            telegramConnected={telegramConnected}
            telegramBusy={telegramBusy}
            telegramError={telegramError}
            telegramOwnerChatId={telegramOwnerChatId}
            telegramItems={telegramItems}
            telegramMessage={telegramMessage}
            botUsername={botUsername}
            botTokenDraft={botTokenDraft}
            onRefresh={() => { void refreshTelegram(); }}
            onConnect={connectBot}
            onDisconnect={disconnectBot}
            onSend={sendTelegram}
            onChangeBotToken={setBotTokenDraft}
            onChangeMessage={setTelegramMessage}
            onBindOwner={handleBindTelegramOwnerChat}
            onApproveCommand={handleApproveTelegramCommand}
            parseCommand={parseTelegramOwnerCommand}
          />
        </>
      ) : null}

      <View style={styles.footerBrand}>
        <Text style={[styles.footerTitle, { color: colors.primary }]}>♛  Badboy AI Manager  ♛</Text>
        <Text style={[styles.smallNote, { color: colors.mutedForeground, marginTop: 0 }]}>Built for the Real Power Users… ♥</Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, gap: 12, width: '100%', maxWidth: 640, alignSelf: 'center' },
  footerBrand: { alignItems: 'center', paddingVertical: 14, gap: 2 },
  footerTitle: { fontSize: 14, fontWeight: '900', letterSpacing: 0.4 },
  settingsCategoryNav: { gap: 7, paddingVertical: 2, paddingBottom: 5 },
  settingsCategoryChip: { minHeight: 32, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  settingsCategoryText: { fontSize: 12, fontWeight: '600' },
  accountInfoRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 9, marginTop: 10 },
  eyebrow: { fontSize: 10, fontWeight: '700', letterSpacing: 0.6, marginTop: 3, paddingLeft: 2 },
  title: { fontSize: 20, fontWeight: '700', letterSpacing: -0.2 },
  section: { borderWidth: 1, borderRadius: 14, padding: 14 },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  sectionTitle: { fontSize: 14, fontWeight: '700' },
  label: { fontSize: 13, fontWeight: '700' },
  body: { fontSize: 12, lineHeight: 18 },
  rule: { height: 1, marginVertical: 12 },
  personalityInput: { borderWidth: 1, borderRadius: 15, minHeight: 90, marginTop: 9, padding: 11, textAlignVertical: 'top', fontSize: 14, lineHeight: 20 },
  secondaryButton: { minHeight: 43, borderRadius: 13, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 10 },
  smallNote: { fontSize: 11, lineHeight: 16, marginTop: 8 },
  wakeCard: { flexDirection: 'row', gap: 9, borderRadius: 13, padding: 11, marginTop: 13 },
  wakeText: { flex: 1, fontSize: 12, lineHeight: 18 },
  connectedPill: { flexDirection: 'row', alignSelf: 'flex-start', alignItems: 'center', gap: 8, paddingHorizontal: 11, paddingVertical: 8, borderRadius: 20 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  telegramInput: { borderWidth: 1, borderRadius: 13, paddingHorizontal: 12, paddingVertical: 11, marginTop: 4, fontSize: 14 },
  primaryButton: { minHeight: 44, borderRadius: 13, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 6 },
  textButton: { alignSelf: 'center', padding: 8, marginTop: 2 },
  telegramItem: { borderBottomWidth: 1, paddingVertical: 10 },
  messageSender: { fontSize: 13, fontWeight: '700', marginBottom: 4 },
  errorText: { fontSize: 12, lineHeight: 18, marginTop: 9 },
  dangerButton: { borderWidth: 1, borderRadius: 12, minHeight: 42, justifyContent: 'center', alignItems: 'center', flexDirection: 'row', gap: 8 },
  tabButtonHorizontal: { paddingHorizontal: 12, height: 34, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 6 },
  tabText: { fontSize: 12, fontWeight: '700' },
  categoryPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  planCard: { borderWidth: 1, borderRadius: 14, padding: 12, marginTop: 10 },
  planTitle: { fontSize: 15, fontWeight: '700' },
  infoCard: { borderWidth: 1, borderRadius: 14, padding: 12, marginTop: 10 },
  prSuccessCard: { borderWidth: 1, borderRadius: 14, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  logBox: { borderWidth: 1, borderRadius: 12, padding: 10, marginTop: 10, gap: 4 },
  logText: { fontSize: 11, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  historyItem: { borderBottomWidth: 1, paddingVertical: 8, gap: 2 },
});
