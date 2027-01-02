import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';

import { SettingsJarvisSection } from '@/components/settings/SettingsJarvisSection';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

const colors = {
  primary: '#00d9ff',
  foreground: '#fff',
  mutedForeground: '#aaa',
  border: '#333',
  secondary: '#222',
  secondaryForeground: '#fff',
};
const styles = {};
const sectionCard = {};
const idleMonitoring = {
  monitoringStatus: { active: false, intervalSec: 60, endsAtMs: 0, remainingMs: 0, captureCount: 0 },
  monitoringDurationMin: 5,
  monitoringIntervalSec: 60,
  onSelectMonitoringDuration: jest.fn(),
  onSelectMonitoringInterval: jest.fn(),
  onStartMonitoring: jest.fn(),
  onStopMonitoring: jest.fn(),
  onSendMonitoringCaptures: jest.fn(),
  onClearMonitoringCaptures: jest.fn(),
};

describe('SettingsJarvisSection', () => {
  it('forwards bubble and screen-awareness actions for enabled state', async () => {
    const onStartBubble = jest.fn();
    const onStopBubble = jest.fn();
    const onConfigureScreenAwareness = jest.fn();
    const onScreenContextAutoSendChange = jest.fn();
    const view = await render(
      <SettingsJarvisSection
        colors={colors}
        styles={styles}
        sectionCard={sectionCard}
        settings={{ floatingAssistantEnabled: true, screenContextAutoSend: true } as never}
        screenAwarenessEnabled
        overlayPermissionGranted
        recordSettingsSection={() => jest.fn()}
        onStartBubble={onStartBubble}
        onStopBubble={onStopBubble}
        onConfigureScreenAwareness={onConfigureScreenAwareness}
        onGrantOverlayPermission={jest.fn()}
        onScreenContextAutoSendChange={onScreenContextAutoSendChange}
        {...idleMonitoring}
      />,
    );

    expect(view.getByText('Screen Awareness · Enabled')).toBeOnTheScreen();
    expect(view.getByText('Screen Context Auto-send')).toBeOnTheScreen();
    const autoSendSwitch = view.getByLabelText('Screen Context Auto-send');
    expect(autoSendSwitch.props.value).toBe(true);
    expect(view.getByText('Display over other apps · Granted')).toBeOnTheScreen();
    expect(view.queryByText('Grant Overlay Permission')).toBeNull();
    expect(view.getByText(/Floating bubble: On/)).toBeOnTheScreen();

    await fireEvent.press(view.getByText('Start Bubble'));
    await fireEvent.press(view.getByText('Stop Bubble'));
    await fireEvent.press(view.getByText('Configure Screen Awareness'));
    expect(onStartBubble).toHaveBeenCalledTimes(1);
    expect(onStopBubble).toHaveBeenCalledTimes(1);
    expect(onConfigureScreenAwareness).toHaveBeenCalledTimes(1);
  });

  it('renders disabled screen awareness and floating bubble state', async () => {
    const onGrantOverlayPermission = jest.fn();
    const view = await render(
      <SettingsJarvisSection
        colors={colors}
        styles={styles}
        sectionCard={sectionCard}
        settings={{ floatingAssistantEnabled: false, screenContextAutoSend: false } as never}
        screenAwarenessEnabled={false}
        overlayPermissionGranted={false}
        recordSettingsSection={() => jest.fn()}
        onStartBubble={jest.fn()}
        onStopBubble={jest.fn()}
        onConfigureScreenAwareness={jest.fn()}
        onGrantOverlayPermission={onGrantOverlayPermission}
        onScreenContextAutoSendChange={jest.fn()}
        {...idleMonitoring}
      />,
    );

    expect(view.getByText('Screen Awareness · Not enabled')).toBeOnTheScreen();
    expect(view.getByText(/Floating bubble: Off/)).toBeOnTheScreen();
    expect(view.getByText('Display over other apps · Not granted')).toBeOnTheScreen();
    expect(view.getByLabelText('Screen Context Auto-send').props.value).toBe(false);
    await fireEvent.press(view.getByText('Grant Overlay Permission'));
    expect(onGrantOverlayPermission).toHaveBeenCalledTimes(1);
  });

  it('forwards monitoring duration, interval, start and send actions', async () => {
    const onSelectMonitoringDuration = jest.fn();
    const onSelectMonitoringInterval = jest.fn();
    const onStartMonitoring = jest.fn();
    const onSendMonitoringCaptures = jest.fn();
    const onClearMonitoringCaptures = jest.fn();
    const view = await render(
      <SettingsJarvisSection
        colors={colors}
        styles={styles}
        sectionCard={sectionCard}
        settings={{ floatingAssistantEnabled: false } as never}
        screenAwarenessEnabled
        overlayPermissionGranted
        recordSettingsSection={() => jest.fn()}
        onStartBubble={jest.fn()}
        onStopBubble={jest.fn()}
        onConfigureScreenAwareness={jest.fn()}
        onGrantOverlayPermission={jest.fn()}
        onScreenContextAutoSendChange={jest.fn()}
        monitoringStatus={{ active: false, intervalSec: 60, endsAtMs: 0, remainingMs: 0, captureCount: 2 }}
        monitoringDurationMin={5}
        monitoringIntervalSec={60}
        onSelectMonitoringDuration={onSelectMonitoringDuration}
        onSelectMonitoringInterval={onSelectMonitoringInterval}
        onStartMonitoring={onStartMonitoring}
        onStopMonitoring={jest.fn()}
        onSendMonitoringCaptures={onSendMonitoringCaptures}
        onClearMonitoringCaptures={onClearMonitoringCaptures}
      />,
    );

    expect(view.getByText(/Screen Monitoring · বন্ধ · 2টি capture জমা আছে/)).toBeOnTheScreen();
    await fireEvent.press(view.getByLabelText('Monitoring duration 15 minutes'));
    await fireEvent.press(view.getByLabelText('Monitoring interval 120 seconds'));
    expect(onSelectMonitoringDuration).toHaveBeenCalledWith(15);
    expect(onSelectMonitoringInterval).toHaveBeenCalledWith(120);

    await fireEvent.press(view.getByText('Start Monitoring'));
    expect(onStartMonitoring).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByText('Chat-এ পাঠান'));
    expect(onSendMonitoringCaptures).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByText('Captures Clear'));
    expect(onClearMonitoringCaptures).toHaveBeenCalledTimes(1);
  });

  it('shows remaining time and stop action while monitoring is active', async () => {
    const onStopMonitoring = jest.fn();
    const view = await render(
      <SettingsJarvisSection
        colors={colors}
        styles={styles}
        sectionCard={sectionCard}
        settings={{ floatingAssistantEnabled: false } as never}
        screenAwarenessEnabled
        overlayPermissionGranted
        recordSettingsSection={() => jest.fn()}
        onStartBubble={jest.fn()}
        onStopBubble={jest.fn()}
        onConfigureScreenAwareness={jest.fn()}
        onGrantOverlayPermission={jest.fn()}
        onScreenContextAutoSendChange={jest.fn()}
        monitoringStatus={{ active: true, intervalSec: 60, endsAtMs: 999, remainingMs: 125_000, captureCount: 3 }}
        monitoringDurationMin={5}
        monitoringIntervalSec={60}
        onSelectMonitoringDuration={jest.fn()}
        onSelectMonitoringInterval={jest.fn()}
        onStartMonitoring={jest.fn()}
        onStopMonitoring={onStopMonitoring}
        onSendMonitoringCaptures={jest.fn()}
        onClearMonitoringCaptures={jest.fn()}
      />,
    );

    expect(view.getByText(/Screen Monitoring · চলছে — বাকি 2:05 · 3টি capture/)).toBeOnTheScreen();
    await fireEvent.press(view.getByText('Stop Monitoring'));
    expect(onStopMonitoring).toHaveBeenCalledTimes(1);
  });

  it('renders routine controls and saves briefing time and deadline threshold', async () => {
    const onSaveBriefingRoutine = jest.fn();
    const onSaveDeadlineThreshold = jest.fn();
    const view = await render(
      <SettingsJarvisSection
        colors={colors}
        styles={styles}
        sectionCard={sectionCard}
        settings={{ floatingAssistantEnabled: false } as never}
        screenAwarenessEnabled={false}
        overlayPermissionGranted={false}
        recordSettingsSection={() => jest.fn()}
        onStartBubble={jest.fn()}
        onStopBubble={jest.fn()}
        onConfigureScreenAwareness={jest.fn()}
        onGrantOverlayPermission={jest.fn()}
        onScreenContextAutoSendChange={jest.fn()}
        {...idleMonitoring}
        jarvisRoutines={{
          briefing: { enabled: true, hour: 8, minute: 0, timezone: 'Asia/Kolkata' },
          deadlineHours: 24,
        }}
        onSaveBriefingRoutine={onSaveBriefingRoutine}
        onSaveDeadlineThreshold={onSaveDeadlineThreshold}
      />,
    );

    expect(view.getByText('Jarvis Proactive Routines')).toBeOnTheScreen();
    expect(view.getByText('Timezone: Asia/Kolkata')).toBeOnTheScreen();
    expect(view.getByLabelText('Briefing time').props.children).toBe('08:00');
    await fireEvent.press(view.getByLabelText('Briefing hour +'));
    expect(view.getByLabelText('Briefing time').props.children).toBe('09:00');
    await fireEvent.press(view.getByLabelText('Save briefing routine'));
    expect(onSaveBriefingRoutine).toHaveBeenCalledWith({
      enabled: true, hour: 9, minute: 0, timezone: 'Asia/Kolkata',
    });
    await fireEvent.press(view.getByLabelText('Deadline threshold 48 hours'));
    expect(onSaveDeadlineThreshold).toHaveBeenCalledWith(48);
  });
});
