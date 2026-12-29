import { Feather } from '@expo/vector-icons';
import { ActivityIndicator, Linking, Pressable, ScrollView, Share, Text, TextInput, View } from 'react-native';
import { SettingSwitch } from '@/components/settings/SettingSwitch';
import type { AssistantSettings } from '@/lib/assistant/types';
import type { DevPlan, ModuleCategory, PluginItem, ProjectBrain, QAResult, PRResult } from '@/lib/assistant/developer';
import type { DeveloperProjectMemoryRecord, DeveloperProjectRecord } from '@/lib/assistant/developerData';
import type { RepositoryEvidence } from '@/lib/assistant/expertReview';

type Props = {
  colors: any; styles: any; sectionCard: any; settings: AssistantSettings; updateSettings: (update: Partial<AssistantSettings>) => void;
  recordSettingsSection: (key: string) => (event: any) => void;
  expertReviewInput: string; setExpertReviewInput: (value: string) => void; handleExpertReview: () => void; expertReviewBusy: boolean; expertReviewEvidence: RepositoryEvidence | null; expertReviewError: string | null; expertReviewReport: string; handleShareExpertReport: () => void;
  activeDevTab: ModuleCategory; setActiveDevTab: (value: ModuleCategory) => void; developerAnalysisPrompt: string; setDeveloperAnalysisPrompt: (value: string) => void; developerAnalysisBusy: boolean; developerAnalysisEngine: string; setDeveloperAnalysisEngine: (value: string) => void; developerAnalysisFallback: string; setDeveloperAnalysisFallback: (value: string) => void; developerAnalysisError: string | null; setDeveloperAnalysisError: (value: string | null) => void; developerAnalysisReport: string; handleDeveloperAnalysis: (engine?: any) => void;
  featureRequestInput: string; setFeatureRequestInput: (value: string) => void; devBusy: boolean; handleCreatePlan: () => void; currentPlan: DevPlan | null; handleExecutePlanAndPR: () => void;
  projectBrain: ProjectBrain | null; handleSaveProjectBrain: () => void; developerDataBusy: boolean; developerProjects: DeveloperProjectRecord[]; selectedDeveloperProjectId: string; setSelectedDeveloperProjectId: (value: string) => void; developerMemoryDraft: string; setDeveloperMemoryDraft: (value: string) => void; handleAddDeveloperMemory: () => void; developerMemories: DeveloperProjectMemoryRecord[]; handleDeleteDeveloperMemory: (id: string) => void; developerDataError: string | null;
  qaResult: QAResult | null; plugins: PluginItem[]; githubToken: string; githubTokenDraft: string; setGithubTokenDraft: (value: string) => void; handleRemoveGithubToken: () => void; handleSaveGithubToken: () => void; devError: string | null; prResult: PRResult | null;
  githubOAuthEnabled?: boolean; githubConnectedLogin?: string | null; onConnectGithub?: () => void; onDisconnectGithub?: () => void;
};

export function SettingsDeveloperSection({ colors, styles, sectionCard, settings, updateSettings, recordSettingsSection, expertReviewInput, setExpertReviewInput, handleExpertReview, expertReviewBusy, expertReviewEvidence, expertReviewError, expertReviewReport, handleShareExpertReport, activeDevTab, setActiveDevTab, developerAnalysisPrompt, setDeveloperAnalysisPrompt, developerAnalysisBusy, developerAnalysisEngine, setDeveloperAnalysisEngine, developerAnalysisFallback, setDeveloperAnalysisFallback, developerAnalysisError, setDeveloperAnalysisError, developerAnalysisReport, handleDeveloperAnalysis, featureRequestInput, setFeatureRequestInput, devBusy, handleCreatePlan, currentPlan, handleExecutePlanAndPR, projectBrain, handleSaveProjectBrain, developerDataBusy, developerProjects, selectedDeveloperProjectId, setSelectedDeveloperProjectId, developerMemoryDraft, setDeveloperMemoryDraft, handleAddDeveloperMemory, developerMemories, handleDeleteDeveloperMemory, developerDataError, qaResult, plugins, githubToken, githubTokenDraft, setGithubTokenDraft, handleRemoveGithubToken, handleSaveGithubToken, devError, prResult, githubOAuthEnabled, githubConnectedLogin, onConnectGithub, onDisconnectGithub }: Props) {
  return (
    <>
            <Text onLayout={recordSettingsSection('developer')} style={[styles.eyebrow, { color: colors.primary }]}>DEVELOPER TOOLS</Text>
      <View style={[styles.section, sectionCard]}>
        <View style={styles.sectionTitleRow}>
          <Feather name="clipboard" size={17} color={colors.primary} />
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Expert Review & Code Analysis</Text>
        </View>
        <Text style={[styles.body, { color: colors.mutedForeground }]}>
          Badboy-এর কোনো উত্তর, কোড, Error বা প্রস্তাব এখানে পাঠাও। বিশ্লেষণের জন্য লেখাটি তোমার নির্বাচিত AI service-এ পাঠানো হবে। GitHub PAT যুক্ত থাকলে Repository-এর live file inventory যাচাই করবে। এটি শুধু রিপোর্ট তৈরি করে—কোড, PR বা Deploy পরিবর্তন করে না।
        </Text>
        <TextInput
          value={expertReviewInput}
          onChangeText={setExpertReviewInput}
          placeholder="Badboy-এর উত্তর, কোড বা Error এখানে paste করো…"
          placeholderTextColor={colors.mutedForeground}
          multiline
          textAlignVertical="top"
          style={[styles.telegramInput, { color: colors.foreground, borderColor: colors.input, minHeight: 120, marginTop: 8 }]}
        />
        <Pressable
          onPress={() => void handleExpertReview()}
          disabled={!expertReviewInput.trim() || expertReviewBusy || !settings.onlineAI}
          style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: !expertReviewInput.trim() || expertReviewBusy || !settings.onlineAI ? 0.5 : 1 }]}
        >
          {expertReviewBusy ? <ActivityIndicator size="small" color={colors.primaryForeground} /> : <Feather name="search" size={15} color={colors.primaryForeground} />}
          <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>Expert Review চালাও</Text>
        </Pressable>
        {!settings.onlineAI ? <Text style={[styles.smallNote, { color: colors.destructive }]}>অনলাইন AI বন্ধ আছে। Expert Review চালাতে Online AI চালু করো।</Text> : null}
        {expertReviewEvidence ? (
          <View style={[styles.wakeCard, { backgroundColor: colors.secondary }]}>
            <Feather name={expertReviewEvidence.status === 'verified' ? 'check-circle' : 'alert-circle'} size={15} color={colors.secondaryForeground} />
            <Text style={[styles.wakeText, { color: colors.secondaryForeground }]}>
              Repository: {expertReviewEvidence.status.toUpperCase()} · {expertReviewEvidence.filePaths.length} file path · {expertReviewEvidence.note}
            </Text>
          </View>
        ) : null}
        {expertReviewError ? <Text style={[styles.smallNote, { color: colors.destructive }]}>{expertReviewError}</Text> : null}
        {expertReviewReport ? (
          <View style={[styles.infoCard, { borderColor: colors.border, backgroundColor: colors.background }]}>
            <Text style={[styles.label, { color: colors.foreground }]}>বিশ্লেষণ রিপোর্ট</Text>
            <Text selectable style={[styles.body, { color: colors.foreground, lineHeight: 21 }]}>{expertReviewReport}</Text>
            <Pressable onPress={() => void handleShareExpertReport()} style={[styles.primaryButton, { backgroundColor: colors.secondary, marginTop: 8 }]}>
              <Feather name="share-2" size={15} color={colors.secondaryForeground} />
              <Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>রিপোর্ট শেয়ার করুন</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
      {/* Developer Control Center */}
      <View style={[styles.section, sectionCard]}>
        <View style={styles.sectionTitleRow}>
          <Feather name="code" size={17} color={colors.primary} />
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>BADBOY Developer Platform</Text>
        </View>
        {settings.developerMode ? (
          <View style={{ marginTop: 12, gap: 10 }}>
            {/* Developer Agent Analysis — Badboy Native only */}
            <View style={[styles.infoCard, { borderColor: colors.border, backgroundColor: colors.background }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Feather name="cpu" size={16} color={colors.primary} />
                <Text style={[styles.label, { color: colors.foreground }]}>Developer Agent · Analysis Copilot</Text>
              </View>
              <Text style={[styles.smallNote, { color: colors.mutedForeground, marginTop: 4 }]}>
                কাজের নির্দেশনা দিলে Badboy পরিকল্পনা, ঝুঁকি, প্রয়োজনীয় ফাইল ও regression test বিশ্লেষণ করবে। এই ধাপে GitHub-এ কোনো ফাইল পড়া বা পরিবর্তন করা হবে না।
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 10 }}>
                {([
                  { id: 'native', label: 'Badboy Native', icon: 'cpu' },
                ] as const).map((engine) => {
                  const selected = settings.developerEngine === engine.id;
                  return (
                    <Pressable
                      key={engine.id}
                      onPress={() => {
                        updateSettings({ developerEngine: engine.id });
                        setDeveloperAnalysisError(null);
                        setDeveloperAnalysisFallback('');
                        setDeveloperAnalysisEngine('');
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      style={{
                        flexGrow: 1,
                        minWidth: 105,
                        borderWidth: selected ? 2 : 1,
                        borderColor: selected ? colors.primary : colors.border,
                        borderRadius: 12,
                        paddingHorizontal: 10,
                        paddingVertical: 9,
                        backgroundColor: selected ? colors.secondary : colors.card,
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <Feather name={engine.icon as any} size={15} color={selected ? colors.primary : colors.mutedForeground} />
                      <Text style={{ color: selected ? colors.foreground : colors.mutedForeground, fontSize: 11, fontWeight: '700' }}>{engine.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <TextInput
                value={developerAnalysisPrompt}
                onChangeText={setDeveloperAnalysisPrompt}
                placeholder="যেমন: Developer Mode-এর পরবর্তী কাজগুলো বিশ্লেষণ করে নিরাপদ implementation plan তৈরি করো…"
                placeholderTextColor={colors.mutedForeground}
                multiline
                style={[styles.telegramInput, { color: colors.foreground, borderColor: colors.input, minHeight: 76, textAlignVertical: 'top', marginTop: 10 }]}
              />
              <Pressable
                onPress={() => void handleDeveloperAnalysis()}
                disabled={!developerAnalysisPrompt.trim() || developerAnalysisBusy || !settings.onlineAI}
                style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: !developerAnalysisPrompt.trim() || developerAnalysisBusy || !settings.onlineAI ? 0.5 : 1 }]}
              >
                {developerAnalysisBusy ? <ActivityIndicator size="small" color={colors.primaryForeground} /> : <Feather name="search" size={15} color={colors.primaryForeground} />}
                <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>Analyze with selected engine</Text>
              </Pressable>
              {!settings.onlineAI ? <Text style={[styles.smallNote, { color: colors.destructive }]}>Analysis চালাতে Online AI চালু করতে হবে।</Text> : null}
              {developerAnalysisEngine ? <Text style={[styles.smallNote, { color: colors.primary }]}>Selected execution: {developerAnalysisEngine}</Text> : null}
              {developerAnalysisFallback ? <Text style={[styles.smallNote, { color: colors.mutedForeground }]}>{developerAnalysisFallback}</Text> : null}
              {developerAnalysisError ? (
                <View style={{ gap: 7 }}>
                  <Text style={[styles.smallNote, { color: colors.destructive }]}>{developerAnalysisError}</Text>
                  {settings.developerEngine === 'copilot' ? (
                    <Pressable
                      onPress={() => {
                        updateSettings({ developerEngine: 'native' });
                        void handleDeveloperAnalysis('native');
                      }}
                      style={[styles.secondaryButton, { backgroundColor: colors.secondary }]}
                    >
                      <Feather name="refresh-cw" size={14} color={colors.secondaryForeground} />
                      <Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>একই Task Native দিয়ে Retry করুন</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
              {developerAnalysisReport ? (
                <View style={[styles.planCard, { borderColor: colors.border, backgroundColor: colors.card, marginTop: 8 }]}>
                  <Text style={[styles.label, { color: colors.foreground }]}>Analysis Report</Text>
                  <Text selectable style={[styles.body, { color: colors.foreground, marginTop: 6, lineHeight: 21 }]}>{developerAnalysisReport}</Text>
                  <Pressable
                    onPress={() => Share.share({ title: 'Badboy Developer Analysis', message: developerAnalysisReport }).catch(() => setDeveloperAnalysisError('রিপোর্ট শেয়ার করা যায়নি।'))}
                    style={[styles.secondaryButton, { backgroundColor: colors.secondary, marginTop: 8 }]}
                  >
                    <Feather name="share-2" size={14} color={colors.secondaryForeground} />
                    <Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>রিপোর্ট শেয়ার করুন</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>

            {/* Optional Reverse Engineering extension (extension_rea) */}
            <View style={[styles.infoCard, { borderColor: colors.border, backgroundColor: colors.background }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Feather name="search" size={16} color={colors.primary} />
                <Text style={[styles.label, { color: colors.foreground }]}>Reverse Engineering · extension_rea (Optional)</Text>
              </View>
              <SettingSwitch
                colors={colors}
                title="extension_rea ব্যবহার করুন"
                subtitle="ঐচ্ছিক ও ডিফল্টে বন্ধ। চালু করলে শুধু আগে থেকে download/add করা connected extension_rea MCP দিয়ে APK / Flutter / React Native / Unity বিশ্লেষণ করা যাবে; Badboy নিজে থেকে কিছু download বা install করবে না। Analysis output untrusted data এবং side-effecting action-এ Owner & user অনুমোদন লাগবে।"
                value={settings.developerReaExtensionEnabled === true}
                onValueChange={(value) => updateSettings({ developerReaExtensionEnabled: value })}
              />
            </View>

            {/* Navigation Modules Tabs */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 4 }}>
              {[
                { id: 'self', label: 'Self Dev', icon: 'cpu' },
                { id: 'web', label: 'Web Dev', icon: 'globe' },
                { id: 'android', label: 'Android APK', icon: 'smartphone' },
                { id: 'qa', label: 'Auto QA', icon: 'check-square' },
                { id: 'brain', label: 'Project Brain', icon: 'database' },
                { id: 'plugins', label: 'Plugins', icon: 'grid' },
              ].map((tab) => (
                <Pressable
                  key={tab.id}
                  onPress={() => setActiveDevTab(tab.id as ModuleCategory)}
                  style={[
                    styles.tabButtonHorizontal,
                    {
                      backgroundColor: activeDevTab === tab.id ? colors.primary : colors.secondary,
                    },
                  ]}
                >
                  <Feather
                    name={tab.icon as any}
                    size={13}
                    color={activeDevTab === tab.id ? colors.primaryForeground : colors.secondaryForeground}
                  />
                  <Text
                    style={[
                      styles.tabText,
                      {
                        color: activeDevTab === tab.id ? colors.primaryForeground : colors.secondaryForeground,
                      },
                    ]}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>

            {/* Prompt Input Box */}
            <Text style={[styles.label, { color: colors.foreground, marginTop: 4 }]}>
              {activeDevTab === 'web'
                ? 'ওয়েব নির্দেশিকা (যেমন: Build a website for my Telegram channel)'
                : activeDevTab === 'android'
                ? 'অ্যান্ড্রয়েড নির্দেশিকা (যেমন: Create an Android app and prepare an APK)'
                : activeDevTab === 'qa'
                ? 'QA নির্দেশিকা (যেমন: Inspect this project, find bugs, and fix them)'
                : 'সেলফ নির্দেশিকা (যেমন: Badboy, add a new reminder feature to yourself)'}
            </Text>
            <TextInput
              value={featureRequestInput}
              onChangeText={setFeatureRequestInput}
              placeholder="বাংলা বা ইংরেজিতে আপনার নির্দেশ দিন…"
              placeholderTextColor={colors.mutedForeground}
              multiline
              style={[styles.telegramInput, { color: colors.foreground, borderColor: colors.input, minHeight: 60 }]}
            />
            <Pressable
              onPress={handleCreatePlan}
              disabled={!featureRequestInput.trim() || devBusy}
              style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: !featureRequestInput.trim() || devBusy ? 0.5 : 1 }]}
            >
              <Feather name="play" size={15} color={colors.primaryForeground} />
              <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>প্ল্যান ও ওয়ার্কফ্লো তৈরি করুন</Text>
            </Pressable>

            {/* Current Plan Viewer */}
            {currentPlan ? (
              <View style={[styles.planCard, { borderColor: colors.border, backgroundColor: colors.background }]}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[styles.planTitle, { color: colors.primary }]}>{currentPlan.title}</Text>
                  <View style={[styles.categoryPill, { backgroundColor: colors.secondary }]}>
                    <Text style={{ fontSize: 10, fontWeight: '700', color: colors.secondaryForeground }}>{(currentPlan.category || 'general').toUpperCase()}</Text>
                  </View>
                </View>

                <Text style={[styles.body, { color: colors.foreground, marginTop: 6 }]}>{currentPlan.featureDescription}</Text>

                <Text style={[styles.label, { color: colors.foreground, marginTop: 10 }]}>পরিবর্তনযোগ্য ফাইলসমূহ:</Text>
                {(Array.isArray(currentPlan.filesToModify) ? currentPlan.filesToModify : []).map((f) => (
                  <Text key={f} style={[styles.smallNote, { color: colors.mutedForeground, marginTop: 2 }]}>• {f}</Text>
                ))}

                <Text style={[styles.label, { color: colors.foreground, marginTop: 10 }]}>কাজসমূহ (Tasks):</Text>
                {(Array.isArray(currentPlan.tasks) ? currentPlan.tasks : []).map((t) => (
                  <View key={t.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                    <Feather name="alert-circle" size={13} color={colors.mutedForeground} />
                    <Text style={[styles.body, { color: colors.foreground }]}>{t.title}</Text>
                  </View>
                ))}

                <View style={[styles.wakeCard, { backgroundColor: colors.secondary, marginTop: 10 }]}>
                  <Feather name="shield" size={15} color={colors.secondaryForeground} />
                  <Text style={[styles.wakeText, { color: colors.secondaryForeground }]}>{currentPlan.securityNotes}</Text>
                </View>

                <Pressable
                  onPress={handleExecutePlanAndPR}
                  disabled={devBusy}
                  style={[styles.primaryButton, { backgroundColor: colors.primary, marginTop: 12 }]}
                >
                  {devBusy ? <ActivityIndicator size="small" color={colors.primaryForeground} /> : <Feather name="git-pull-request" size={15} color={colors.primaryForeground} />}
                  <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>GitHub read-only preview দেখুন</Text>
                </Pressable>
              </View>
            ) : null}

            {/* Project Brain View */}
            {activeDevTab === 'brain' && projectBrain ? (
              <View style={[styles.infoCard, { borderColor: colors.border, backgroundColor: colors.background }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Feather name="database" size={16} color={colors.primary} />
                  <Text style={[styles.label, { color: colors.foreground }]}>Project Brain (Knowledge Base)</Text>
                </View>
                <Text style={[styles.body, { color: colors.foreground, fontWeight: '600', marginTop: 6 }]}>{projectBrain.name}</Text>
                <Text style={[styles.body, { color: colors.mutedForeground, marginTop: 4 }]}>{projectBrain.architecture}</Text>
                <Text style={[styles.label, { color: colors.foreground, marginTop: 8 }]}>ফ্রেমওয়ার্ক ও টেকনোলজি:</Text>
                {projectBrain.frameworks.map((fw) => (
                  <Text key={fw} style={[styles.smallNote, { color: colors.mutedForeground }]}>• {fw}</Text>
                ))}
                <Pressable
                  onPress={() => void handleSaveProjectBrain()}
                  disabled={developerDataBusy}
                  style={[styles.secondaryButton, { backgroundColor: colors.secondary, marginTop: 12, opacity: developerDataBusy ? 0.5 : 1 }]}
                >
                  {developerDataBusy ? <ActivityIndicator size="small" color={colors.secondaryForeground} /> : <Feather name="upload" size={14} color={colors.secondaryForeground} />}
                  <Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Private D1-এ Project Brain সংরক্ষণ</Text>
                </Pressable>
                {developerProjects.length > 0 ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                    {developerProjects.map((project) => (
                      <Pressable
                        key={project.project_id}
                        onPress={() => setSelectedDeveloperProjectId(project.project_id)}
                        style={{ borderWidth: 1, borderColor: selectedDeveloperProjectId === project.project_id ? colors.primary : colors.border, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 6 }}
                      >
                        <Text style={{ color: colors.foreground, fontSize: 11, fontWeight: '600' }}>{project.name}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                <Text style={[styles.label, { color: colors.foreground, marginTop: 12 }]}>Private Project Memory</Text>
                <Text style={[styles.smallNote, { color: colors.mutedForeground, marginTop: 4 }]}>
                  এই নোটগুলো Developer Agent-এর analysis context-এ ব্যবহার হতে পারে। Sensitive হিসেবে চিহ্নিত নোট AI-তে পাঠানো হয় না।
                </Text>
                <TextInput
                  value={developerMemoryDraft}
                  onChangeText={setDeveloperMemoryDraft}
                  placeholder="এই Project সম্পর্কে ব্যক্তিগত নোট লিখুন…"
                  placeholderTextColor={colors.mutedForeground}
                  multiline
                  style={[styles.telegramInput, { color: colors.foreground, borderColor: colors.input, minHeight: 64, textAlignVertical: 'top', marginTop: 7 }]}
                />
                <Pressable
                  onPress={() => void handleAddDeveloperMemory()}
                  disabled={!selectedDeveloperProjectId || !developerMemoryDraft.trim() || developerDataBusy}
                  style={[styles.primaryButton, { backgroundColor: colors.primary, marginTop: 8, opacity: !selectedDeveloperProjectId || !developerMemoryDraft.trim() || developerDataBusy ? 0.5 : 1 }]}
                >
                  <Feather name="plus" size={14} color={colors.primaryForeground} />
                  <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>Private Note সংরক্ষণ</Text>
                </Pressable>
                {developerMemories.map((memory) => (
                  <View key={memory.memory_id} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderTopWidth: 1, borderColor: colors.border, paddingTop: 8, marginTop: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.body, { color: colors.foreground }]}>{memory.content}</Text>
                      <Text style={[styles.smallNote, { color: colors.mutedForeground }]}>{memory.privacy_level} · {new Date(memory.updated_at).toLocaleString()}</Text>
                    </View>
                    <Pressable onPress={() => void handleDeleteDeveloperMemory(memory.memory_id)} disabled={developerDataBusy} accessibilityRole="button" accessibilityLabel="Delete private project note">
                      <Feather name="trash-2" size={15} color={colors.destructive} />
                    </Pressable>
                  </View>
                ))}
                {developerDataError ? <Text style={[styles.smallNote, { color: colors.destructive, marginTop: 7 }]}>{developerDataError}</Text> : null}
              </View>
            ) : null}

            {/* Auto QA View */}
            {activeDevTab === 'qa' && qaResult ? (
              <View style={[styles.infoCard, { borderColor: colors.border, backgroundColor: colors.background }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Feather name="check-square" size={16} color={colors.primary} />
                  <Text style={[styles.label, { color: colors.foreground }]}>Auto QA & ভ্যালিডেশন সুইট</Text>
                </View>
                {qaResult.details.map((d, idx) => (
                  <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
                    <Feather name="check-circle" size={13} color={colors.primary} />
                    <Text style={[styles.body, { color: colors.foreground, fontSize: 12 }]}>{d}</Text>
                  </View>
                ))}
              </View>
            ) : null}

            {/* Plugin Marketplace Status View */}
            {activeDevTab === 'plugins' ? (
              <View style={[styles.infoCard, { borderColor: colors.border, backgroundColor: colors.background }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Feather name="grid" size={16} color={colors.primary} />
                  <Text style={[styles.label, { color: colors.foreground }]}>Plugin Marketplace & Tool Registry</Text>
                </View>
                {plugins.map((p) => (
                  <View key={p.id} style={{ borderBottomWidth: 1, borderColor: colors.border, paddingVertical: 6 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Text style={[styles.body, { color: colors.foreground, fontWeight: '700' }]}>{p.name}</Text>
                      <Text style={{ fontSize: 10, color: colors.primary, fontWeight: '700' }}>{p.status.toUpperCase()}</Text>
                    </View>
                    <Text style={[styles.smallNote, { color: colors.mutedForeground }]}>{p.description}</Text>
                  </View>
                ))}
              </View>
            ) : null}

            {/* Android APK & EAS CLI Guidelines Card */}
            {activeDevTab === 'android' ? (
              <View style={[styles.infoCard, { borderColor: colors.border, backgroundColor: colors.background }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Feather name="smartphone" size={16} color={colors.primary} />
                  <Text style={[styles.label, { color: colors.foreground }]}>Android APK / AAB বিল্ড কনফিগারেশন</Text>
                </View>
                <Text style={[styles.body, { color: colors.mutedForeground, marginTop: 6 }]}>
                  Expo/EAS বিল্ড প্রফাইল সম্পূর্ণ কনফিগার করা আছে। টার্মিনালে সরাসরি নিচের কমান্ড দিয়ে APK ফাইল তৈরি করা যাবে:
                </Text>
                <Text style={[styles.logText, { color: colors.primary, marginTop: 4 }]}>
                  npx eas-cli build --platform android --profile preview
                </Text>
              </View>
            ) : null}

            {/* Web Dev & Cloudflare Worker Guidelines Card */}
            {activeDevTab === 'web' ? (
              <View style={[styles.infoCard, { borderColor: colors.border, backgroundColor: colors.background }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Feather name="globe" size={16} color={colors.primary} />
                  <Text style={[styles.label, { color: colors.foreground }]}>Cloudflare Worker Hosting & Deploy</Text>
                </View>
                <Text style={[styles.body, { color: colors.mutedForeground, marginTop: 6 }]}>
                  একটি Cloudflare Worker API, AI, Memory এবং Expo Static Web Export serve করে। Repository root থেকে build ও deploy করুন:
                </Text>
                <Text style={[styles.logText, { color: colors.primary, marginTop: 4 }]}>
                  pnpm run build && pnpm run deploy
                </Text>
              </View>
            ) : null}

            {/* GitHub Credentials Management */}
            <View style={[styles.rule, { backgroundColor: colors.border }]} />
            {githubOAuthEnabled ? (
              <View style={{ gap: 8 }}>
                <Text style={[styles.label, { color: colors.foreground }]}>GitHub সংযোগ (OAuth)</Text>
                {githubConnectedLogin ? (
                  <View style={{ gap: 6 }}>
                    <View style={[styles.connectedPill, { backgroundColor: colors.secondary }]}>
                      <Feather name="check" size={14} color={colors.primary} />
                      <Text style={{ color: colors.secondaryForeground, fontSize: 13, fontWeight: '600' }}>
                        GitHub @{githubConnectedLogin} (OAuth) সংযুক্ত আছে
                      </Text>
                    </View>
                    <Pressable onPress={onDisconnectGithub} style={styles.textButton}>
                      <Text style={{ color: colors.destructive, fontWeight: '600' }}>GitHub সংযোগ বিচ্ছিন্ন করুন</Text>
                    </Pressable>
                  </View>
                ) : (
                  <View style={{ gap: 8 }}>
                    <Text style={[styles.body, { color: colors.mutedForeground }]}>
                      এক ক্লিকে GitHub approve করলে Developer Chat-এর agent সরাসরি repository পড়তে, লিখতে ও PR বানাতে পারবে। Token server-এ encrypted থাকে, কখনো দেখানো হয় না। PAT-ও নিচে ব্যবহার করা যাবে।
                    </Text>
                    <Pressable
                      onPress={onConnectGithub}
                      accessibilityRole="button"
                      accessibilityLabel="Connect with GitHub"
                      style={[styles.secondaryButton, { backgroundColor: colors.secondary }]}
                    >
                      <Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Connect with GitHub</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            ) : null}
            <Text style={[styles.label, { color: colors.foreground }]}>GitHub Personal Access Token (PAT)</Text>
            {githubToken ? (
              <View style={{ gap: 6 }}>
                <View style={[styles.connectedPill, { backgroundColor: colors.secondary }]}>
                  <Feather name="check" size={14} color={colors.primary} />
                  <Text style={{ color: colors.secondaryForeground, fontSize: 13, fontWeight: '600' }}>
                    GitHub PAT সংযুক্ত আছে (••••{githubToken.slice(-4)})
                  </Text>
                </View>
                <Pressable onPress={handleRemoveGithubToken} style={styles.textButton}>
                  <Text style={{ color: colors.destructive, fontWeight: '600' }}>টোকেন মুছুন</Text>
                </Pressable>
              </View>
            ) : (
              <View style={{ gap: 8 }}>
                <TextInput
                  value={githubTokenDraft}
                  onChangeText={setGithubTokenDraft}
                  placeholder="ghp_xxxxxxxxxxxx"
                  placeholderTextColor={colors.mutedForeground}
                  secureTextEntry
                  style={[styles.telegramInput, { color: colors.foreground, borderColor: colors.input }]}
                />
                <Pressable
                  onPress={handleSaveGithubToken}
                  disabled={!githubTokenDraft.trim()}
                  style={[styles.secondaryButton, { backgroundColor: colors.secondary, opacity: !githubTokenDraft.trim() ? 0.5 : 1 }]}
                >
                  <Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>টোকেন সংরক্ষণ করুন</Text>
                </Pressable>
              </View>
            )}

            {/* Diagnostic Logs & Errors */}
            {devError ? <Text style={[styles.errorText, { color: colors.destructive }]}>{devError}</Text> : null}

            {prResult?.success && prResult.prUrl ? (
              <View style={[styles.prSuccessCard, { borderColor: colors.primary, backgroundColor: colors.secondary }]}>
                <Feather name="check-circle" size={18} color={colors.primary} />
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={{ color: colors.foreground, fontWeight: '700' }}>{prResult.summary}</Text>
                  <Pressable onPress={() => void Linking.openURL(prResult.prUrl!)}>
                    <Text style={{ color: colors.primary, fontWeight: '700', textDecorationLine: 'underline' }}>
                      GitHub-এ PR দেখুন: #{prResult.prNumber}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : null}




          </View>
        ) : (
          <Text style={[styles.smallNote, { color: colors.mutedForeground }]}>
            এই মোডে ফিচার পরিকল্পনা ও GitHub read-only preview দেখা যাবে। যাচাই করা code diff ও মালিকের অনুমোদন ছাড়া কোনো repository write বা Pull Request তৈরি হবে না।
          </Text>
        )}
      </View>


    </>
  );
}
