import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { SettingSwitch } from '@/components/settings/SettingSwitch';

const colors = {
  foreground: '#fff',
  mutedForeground: '#aaa',
  border: '#333',
  card: '#111',
  primary: '#00d9ff',
  primaryForeground: '#000',
  secondary: '#222',
  input: '#444',
};

const baseProps = {
  colors,
  title: 'Voice Input',
  subtitle: 'মাইক্রোফোন দিয়ে কথা থেকে লেখা তৈরি।',
  value: false,
  onValueChange: jest.fn(),
};

describe('SettingSwitch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the title, subtitle and switch state', async () => {
    const { rerender } = await render(<SettingSwitch {...baseProps} />);

    expect(screen.getByText('Voice Input')).toBeOnTheScreen();
    expect(screen.getByText('মাইক্রোফোন দিয়ে কথা থেকে লেখা তৈরি।')).toBeOnTheScreen();
    expect(screen.getByLabelText('Voice Input').props.value).toBe(false);
    // Note: thumbColor regression (thumb used colors.card and blended into
    // the row on device) is not asserted here — RNTL v14 does not expose the
    // native Switch thumbColor prop; the fix follows plugins.tsx instead.

    await rerender(<SettingSwitch {...baseProps} value />);
    expect(screen.getByLabelText('Voice Input').props.value).toBe(true);
  });

  it('forwards value changes', async () => {
    await render(<SettingSwitch {...baseProps} />);

    await fireEvent(screen.getByLabelText('Voice Input'), 'valueChange', true);

    expect(baseProps.onValueChange).toHaveBeenCalledWith(true);
  });
});
