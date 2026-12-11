import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { ChatWelcome } from '@/components/chat/ChatWelcome';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

const colors = {
  primary: '#00d9ff',
  primaryForeground: '#000',
  background: '#000',
  card: '#111',
  border: '#333',
  foreground: '#fff',
  mutedForeground: '#aaa',
  secondary: '#222',
};

describe('ChatWelcome', () => {
  it('renders the hero copy and artwork label', async () => {
    await render(<ChatWelcome colors={colors} onOpenTools={jest.fn()} />);

    expect(screen.getByText('Welcome to')).toBeOnTheScreen();
    expect(screen.getByText(/Ask anything, explore ideas, get help/)).toBeOnTheScreen();
    expect(screen.getByText('Powered by Multi-AI')).toBeOnTheScreen();
    expect(screen.getByLabelText('Badboy AI hooded character artwork')).toBeOnTheScreen();
  });

  it('shows the inline tool tiles and routes More Tools to the tools sheet', async () => {
    const onOpenTools = jest.fn();
    const onSelectTool = jest.fn();
    await render(<ChatWelcome colors={colors} onOpenTools={onOpenTools} onSelectTool={onSelectTool} />);

    for (const label of [
      'Image Generator', 'Code Helper', 'Creative Ideas', 'Study Helper',
      'General Chat', 'Music Assistant', 'Android Control', 'More Tools',
    ]) {
      expect(screen.getByText(label)).toBeOnTheScreen();
    }

    await fireEvent.press(screen.getByLabelText('Open tool Code Helper'));
    expect(onSelectTool).toHaveBeenCalledWith('Code Helper');

    await fireEvent.press(screen.getByLabelText('Open tool More Tools'));
    expect(onOpenTools).toHaveBeenCalledTimes(1);
  });
});
