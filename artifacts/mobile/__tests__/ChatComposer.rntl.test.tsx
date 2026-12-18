import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { ChatComposer } from '@/components/chat/ChatComposer';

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

const attachment = {
  reference: {
    id: 'att-1',
    name: 'notes.txt',
    mimeType: 'text/plain',
    size: 12,
  },
};

const baseProps = {
  colors,
  insets,
  compactLayout: false,
  responsiveScale: 1,
  fontScale: 1,
  draft: '',
  onChangeDraft: jest.fn(),
  onSend: jest.fn(),
  onPickAttachment: jest.fn(),
  pendingAttachments: [] as typeof attachment[],
  onRemoveAttachment: jest.fn(),
  attachmentBusy: false,
  busy: false,
  voiceSessionMode: null as 'wake' | 'manual' | 'live' | null,
  listening: false,
  transcribing: false,
  voiceInputEnabled: true,
  voiceProcessingConsent: true,
  onToggleVoice: jest.fn(),
  onStartLiveVoice: jest.fn(),
  onStopLiveVoice: jest.fn(),
};

describe('ChatComposer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the input, attach and live-voice actions for an empty draft', async () => {
    await render(<ChatComposer {...baseProps} />);

    expect(screen.getByTestId('chat-input')).toBeOnTheScreen();
    expect(screen.getByTestId('chat-attach')).toBeOnTheScreen();
    expect(screen.getByLabelText('ভয়েস অন করুন')).toBeOnTheScreen();
    expect(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন')).toBeOnTheScreen();
    expect(screen.queryByTestId('chat-send')).not.toBeOnTheScreen();
  });

  it('shows send for a non-empty draft and forwards the press', async () => {
    await render(<ChatComposer {...baseProps} draft="হ্যালো" />);

    await fireEvent.press(screen.getByTestId('chat-send'));

    expect(baseProps.onSend).toHaveBeenCalledTimes(1);
  });

  it('forwards draft changes to the parent', async () => {
    await render(<ChatComposer {...baseProps} />);

    await fireEvent.changeText(screen.getByTestId('chat-input'), 'হ্যালো');

    expect(baseProps.onChangeDraft).toHaveBeenCalledWith('হ্যালো');
  });

  it('renders attachment chips and removes them through the callback', async () => {
    await render(<ChatComposer {...baseProps} pendingAttachments={[attachment]} />);

    expect(screen.getByText('notes.txt ×')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('notes.txt সরান'));

    expect(baseProps.onRemoveAttachment).toHaveBeenCalledWith(attachment);
  });

  it('disables voice controls without consent', async () => {
    await render(
      <ChatComposer {...baseProps} voiceInputEnabled={false} voiceProcessingConsent={false} />,
    );

    expect(screen.getByLabelText('ভয়েস অন করুন')).toBeDisabled();
    expect(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন')).toBeDisabled();
  });

  it('switches the dictation label while listening or transcribing', async () => {
    const { rerender } = await render(
      <ChatComposer {...baseProps} listening voiceSessionMode="manual" />,
    );
    expect(screen.getByLabelText('ভয়েস গ্রহণ বন্ধ করুন')).toBeOnTheScreen();

    await rerender(<ChatComposer {...baseProps} transcribing />);
    expect(screen.getByLabelText('কথা রূপান্তর হচ্ছে')).toBeOnTheScreen();
  });

  it('shows the active live-voice state and stop action', async () => {
    await render(<ChatComposer {...baseProps} voiceSessionMode="wake" />);

    expect(screen.getByLabelText('লাইভ ভয়েস কথোপকথন চলছে')).toBeDisabled();
    expect(screen.getByLabelText('লাইভ ভয়েস কথোপকথন বন্ধ করুন')).toBeOnTheScreen();
  });

  it('uses separate start and stop handlers so phone-off never restarts a session', async () => {
    const onStartLiveVoice = jest.fn();
    const onStopLiveVoice = jest.fn();
    const { rerender } = await render(
      <ChatComposer
        {...baseProps}
        onStartLiveVoice={onStartLiveVoice}
        onStopLiveVoice={onStopLiveVoice}
      />,
    );

    await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন শুরু করুন'));
    expect(onStartLiveVoice).toHaveBeenCalledTimes(1);
    expect(onStopLiveVoice).not.toHaveBeenCalled();

    await rerender(
      <ChatComposer
        {...baseProps}
        voiceSessionMode="live"
        onStartLiveVoice={onStartLiveVoice}
        onStopLiveVoice={onStopLiveVoice}
      />,
    );
    await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন বন্ধ করুন'));
    expect(onStopLiveVoice).toHaveBeenCalledTimes(1);
    expect(onStartLiveVoice).toHaveBeenCalledTimes(1);
  });

  it('keeps phone-off bound to stop while a reply is generating or ready to send', async () => {
    const onStartLiveVoice = jest.fn();
    const onStopLiveVoice = jest.fn();
    const { rerender } = await render(
      <ChatComposer
        {...baseProps}
        voiceSessionMode="live"
        busy
        onStopGenerating={jest.fn()}
        onStartLiveVoice={onStartLiveVoice}
        onStopLiveVoice={onStopLiveVoice}
      />,
    );

    await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন বন্ধ করুন'));
    expect(onStopLiveVoice).toHaveBeenCalledTimes(1);

    await rerender(
      <ChatComposer
        {...baseProps}
        voiceSessionMode="live"
        draft="উত্তর"
        onStartLiveVoice={onStartLiveVoice}
        onStopLiveVoice={onStopLiveVoice}
      />,
    );
    await fireEvent.press(screen.getByLabelText('লাইভ ভয়েস কথোপকথন বন্ধ করুন'));
    expect(onStopLiveVoice).toHaveBeenCalledTimes(2);
    expect(onStartLiveVoice).not.toHaveBeenCalled();
  });

  it('switches send to a stop action while the assistant is generating', async () => {
    const onStopGenerating = jest.fn();
    await render(
      <ChatComposer {...baseProps} draft="" busy onStopGenerating={onStopGenerating} />,
    );

    expect(screen.queryByTestId('chat-send')).not.toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('উত্তর তৈরি বন্ধ করুন'));
    expect(onStopGenerating).toHaveBeenCalledTimes(1);
  });

  it('disables send while the assistant is busy', async () => {
    await render(<ChatComposer {...baseProps} draft="উত্তর" busy />);

    expect(screen.getByTestId('chat-send')).toBeDisabled();
  });
});
