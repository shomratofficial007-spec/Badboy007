import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';
import { Linking, Share } from 'react-native';

import { SettingsDeveloperSection } from '@/components/settings/SettingsDeveloperSection';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

const colors = {
  primary: '#00d9ff',
  foreground: '#fff',
  mutedForeground: '#aaa',
  border: '#333',
  card: '#111',
  background: '#000',
  input: '#444',
  secondary: '#222',
  secondaryForeground: '#fff',
  destructive: '#f44',
};
const styles = {};
const sectionCard = {};

const currentPlan = {
  id: 'plan-1',
  prompt: 'plan',
  category: 'web',
  title: 'Daily planner',
  featureDescription: 'Build a planner',
  branchName: 'feature/planner',
  filesToModify: ['app.tsx'],
  dependencies: [],
  tasks: [{ id: 'task-1', title: 'Create UI' }],
  securityNotes: 'No secrets',
  requiresApproval: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

function buildProps(overrides: Record<string, unknown> = {}) {
  return {
    colors,
    styles,
    sectionCard,
    settings: { onlineAI: true, developerMode: true, developerEngine: 'native' },
    updateSettings: jest.fn(),
    recordSettingsSection: () => jest.fn(),
    expertReviewInput: 'কোড পর্যালোচনা',
    setExpertReviewInput: jest.fn(),
    handleExpertReview: jest.fn(),
    expertReviewBusy: false,
    expertReviewEvidence: { status: 'verified', filePaths: ['a.ts'], note: 'ok' },
    expertReviewError: 'review error',
    expertReviewReport: 'review report',
    handleShareExpertReport: jest.fn(),
    activeDevTab: 'brain',
    setActiveDevTab: jest.fn(),
    developerAnalysisPrompt: 'analysis',
    setDeveloperAnalysisPrompt: jest.fn(),
    developerAnalysisBusy: false,
    developerAnalysisEngine: 'native',
    setDeveloperAnalysisEngine: jest.fn(),
    developerAnalysisFallback: 'fallback note',
    setDeveloperAnalysisFallback: jest.fn(),
    developerAnalysisError: 'analysis error',
    setDeveloperAnalysisError: jest.fn(),
    developerAnalysisReport: 'analysis report',
    handleDeveloperAnalysis: jest.fn(),
    featureRequestInput: 'feature',
    setFeatureRequestInput: jest.fn(),
    devBusy: false,
    handleCreatePlan: jest.fn(),
    currentPlan,
    handleExecutePlanAndPR: jest.fn(),
    projectBrain: {
      name: 'Badboy',
      architecture: 'Worker',
      frameworks: ['Expo'],
      apiEndpoints: [],
      deploymentTarget: 'Cloudflare',
      knownLimitations: [],
    },
    handleSaveProjectBrain: jest.fn(),
    developerDataBusy: false,
    developerProjects: [{ project_id: 'project-1', name: 'Project One' }],
    selectedDeveloperProjectId: 'project-1',
    setSelectedDeveloperProjectId: jest.fn(),
    developerMemoryDraft: 'memory draft',
    setDeveloperMemoryDraft: jest.fn(),
    handleAddDeveloperMemory: jest.fn(),
    developerMemories: [
      {
        memory_id: 'memory-1',
        content: 'private note',
        privacy_level: 'private',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
    handleDeleteDeveloperMemory: jest.fn(),
    developerDataError: 'data error',
    qaResult: { details: ['checks passed'], typecheckStatus: 'passed', unitTestsStatus: 'passed', buildStatus: 'passed', securityChecksStatus: 'passed' },
    plugins: [{ id: 'plugin-1', name: 'Plugin One', category: 'tools', status: 'active', requiresOAuth: false, description: 'plugin description' }],
    githubToken: 'fake5678',
    githubTokenDraft: '',
    setGithubTokenDraft: jest.fn(),
    handleRemoveGithubToken: jest.fn(),
    handleSaveGithubToken: jest.fn(),
    devError: 'dev error',
    prResult: { success: true, prUrl: 'https://github.com/example/pr/1', prNumber: 1, summary: 'PR ready', logs: [] },
    ...overrides,
  };
}

async function renderSection(overrides: Record<string, unknown> = {}) {
  const props = buildProps(overrides);
  return { props, view: await render(<SettingsDeveloperSection {...(props as any)} />) };
}

describe('SettingsDeveloperSection', () => {
  beforeEach(() => {
    jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
    jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
  });

  it('forwards expert review, analysis, plan and github actions', async () => {
    const { props, view } = await renderSection();

    expect(view.getByText('Expert Review & Code Analysis')).toBeOnTheScreen();
    expect(view.getByText('analysis report')).toBeOnTheScreen();
    expect(view.getByText('GitHub PAT সংযুক্ত আছে (••••5678)')).toBeOnTheScreen();
    expect(view.getByText('PR ready')).toBeOnTheScreen();

    await fireEvent.press(view.getByText('Expert Review চালাও'));
    expect(props.handleExpertReview).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getAllByText('রিপোর্ট শেয়ার করুন')[0]);
    expect(props.handleShareExpertReport).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByText('Analyze with selected engine'));
    expect(props.handleDeveloperAnalysis).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByText('প্ল্যান ও ওয়ার্কফ্লো তৈরি করুন'));
    expect(props.handleCreatePlan).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByText('GitHub read-only preview দেখুন'));
    expect(props.handleExecutePlanAndPR).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByText('টোকেন মুছুন'));
    expect(props.handleRemoveGithubToken).toHaveBeenCalledTimes(1);

    await fireEvent.press(view.getByText('Badboy Native'));
    expect(props.updateSettings).toHaveBeenCalledWith({ developerEngine: 'native' });
    expect(view.queryByText('Copilot SDK')).toBeNull();
    expect(view.queryByText('Auto / Hybrid')).toBeNull();
    expect(props.setDeveloperAnalysisError).toHaveBeenCalledWith(null);
    await fireEvent.press(view.getByText('GitHub-এ PR দেখুন: #1'));
    expect(Linking.openURL).toHaveBeenCalledWith('https://github.com/example/pr/1');

    await fireEvent.press(view.getByText('Project One'));
    expect(props.setSelectedDeveloperProjectId).toHaveBeenCalledWith('project-1');
    await fireEvent.changeText(view.getByPlaceholderText('এই Project সম্পর্কে ব্যক্তিগত নোট লিখুন…'), 'নতুন নোট');
    expect(props.setDeveloperMemoryDraft).toHaveBeenCalledWith('নতুন নোট');
    await fireEvent.press(view.getByText('Private Note সংরক্ষণ'));
    expect(props.handleAddDeveloperMemory).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByLabelText('Delete private project note'));
    expect(props.handleDeleteDeveloperMemory).toHaveBeenCalledWith('memory-1');
    await fireEvent.press(view.getByText('Private D1-এ Project Brain সংরক্ষণ'));
    expect(props.handleSaveProjectBrain).toHaveBeenCalledTimes(1);
  });

  it('renders the QA, plugins, Android and web module panels', async () => {
    const qa = await renderSection({ activeDevTab: 'qa' });
    expect(qa.view.getByText('Auto QA & ভ্যালিডেশন সুইট')).toBeOnTheScreen();
    expect(qa.view.getByText('checks passed')).toBeOnTheScreen();

    await qa.view.rerender(<SettingsDeveloperSection {...(buildProps({ activeDevTab: 'plugins' }) as any)} />);
    expect(qa.view.getByText('Plugin Marketplace & Tool Registry')).toBeOnTheScreen();
    expect(qa.view.getByText('Plugin One')).toBeOnTheScreen();

    await qa.view.rerender(<SettingsDeveloperSection {...(buildProps({ activeDevTab: 'android' }) as any)} />);
    expect(qa.view.getByText('Android APK / AAB বিল্ড কনফিগারেশন')).toBeOnTheScreen();

    await qa.view.rerender(<SettingsDeveloperSection {...(buildProps({ activeDevTab: 'web' }) as any)} />);
    expect(qa.view.getByText('Cloudflare Worker Hosting & Deploy')).toBeOnTheScreen();

    await fireEvent.press(qa.view.getByText('Web Dev'));
    expect(qa.props.setActiveDevTab).toBeDefined();
  });

  it('renders no-token, copilot retry and disabled developer mode states', async () => {
    const { props, view } = await renderSection({
      settings: { onlineAI: false, developerMode: true, developerEngine: 'copilot' },
      githubToken: '',
      githubTokenDraft: 'ghp_new',
      expertReviewEvidence: null,
      expertReviewReport: '',
      expertReviewError: null,
      developerAnalysisReport: '',
      currentPlan: null,
      activeDevTab: 'self',
      devError: null,
      prResult: null,
    });

    expect(view.getByText('Analysis চালাতে Online AI চালু করতে হবে।')).toBeOnTheScreen();
    const retry = view.getByText(/একই Task Native/);
    expect(retry).toBeOnTheScreen();
    await fireEvent.press(retry);
    expect(props.updateSettings).toHaveBeenCalledWith({ developerEngine: 'native' });

    await fireEvent.changeText(view.getByPlaceholderText('ghp_xxxxxxxxxxxx'), 'updated-token');
    expect(props.setGithubTokenDraft).toHaveBeenCalledWith('updated-token');
    await fireEvent.press(view.getByText('টোকেন সংরক্ষণ করুন'));
    expect(props.handleSaveGithubToken).toHaveBeenCalledTimes(1);

    await view.rerender(
      <SettingsDeveloperSection
        {...(buildProps({ settings: { onlineAI: true, developerMode: false, developerEngine: 'native' } }) as any)}
      />,
    );
    expect(view.getByText(/এই মোডে ফিচার পরিকল্পনা/)).toBeOnTheScreen();
  });

  it('shows the optional GitHub OAuth connect button when OAuth is enabled', async () => {
    const onConnectGithub = jest.fn();
    const view = await render(
      <SettingsDeveloperSection {...(buildProps({ githubOAuthEnabled: true, githubConnectedLogin: null, onConnectGithub }) as any)} />,
    );
    expect(view.getByText('GitHub সংযোগ (OAuth)')).toBeOnTheScreen();
    await fireEvent.press(view.getByLabelText('Connect with GitHub'));
    expect(onConnectGithub).toHaveBeenCalledTimes(1);
  });

  it('shows the optional Reverse Engineering extension toggle only in Developer Mode', async () => {
    const { props, view } = await renderSection();
    expect(view.getByText('Reverse Engineering · extension_rea (Optional)')).toBeOnTheScreen();
    expect(view.getByText(/Badboy নিজে থেকে কিছু download বা install করবে না/)).toBeOnTheScreen();
    expect(view.getByText(/Owner & user অনুমোদন লাগবে/)).toBeOnTheScreen();
    const toggle = view.getByLabelText('extension_rea ব্যবহার করুন');
    expect(toggle.props.value).toBe(false);
    await fireEvent(toggle, 'valueChange', true);
    expect(props.updateSettings).toHaveBeenCalledWith({ developerReaExtensionEnabled: true });

    await view.rerender(
      <SettingsDeveloperSection
        {...(buildProps({
          settings: { onlineAI: true, developerMode: true, developerEngine: 'native', developerReaExtensionEnabled: true },
        }) as any)}
      />,
    );
    expect(view.getByLabelText('extension_rea ব্যবহার করুন').props.value).toBe(true);

    await view.rerender(
      <SettingsDeveloperSection
        {...(buildProps({ settings: { onlineAI: true, developerMode: false, developerEngine: 'native' } }) as any)}
      />,
    );
    expect(view.queryByLabelText('extension_rea ব্যবহার করুন')).toBeNull();
    expect(view.queryByText('Reverse Engineering · extension_rea (Optional)')).toBeNull();
  });

  it('shows the connected GitHub login and disconnect action', async () => {
    const onDisconnectGithub = jest.fn();
    const view = await render(
      <SettingsDeveloperSection {...(buildProps({ githubOAuthEnabled: true, githubConnectedLogin: 'octocat', onDisconnectGithub }) as any)} />,
    );
    expect(view.getByText(/GitHub @octocat \(OAuth\) সংযুক্ত আছে/)).toBeOnTheScreen();
    await fireEvent.press(view.getByText('GitHub সংযোগ বিচ্ছিন্ন করুন'));
    expect(onDisconnectGithub).toHaveBeenCalledTimes(1);
  });
});
