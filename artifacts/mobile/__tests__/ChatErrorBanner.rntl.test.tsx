import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { ChatErrorBanner } from '@/components/chat/ChatErrorBanner';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));

const colors = {
  destructive: '#c00',
  destructiveForeground: '#fff',
};

describe('ChatErrorBanner', () => {
  it('shows the error without an owner login action by default', async () => {
    await render(<ChatErrorBanner colors={colors} error="নেটওয়ার্ক সমস্যা" />);

    expect(screen.getByText('নেটওয়ার্ক সমস্যা')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Owner Login খুলুন')).toBeNull();
  });

  it('hides the owner login action when it is explicitly off', async () => {
    await render(
      <ChatErrorBanner colors={colors} error="সাধারণ ত্রুটি" showOwnerLoginAction={false} />,
    );

    expect(screen.getByText('সাধারণ ত্রুটি')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Owner Login খুলুন' })).toBeNull();
  });

  it('opens owner login when that action is shown', async () => {
    const onOwnerLoginPress = jest.fn();
    await render(
      <ChatErrorBanner
        colors={colors}
        error="Owner login দরকার"
        showOwnerLoginAction
        onOwnerLoginPress={onOwnerLoginPress}
      />,
    );

    await fireEvent.press(screen.getByLabelText('Owner Login খুলুন'));

    expect(onOwnerLoginPress).toHaveBeenCalledTimes(1);
  });
});
