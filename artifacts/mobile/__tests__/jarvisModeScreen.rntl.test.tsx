import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import JarvisModeScreen from '@/app/jarvis-mode';
import { requestOwnerJson } from '@/lib/assistant/ownerJsonRequest';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ canGoBack: () => true, back: jest.fn(), replace: jest.fn() }),
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View };
});
jest.mock('@/lib/assistant/ownerJsonRequest', () => ({
  requestOwnerJson: jest.fn(),
  apiUrl: jest.fn(() => 'https://example.invalid/api'),
}));

const mockedRequest = requestOwnerJson as unknown as jest.Mock;

const EMPTY_BRIEFING = {
  generatedAt: '2026-12-31T10:00:00.000Z',
  mode: 'off',
  enabled: false,
  summary: 'Jarvis is off: no briefings and no proactive alerts are delivered.',
  memoryCount: 0,
  activeRoutines: 0,
  enabledInternalSkills: 3,
  githubConnected: false,
  unreadDeliveries: [],
  commitments: [],
  nextActions: ['Turn Jarvis on from the bubble to receive briefings and proactive alerts.'],
};

type Handler = Record<string, unknown>;

/** Sections every screen load fetches; tests override them when they care. */
const DEFAULT_HANDLERS: Handler = {
  'GET /jarvis/commitments': { commitments: [] },
  'GET /jarvis/alerts/pending': { alerts: [], deliveredNow: 0 },
};

function respondWith(handlers: Handler) {
  mockedRequest.mockImplementation(async (path: string, method: string, body?: Record<string, unknown>) => {
    const key = `${method} ${path}`;
    const value = key in handlers ? handlers[key] : DEFAULT_HANDLERS[key];
    if (typeof value === 'function') return (value as (arg?: Record<string, unknown>) => unknown)(body);
    if (value instanceof Error) throw value;
    if (value === undefined) throw new Error(`unexpected call ${key}`);
    return value;
  });
}

function callsTo(path: string, method: string): Array<Record<string, unknown>> {
  return mockedRequest.mock.calls
    .filter((call) => call[0] === path && call[1] === method)
    .map((call) => (call[2] ?? {}) as Record<string, unknown>);
}

describe('JarvisModeScreen', () => {
  it('loads the mode and briefing and marks unread briefings as read', async () => {
    const briefing = {
      ...EMPTY_BRIEFING,
      mode: 'ambient',
      enabled: true,
      summary: 'Jarvis is in ambient mode. 4 project memories saved.',
      memoryCount: 4,
      unreadDeliveries: [
        { id: 'd1', kind: 'briefing', title: 'Jarvis briefing — ambient', body: 'All quiet.', mode: 'ambient', createdAt: '2026-12-31T06:17:00.000Z' },
      ],
      commitments: ['Ship on Friday'],
      nextActions: [],
    };
    respondWith({
      'GET /jarvis/state': { mode: 'ambient', updatedAt: '2026-12-31T09:00:00.000Z' },
      'GET /jarvis/briefing': briefing,
      'POST /jarvis/briefing': () => {
        briefing.unreadDeliveries = [];
        return { markedRead: 1 };
      },
      'GET /jarvis/commitments': {
        commitments: [
          { id: 'm1', content: 'Ship on Friday', source: 'jarvis', createdAt: '2026-12-31T06:00:00.000Z', updatedAt: '2026-12-31T06:00:00.000Z' },
        ],
      },
      'GET /jarvis/alerts/pending': { alerts: [], deliveredNow: 0 },
    });

    await render(<JarvisModeScreen />);

    await waitFor(() => expect(screen.getByText('Jarvis · Ambient')).toBeOnTheScreen());
    expect(screen.getByText('Idle — প্রস্তুত, context ধরে সাহায্য করবে।')).toBeOnTheScreen();
    expect(screen.getByLabelText('Jarvis power').props.value).toBe(true);
    expect(screen.getByText(/Memories: 4/)).toBeOnTheScreen();
    expect(screen.getByText(/^Briefing · Jarvis briefing — ambient/)).toBeOnTheScreen();
    expect(screen.getByText('Ship on Friday')).toBeOnTheScreen();
    expect(screen.getByText('1 saved')).toBeOnTheScreen();
    expect(screen.getByText('Ambient')).toBeOnTheScreen();

    await fireEvent.press(screen.getByLabelText('Mark Jarvis briefings as read'));
    await waitFor(() => expect(mockedRequest).toHaveBeenCalledWith('/jarvis/briefing', 'POST', { action: 'markRead' }));
    await waitFor(() => expect(screen.queryByText(/^Briefing · Jarvis briefing/)).toBeNull());
    expect(screen.queryByLabelText('Mark Jarvis briefings as read')).toBeNull();
  });

  it('runs the router, shows a dismissible skill-used chip and clears the input', async () => {
    respondWith({
      'GET /jarvis/state': { mode: 'ambient', updatedAt: null },
      'GET /jarvis/briefing': EMPTY_BRIEFING,
      'POST /jarvis/answer': {
        status: 'completed',
        reply: '{"results":[]}',
        skillId: 'web_information',
        skillName: 'Web & Information Gathering',
        toolName: 'websearch',
        trusted: true,
      },
    });

    await render(<JarvisModeScreen />);
    await waitFor(() => expect(screen.getByText('Jarvis · Ambient')).toBeOnTheScreen());

    await fireEvent.changeText(screen.getByLabelText('Message for Jarvis'), 'search the web for news');
    await fireEvent.press(screen.getByLabelText('Send to Jarvis'));

    await waitFor(() => expect(mockedRequest).toHaveBeenCalledWith('/jarvis/answer', 'POST', { message: 'search the web for news' }));
    await waitFor(() => expect(screen.getByText('Skill used · Web & Information Gathering')).toBeOnTheScreen());
    expect(screen.getByText('{"results":[]}')).toBeOnTheScreen();
    expect(screen.getByText('Result')).toBeOnTheScreen();
    expect(screen.getByLabelText('Message for Jarvis').props.value).toBe('');

    await fireEvent.press(screen.getByLabelText('Dismiss skill chip'));
    expect(screen.queryByText('Skill used · Web & Information Gathering')).toBeNull();
  });

  it('shows the Owner & user approval message for a state-changing ask without running it', async () => {
    respondWith({
      'GET /jarvis/state': { mode: 'ambient', updatedAt: null },
      'GET /jarvis/briefing': EMPTY_BRIEFING,
      'POST /jarvis/answer': {
        status: 'needs_approval',
        reply: 'Owner & user approval required: Pet Pack — Generate pet pack changes state, so Jarvis does not run it on its own.',
        skillId: 'pet_pack',
        skillName: 'Pet Pack',
        toolName: 'pet_generate',
      },
    });

    await render(<JarvisModeScreen />);
    await waitFor(() => expect(screen.getByText('Jarvis · Ambient')).toBeOnTheScreen());

    await fireEvent.changeText(screen.getByLabelText('Message for Jarvis'), 'make me a pet pack');
    await fireEvent.press(screen.getByLabelText('Send to Jarvis'));

    await waitFor(() => expect(screen.getByText(/Owner & user approval required/)).toBeOnTheScreen());
    expect(screen.getByText('Owner & user approval · Pet Pack')).toBeOnTheScreen();
    expect(screen.getByText('Result')).toBeOnTheScreen();
    expect(callsTo('/jarvis/answer', 'POST')).toHaveLength(1);
  });

  it('keeps ordinary chat out of the router and explains the fallback honestly', async () => {
    respondWith({
      'GET /jarvis/state': { mode: 'off', updatedAt: null },
      'GET /jarvis/briefing': EMPTY_BRIEFING,
      'POST /jarvis/answer': { status: 'no_route', reply: '' },
    });

    await render(<JarvisModeScreen />);
    await waitFor(() => expect(screen.getByText('Jarvis · বন্ধ')).toBeOnTheScreen());
    expect(screen.getByText('Jarvis বন্ধ — কোনো briefing বা proactive alert যাবে না।')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('Message for Jarvis'), 'hello badboy');
    await fireEvent.press(screen.getByLabelText('Send to Jarvis'));

    await waitFor(() => expect(screen.getByText(/Jarvis router কোনো skill ব্যবহার করেনি/)).toBeOnTheScreen());
    expect(screen.getByLabelText('Message for Jarvis').props.value).toBe('hello badboy');
    expect(screen.queryByText(/^Skill used/)).toBeNull();
  });

  it('writes power and quiet mode changes to the Worker', async () => {
    respondWith({
      'GET /jarvis/state': { mode: 'off', updatedAt: null },
      'GET /jarvis/briefing': EMPTY_BRIEFING,
      'POST /jarvis/state': (body?: Record<string, unknown>) => ({ mode: (body as { mode: string }).mode, updatedAt: 'now' }),
    });

    await render(<JarvisModeScreen />);
    await waitFor(() => expect(screen.getByText('Jarvis · বন্ধ')).toBeOnTheScreen());

    await fireEvent(screen.getByLabelText('Jarvis power'), 'valueChange', true);
    await waitFor(() => expect(callsTo('/jarvis/state', 'POST')).toContainEqual({ mode: 'ambient' }));
    await waitFor(() => expect(screen.getByText('Jarvis · Ambient')).toBeOnTheScreen());

    await fireEvent(screen.getByLabelText('Jarvis quiet mode'), 'valueChange', true);
    await waitFor(() => expect(callsTo('/jarvis/state', 'POST')).toContainEqual({ mode: 'quiet' }));
    await waitFor(() => expect(screen.getByText('Jarvis · Quiet')).toBeOnTheScreen());
  });

  it('shows an honest error instead of an empty screen when loading fails', async () => {
    respondWith({
      'GET /jarvis/state': new Error('network down'),
      'GET /jarvis/briefing': EMPTY_BRIEFING,
    });

    await render(<JarvisModeScreen />);
    await waitFor(() => expect(screen.getByText('network down')).toBeOnTheScreen());
    expect(screen.getByText('Jarvis · বন্ধ')).toBeOnTheScreen();
  });

  it('lists proactive alerts from the queue and dismisses one', async () => {
    const alerts = [
      {
        id: 'terminal_job-job-1',
        kind: 'skill_job_failed',
        payload: { title: 'Terminal command failed', body: '"pnpm build" exited with code 2.' },
        createdAt: '2026-12-31T06:17:00.000Z',
      },
      {
        id: 'r1',
        kind: 'reminder',
        payload: { title: 'Reminder', message: 'Call the sponsor' },
        createdAt: '2026-12-31T06:00:00.000Z',
      },
    ];
    respondWith({
      'GET /jarvis/state': { mode: 'ambient', updatedAt: null },
      'GET /jarvis/briefing': EMPTY_BRIEFING,
      'GET /jarvis/alerts/pending': { alerts, deliveredNow: 2 },
      'POST /jarvis/alerts/terminal_job-job-1/dismiss': { id: 'terminal_job-job-1', dismissed: true },
    });

    await render(<JarvisModeScreen />);
    await waitFor(() => expect(screen.getByText('Proactive alerts')).toBeOnTheScreen());
    expect(screen.getByText('2 pending')).toBeOnTheScreen();
    expect(screen.getByText('Job failed')).toBeOnTheScreen();
    expect(screen.getByText('Terminal command failed — "pnpm build" exited with code 2.')).toBeOnTheScreen();
    expect(screen.getByText('Reminder — Call the sponsor')).toBeOnTheScreen();

    await fireEvent.press(screen.getByLabelText('Dismiss alert terminal_job-job-1'));
    await waitFor(() =>
      expect(mockedRequest).toHaveBeenCalledWith('/jarvis/alerts/terminal_job-job-1/dismiss', 'POST'),
    );
    await waitFor(() => expect(screen.queryByLabelText('Dismiss alert terminal_job-job-1')).toBeNull());
    expect(screen.getByText('1 pending')).toBeOnTheScreen();
    expect(screen.getByText('Reminder — Call the sponsor')).toBeOnTheScreen();
  });

  it('renders structured deadlines with their source and never guesses one', async () => {
    respondWith({
      'GET /jarvis/state': { mode: 'ambient', updatedAt: null },
      'GET /jarvis/briefing': {
        ...EMPTY_BRIEFING,
        pendingAlerts: 1,
        upcomingDeadlines: [{ alertId: 'a9', title: 'Sponsor reply due', at: '2027-01-02T18:00:00.000Z' }],
        deadlineSource: "jarvis_pending_alerts.kind='deadline_soon' payload.at (structured ISO timestamp only)",
      },
      'GET /jarvis/alerts/pending': { alerts: [], deliveredNow: 0 },
    });

    await render(<JarvisModeScreen />);
    await waitFor(() => expect(screen.getByText('Upcoming deadlines')).toBeOnTheScreen());
    expect(screen.getByText('Sponsor reply due — 2027-01-02 18:00 UTC')).toBeOnTheScreen();
    expect(screen.getByText(/Source: jarvis_pending_alerts/)).toBeOnTheScreen();
    expect(screen.queryByLabelText(/^Dismiss alert/)).toBeNull();
  });

  it('adds, corrects and deletes a commitment from the Jarvis screen', async () => {
    let nextId = 1;
    const stored: Array<Record<string, unknown>> = [
      { id: 'm1', content: 'Ship on Friday', source: 'jarvis', createdAt: '2026-12-31T06:00:00.000Z', updatedAt: '2026-12-31T06:00:00.000Z' },
    ];
    respondWith({
      'GET /jarvis/state': { mode: 'ambient', updatedAt: null },
      'GET /jarvis/briefing': EMPTY_BRIEFING,
      'GET /jarvis/commitments': { commitments: stored },
      'POST /jarvis/commitments': (body?: Record<string, unknown>) => {
        const created = {
          id: `m${++nextId}`,
          content: String((body as { content: string }).content),
          source: 'jarvis',
          createdAt: '2027-01-01T10:00:00.000Z',
          updatedAt: '2027-01-01T10:00:00.000Z',
        };
        stored.unshift(created);
        return { commitment: created };
      },
      'PATCH /jarvis/commitments/m2': (body?: Record<string, unknown>) => ({
        commitment: {
          id: 'm3',
          content: String((body as { content: string }).content),
          source: 'jarvis',
          createdAt: '2027-01-01T10:00:00.000Z',
          updatedAt: '2027-01-01T10:05:00.000Z',
        },
        supersededId: 'm2',
      }),
      'DELETE /jarvis/commitments/m1': { id: 'm1', deleted: true },
    });

    await render(<JarvisModeScreen />);
    await waitFor(() => expect(screen.getByText('Ship on Friday')).toBeOnTheScreen());
    expect(screen.getByText('1 saved')).toBeOnTheScreen();

    // Add
    await fireEvent.changeText(screen.getByLabelText('New commitment'), 'Review PR #265');
    await fireEvent.press(screen.getByLabelText('Add commitment'));
    await waitFor(() => expect(screen.getByText('Review PR #265')).toBeOnTheScreen());
    await waitFor(() => expect(screen.getByText('2 saved')).toBeOnTheScreen());
    expect(mockedRequest).toHaveBeenCalledWith('/jarvis/commitments', 'POST', { content: 'Review PR #265' });

    // Correct (the Worker supersedes: the row gets a new id)
    await fireEvent.press(screen.getByLabelText('Edit commitment m2'));
    await fireEvent.changeText(screen.getByLabelText('Edit commitment m2'), 'Review PR #265 today');
    await fireEvent.press(screen.getByLabelText('Save commitment m2'));
    await waitFor(() => expect(screen.getByText('Review PR #265 today')).toBeOnTheScreen());
    expect(mockedRequest).toHaveBeenCalledWith('/jarvis/commitments/m2', 'PATCH', { content: 'Review PR #265 today' });
    expect(screen.queryByText('Review PR #265')).toBeNull();

    // Delete (soft delete on the Worker)
    await fireEvent.press(screen.getByLabelText('Delete commitment m1'));
    await waitFor(() => expect(screen.queryByText('Ship on Friday')).toBeNull());
    await waitFor(() => expect(screen.getByText('1 saved')).toBeOnTheScreen());
    expect(mockedRequest).toHaveBeenCalledWith('/jarvis/commitments/m1', 'DELETE');
  });

  it('sets a reminder that lands in the proactive queue', async () => {
    respondWith({
      'GET /jarvis/state': { mode: 'ambient', updatedAt: null },
      'GET /jarvis/briefing': EMPTY_BRIEFING,
      'POST /jarvis/reminders': (body?: Record<string, unknown>) => ({
        alert: {
          id: 'r1',
          kind: 'reminder',
          payload: { title: 'Reminder', message: String((body as { message: string }).message) },
          createdAt: '2027-01-01T10:00:00.000Z',
        },
      }),
    });

    await render(<JarvisModeScreen />);
    await waitFor(() => expect(screen.getByText('Proactive alerts')).toBeOnTheScreen());
    expect(screen.getByText('0 pending')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('Reminder message'), 'Call the sponsor');
    await fireEvent.press(screen.getByLabelText('Set reminder'));

    await waitFor(() =>
      expect(mockedRequest).toHaveBeenCalledWith('/jarvis/reminders', 'POST', { message: 'Call the sponsor' }),
    );
    await waitFor(() => expect(screen.getByText('Reminder — Call the sponsor')).toBeOnTheScreen());
    expect(screen.getByText('1 pending')).toBeOnTheScreen();
    expect(screen.getByLabelText('Dismiss alert r1')).toBeOnTheScreen();
    expect(screen.getByLabelText('Reminder message').props.value).toBe('');
  });
});
