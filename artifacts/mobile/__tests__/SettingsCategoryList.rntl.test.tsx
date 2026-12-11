import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { SettingsCategoryList } from '@/components/settings/SettingsCategoryList';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

const colors = {
  foreground: '#fff',
  mutedForeground: '#aaa',
  border: '#333',
  card: '#111',
  primary: '#00d9ff',
  secondary: '#222',
  input: '#444',
};

const baseProps = {
  colors,
  searchQuery: '',
  onChangeSearch: jest.fn(),
  onSelectCategory: jest.fn(),
};

describe('SettingsCategoryList', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the search field and every category', async () => {
    await render(<SettingsCategoryList {...baseProps} />);

    expect(screen.getByLabelText('Search settings')).toBeOnTheScreen();
    expect(screen.getByText('Jarvis Assistant')).toBeOnTheScreen();
    expect(screen.getByText('AI & Models')).toBeOnTheScreen();
    expect(screen.getByText('More Settings')).toBeOnTheScreen();
    expect(screen.getByText('Account & Access')).toBeOnTheScreen();
    expect(screen.getByText('AI & Features')).toBeOnTheScreen();
    expect(screen.getAllByText('Appearance').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('App Management')).toBeOnTheScreen();
  });

  it('forwards search changes and category selection', async () => {
    await render(<SettingsCategoryList {...baseProps} />);

    await fireEvent.changeText(screen.getByLabelText('Search settings'), 'voice');
    await fireEvent.press(screen.getByText('Jarvis Assistant'));

    expect(baseProps.onChangeSearch).toHaveBeenCalledWith('voice');
    expect(baseProps.onSelectCategory).toHaveBeenCalledWith('jarvis');
  });

  it('filters categories by label, description or keywords', async () => {
    const { rerender } = await render(
      <SettingsCategoryList {...baseProps} searchQuery="voice" />,
    );
    expect(screen.getByText('Voice & Device')).toBeOnTheScreen();
    expect(screen.queryByText('AI & Models')).not.toBeOnTheScreen();

    await rerender(<SettingsCategoryList {...baseProps} searchQuery="github" />);
    expect(screen.getByText('Developer Mode')).toBeOnTheScreen();
    expect(screen.queryByText('Voice & Device')).not.toBeOnTheScreen();
  });

  it('shows an empty state when nothing matches', async () => {
    await render(<SettingsCategoryList {...baseProps} searchQuery="zzzz" />);

    expect(screen.getByText('No matching settings categories')).toBeOnTheScreen();
  });
});
