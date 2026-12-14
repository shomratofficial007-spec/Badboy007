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
      />,
    );

    expect(view.getByText('Screen Awareness · Not enabled')).toBeOnTheScreen();
    expect(view.getByText(/Floating bubble: Off/)).toBeOnTheScreen();
    expect(view.getByText('Display over other apps · Not granted')).toBeOnTheScreen();
    expect(view.getByLabelText('Screen Context Auto-send').props.value).toBe(false);
    await fireEvent.press(view.getByText('Grant Overlay Permission'));
    expect(onGrantOverlayPermission).toHaveBeenCalledTimes(1);
  });
});
