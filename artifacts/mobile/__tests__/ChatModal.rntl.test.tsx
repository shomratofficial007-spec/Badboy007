import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { ChatModal } from '@/components/chat/ChatModal';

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

const insets = { top: 0, bottom: 0, left: 0, right: 0 };

const messages = [
  { id: '1', role: 'user' as const, content: 'আগের প্রশ্ন', createdAt: '2026-01-01T00:00:00.000Z' },
  { id: '2', role: 'assistant' as const, content: 'আগের উত্তর', createdAt: '2026-01-01T00:00:01.000Z' },
];

const baseProps = {
  mode: 'tools' as const,
  colors,
  insets,
  developerMode: false,
  messages,
  search: '',
  onChangeSearch: jest.fn(),
  onClose: jest.fn(),
  onOpenDeveloper: jest.fn(),
  onSelectTool: jest.fn(),
  onCaptureScreen: jest.fn(),
  onChooseAiStyle: jest.fn(),
  onShowCreativeOptions: jest.fn(),
  onRequestNewChat: jest.fn(),
  onConfirmNewChat: jest.fn(),
  onShareConversation: jest.fn(),
  onClearChat: jest.fn(),
};

describe('ChatModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the tools grid and fills the composer from a tool tile', async () => {
    await render(<ChatModal {...baseProps} />);

    expect(screen.getByText('Badboy AI Tools')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Code Helper'));

    expect(baseProps.onSelectTool).toHaveBeenCalledWith('Code Helper');
  });

  it('shows the developer platform only in developer mode', async () => {
    const { rerender } = await render(<ChatModal {...baseProps} />);
    expect(screen.queryByText('Developer Platform')).not.toBeOnTheScreen();

    await rerender(<ChatModal {...baseProps} developerMode />);
    await fireEvent.press(screen.getByLabelText('Open Developer Platform'));

    expect(baseProps.onOpenDeveloper).toHaveBeenCalledTimes(1);
  });

  it('wires the options sheet actions', async () => {
    await render(<ChatModal {...baseProps} mode="options" />);

    await fireEvent.press(screen.getByText('AI ব্যক্তিত্ব / উত্তর-স্টাইল'));
    await fireEvent.press(screen.getByText('গল্প, কবিতা, স্ক্রিপ্ট'));
    await fireEvent.press(screen.getByText('চ্যাট শেয়ার'));
    await fireEvent.press(screen.getByText('চ্যাট মুছুন'));

    expect(baseProps.onChooseAiStyle).toHaveBeenCalledTimes(1);
    expect(baseProps.onShowCreativeOptions).toHaveBeenCalledTimes(1);
    expect(baseProps.onShareConversation).toHaveBeenCalledTimes(1);
    expect(baseProps.onClearChat).toHaveBeenCalledTimes(1);
  });

  it('asks for confirmation before starting a new chat', async () => {
    await render(<ChatModal {...baseProps} mode="newChat" />);

    expect(screen.getByText('নতুন চ্যাট')).toBeOnTheScreen();
    expect(screen.getByText(/নতুন চ্যাট শুরু করতে চাও/)).toBeOnTheScreen();
    // The confirmation sheet must not render unrelated conversation history.
    expect(screen.queryByText('আগের প্রশ্ন')).not.toBeOnTheScreen();
    expect(screen.queryByText('আগের উত্তর')).not.toBeOnTheScreen();

    await fireEvent.press(screen.getByText('নতুন চ্যাট শুরু'));

    expect(baseProps.onConfirmNewChat).toHaveBeenCalledTimes(1);
  });

  it('does not render conversation history under the options sheet', async () => {
    await render(<ChatModal {...baseProps} mode="options" />);

    expect(screen.getByText('আরও অপশন')).toBeOnTheScreen();
    expect(screen.queryByText('আগের প্রশ্ন')).not.toBeOnTheScreen();
    expect(screen.queryByText('আগের উত্তর')).not.toBeOnTheScreen();
  });

  it('does not render conversation history under the tools sheet', async () => {
    await render(<ChatModal {...baseProps} mode="tools" />);

    expect(screen.getByText('Badboy AI Tools')).toBeOnTheScreen();
    expect(screen.queryByText('আগের প্রশ্ন')).not.toBeOnTheScreen();
    expect(screen.queryByText('আগের উত্তর')).not.toBeOnTheScreen();
  });

  it('filters the history by the search text and shows the empty state', async () => {
    const { rerender } = await render(<ChatModal {...baseProps} mode="search" />);
    expect(screen.getByText('আগের উত্তর')).toBeOnTheScreen();

    await rerender(<ChatModal {...baseProps} mode="search" search="নেই" />);

    expect(screen.queryByText('আগের উত্তর')).not.toBeOnTheScreen();
    expect(screen.getByText('কোনো মিল পাওয়া যায়নি।')).toBeOnTheScreen();
  });

  it('renders history entries and closes from the header', async () => {
    await render(<ChatModal {...baseProps} mode="history" />);

    expect(screen.getByText('আগের প্রশ্ন')).toBeOnTheScreen();
    expect(screen.getByText('আগের উত্তর')).toBeOnTheScreen();

    await fireEvent.press(screen.getByLabelText('বন্ধ করুন'));
    expect(baseProps.onClose).toHaveBeenCalledTimes(1);
  });

  it('fails closed on malformed content while searching', async () => {
    const malformedMessages = [
      { ...messages[0], id: '3', content: null as unknown as string },
      { ...messages[1], id: '4', content: { broken: true } as unknown as string },
    ];

    await render(
      <ChatModal {...baseProps} mode="search" search="কিছু" messages={malformedMessages} />,
    );

    expect(screen.getByText('কোনো মিল পাওয়া যায়নি।')).toBeOnTheScreen();
  });

  it('renders the empty label for non-string history content', async () => {
    await render(
      <ChatModal
        {...baseProps}
        mode="history"
        messages={[{ ...messages[0], content: { broken: true } as unknown as string }]}
      />,
    );

    expect(screen.getByText('বার্তা খালি')).toBeOnTheScreen();
  });
});
