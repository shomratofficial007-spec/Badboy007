import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';

import { ChatMessageItem, type ChatMessageItemColors } from '@/components/chat/ChatMessageItem';
import type { ChatMessage } from '@/lib/assistant/types';

const colors: ChatMessageItemColors = {
  primary: '#00d9ff',
  primaryForeground: '#000',
  card: '#111',
  border: '#333',
  foreground: '#fff',
  mutedForeground: '#aaa',
  secondary: '#222',
  destructive: '#f44',
};

const userMessage: ChatMessage = {
  id: 'u1',
  role: 'user',
  content: 'হ্যালো Badboy',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const assistantMessage: ChatMessage = {
  id: 'a1',
  role: 'assistant',
  content: 'এটি একটি উত্তর',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const baseProps = {
  colors,
  busy: false,
  voiceOutputEnabled: true,
  speakingMessageId: null,
  onOpenYouTube: jest.fn(),
  onPlayMessage: jest.fn(),
  onShareMessage: jest.fn(),
  onExpertReview: jest.fn(),
  onRegenerate: jest.fn(),
};

describe('ChatMessageItem', () => {
  it('renders a user message without assistant actions', async () => {
    await render(<ChatMessageItem {...baseProps} item={userMessage} />);

    expect(screen.getByText('হ্যালো Badboy')).toBeOnTheScreen();
    expect(screen.queryByLabelText('উত্তর শেয়ার করুন')).not.toBeOnTheScreen();
    expect(screen.queryByLabelText('Expert Review-এ পাঠান')).not.toBeOnTheScreen();
  });

  it('renders assistant actions and sends the answer to Expert Review', async () => {
    const onExpertReview = jest.fn();
    await render(
      <ChatMessageItem {...baseProps} item={assistantMessage} onExpertReview={onExpertReview} />,
    );

    expect(screen.getByText('এটি একটি উত্তর')).toBeOnTheScreen();
    expect(screen.getByLabelText('উত্তর পড়ে শুনুন')).toBeOnTheScreen();
    expect(screen.getByLabelText('উত্তর শেয়ার করুন')).toBeOnTheScreen();
    expect(screen.getByLabelText('উত্তর আবার তৈরি করুন')).toBeOnTheScreen();

    await fireEvent.press(screen.getByLabelText('Expert Review-এ পাঠান'));
    expect(onExpertReview).toHaveBeenCalledWith('এটি একটি উত্তর');
  });

  it('wraps the assistant action row so actions stay inside the bubble on narrow screens', async () => {
    await render(<ChatMessageItem {...baseProps} item={assistantMessage} />);

    // Regression (real device, 1080px OPPO): without flexWrap the four
    // actions overflowed the bubble and "আবার উত্তর" was clipped off-screen.
    const actionsStyle = StyleSheet.flatten(
      screen.getByLabelText('উত্তর শেয়ার করুন').parent?.props.style,
    );
    expect(actionsStyle?.flexWrap).toBe('wrap');
  });

  it('shows the thinking placeholder for an empty busy assistant message', async () => {
    await render(
      <ChatMessageItem
        {...baseProps}
        item={{ ...assistantMessage, content: '' }}
        busy
      />,
    );

    expect(screen.getByText('Badboy ভাবছে…')).toBeOnTheScreen();
  });

  it('renders a YouTube action and opens the detected intent', async () => {
    const onOpenYouTube = jest.fn();
    await render(
      <ChatMessageItem
        {...baseProps}
        item={{ ...assistantMessage, content: 'play demo song on youtube' }}
        onOpenYouTube={onOpenYouTube}
      />,
    );

    await fireEvent.press(screen.getByLabelText('YouTube-এ demo খুলুন'));
    expect(onOpenYouTube).toHaveBeenCalledWith(
      expect.stringContaining('youtube.com/results?search_query=demo'),
      expect.stringContaining('vnd.youtube://results?search_query=demo'),
    );
  });

  it('plays YouTube inside the app when onPlayYouTubeInApp is provided', async () => {
    const onOpenYouTube = jest.fn();
    const onPlayYouTubeInApp = jest.fn();
    await render(
      <ChatMessageItem
        {...baseProps}
        item={{ ...assistantMessage, content: 'play demo song on youtube' }}
        onOpenYouTube={onOpenYouTube}
        onPlayYouTubeInApp={onPlayYouTubeInApp}
      />,
    );

    await fireEvent.press(screen.getByLabelText('YouTube-এ demo খুলুন'));
    expect(onPlayYouTubeInApp).toHaveBeenCalledWith('demo');
    expect(onOpenYouTube).not.toHaveBeenCalled();
  });

  it('renders attachment chips and hides listen when voice output is off', async () => {
    await render(
      <ChatMessageItem
        {...baseProps}
        voiceOutputEnabled={false}
        item={{
          ...assistantMessage,
          attachments: [
            { id: 'att-1', name: 'notes.txt', mimeType: 'text/plain', size: 12 },
          ],
        }}
      />,
    );

    expect(screen.getByText('notes.txt')).toBeOnTheScreen();
    expect(screen.queryByLabelText('উত্তর পড়ে শুনুন')).not.toBeOnTheScreen();
    expect(screen.getByLabelText('উত্তর শেয়ার করুন')).toBeOnTheScreen();
  });

  it('switches the listen action to stop while the message is speaking', async () => {
    await render(
      <ChatMessageItem
        {...baseProps}
        item={assistantMessage}
        speakingMessageId={assistantMessage.id}
      />,
    );

    expect(screen.getByLabelText('পড়া বন্ধ করুন')).toBeOnTheScreen();
  });

  it('disables assistant share and regenerate actions while a reply is generating', async () => {
    await render(<ChatMessageItem {...baseProps} item={assistantMessage} busy />);

    expect(screen.getByLabelText('উত্তর শেয়ার করুন')).toBeDisabled();
    expect(screen.getByLabelText('উত্তর আবার তৈরি করুন')).toBeDisabled();
  });

  it('fails closed when a malformed message has non-string content', async () => {
    await render(
      <ChatMessageItem
        {...baseProps}
        item={{ ...assistantMessage, content: null as unknown as string }}
      />,
    );

    expect(screen.queryByLabelText('উত্তর শেয়ার করুন')).not.toBeOnTheScreen();
  });
});
