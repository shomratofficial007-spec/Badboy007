/**
 * Jarvis all-in-one (Phase 1) mobile client and pure view-model helpers.
 *
 * Everything the Jarvis mode screen shows is derived here so the screen stays
 * declarative and the logic is unit-testable without React Native:
 *
 *  - mode state        GET/POST /jarvis/state        (off/ambient/listening/working/alert/quiet)
 *  - briefing          GET/POST /jarvis/briefing     (summary, unread deliveries, commitments)
 *  - orchestrated ask  POST /jarvis/answer           (single server-side router)
 *
 * The answer router lives on the Worker: a `no_route` answer means "this is
 * ordinary chat", and the caller falls back to the existing chat pipeline —
 * the existing bubble, pet pack and chat input are never bypassed or replaced.
 */
import { requestOwnerJson } from './ownerJsonRequest';

export type JarvisMode = 'off' | 'ambient' | 'listening' | 'working' | 'alert' | 'quiet';
export const JARVIS_MODES: readonly JarvisMode[] = ['off', 'ambient', 'listening', 'working', 'alert', 'quiet'];

/** Local visual phase of the Jarvis panel while an ask is in flight. */
export type JarvisPhase = 'ambient' | 'listening' | 'working' | 'result' | 'error';
export const JARVIS_PHASES: readonly JarvisPhase[] = ['ambient', 'listening', 'working', 'result', 'error'];

export type JarvisAnswerStatus =
  | 'no_route'
  | 'input_required'
  | 'needs_approval'
  | 'unconfigured'
  | 'completed'
  | 'remembered'
  | 'error';

export interface JarvisAnswer {
  status: JarvisAnswerStatus;
  reply: string;
  skillId?: string;
  skillName?: string;
  toolName?: string;
  source?: string;
  trusted?: boolean;
}

export interface JarvisState {
  mode: JarvisMode;
  updatedAt: string | null;
}

export interface JarvisDelivery {
  id: string;
  kind: 'briefing' | 'alert';
  title: string;
  body: string;
  mode: string;
  createdAt: string;
}

export interface JarvisBriefing {
  generatedAt: string;
  mode: JarvisMode;
  enabled: boolean;
  summary: string;
  memoryCount: number | null;
  activeRoutines: number | null;
  enabledInternalSkills: number | null;
  githubConnected: boolean;
  unreadDeliveries: JarvisDelivery[];
  commitments: string[];
  nextActions: string[];
}

type Requester = <T>(path: string, method: 'GET' | 'POST' | 'DELETE', body?: Record<string, unknown>) => Promise<T>;

const ANSWER_STATUSES: readonly JarvisAnswerStatus[] = [
  'no_route', 'input_required', 'needs_approval', 'unconfigured', 'completed', 'remembered', 'error',
];
export const MAX_JARVIS_MESSAGE_CHARS = 2_000;

/* --------------------------------------------------------------- parsing */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

function asCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function isJarvisMode(value: unknown): value is JarvisMode {
  return typeof value === 'string' && (JARVIS_MODES as readonly string[]).includes(value);
}

export function parseJarvisState(value: unknown): JarvisState {
  const record = asRecord(value);
  const mode = record && isJarvisMode(record.mode) ? record.mode : 'off';
  const updatedAt = record && typeof record.updatedAt === 'string' ? record.updatedAt : null;
  return { mode, updatedAt };
}

function parseDelivery(value: unknown): JarvisDelivery | null {
  const record = asRecord(value);
  if (!record || typeof record.id !== 'string') return null;
  return {
    id: record.id,
    kind: record.kind === 'alert' ? 'alert' : 'briefing',
    title: typeof record.title === 'string' ? record.title : '',
    body: typeof record.body === 'string' ? record.body : '',
    mode: typeof record.mode === 'string' ? record.mode : 'off',
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : '',
  };
}

export function parseJarvisBriefing(value: unknown): JarvisBriefing {
  const record = asRecord(value);
  const deliveries = Array.isArray(record?.unreadDeliveries) ? record.unreadDeliveries : [];
  return {
    generatedAt: typeof record?.generatedAt === 'string' ? record.generatedAt : '',
    mode: record && isJarvisMode(record.mode) ? record.mode : 'off',
    enabled: record?.enabled === true,
    summary: typeof record?.summary === 'string' ? record.summary : '',
    memoryCount: asCount(record?.memoryCount),
    activeRoutines: asCount(record?.activeRoutines),
    enabledInternalSkills: asCount(record?.enabledInternalSkills),
    githubConnected: record?.githubConnected === true,
    unreadDeliveries: deliveries.map(parseDelivery).filter((entry): entry is JarvisDelivery => entry !== null),
    commitments: asStringArray(record?.commitments),
    nextActions: asStringArray(record?.nextActions),
  };
}

export function parseJarvisAnswer(value: unknown): JarvisAnswer {
  const record = asRecord(value);
  const status = record && typeof record.status === 'string' && (ANSWER_STATUSES as readonly string[]).includes(record.status)
    ? (record.status as JarvisAnswerStatus)
    : 'error';
  const answer: JarvisAnswer = {
    status,
    reply: typeof record?.reply === 'string' ? record.reply : '',
  };
  if (typeof record?.skillId === 'string') answer.skillId = record.skillId;
  if (typeof record?.skillName === 'string') answer.skillName = record.skillName;
  if (typeof record?.toolName === 'string') answer.toolName = record.toolName;
  if (typeof record?.source === 'string') answer.source = record.source;
  if (typeof record?.trusted === 'boolean') answer.trusted = record.trusted;
  return answer;
}

/* ---------------------------------------------------------------- client */

export function createJarvisClient(request: Requester = requestOwnerJson as unknown as Requester) {
  return {
    async getState(): Promise<JarvisState> {
      return parseJarvisState(await request<unknown>('/jarvis/state', 'GET'));
    },
    async setMode(mode: JarvisMode): Promise<JarvisState> {
      return parseJarvisState(await request<unknown>('/jarvis/state', 'POST', { mode }));
    },
    async getBriefing(): Promise<JarvisBriefing> {
      return parseJarvisBriefing(await request<unknown>('/jarvis/briefing', 'GET'));
    },
    async markBriefingsRead(): Promise<number> {
      const payload = asRecord(await request<unknown>('/jarvis/briefing', 'POST', { action: 'markRead' }));
      return typeof payload?.markedRead === 'number' ? payload.markedRead : 0;
    },
    async ask(message: string): Promise<JarvisAnswer> {
      return parseJarvisAnswer(await request<unknown>('/jarvis/answer', 'POST', { message }));
    },
  };
}

export const jarvisClient = createJarvisClient();

/* ------------------------------------------------------------ view model */

const MODE_LABELS: Record<JarvisMode, string> = {
  off: 'বন্ধ',
  ambient: 'Ambient',
  listening: 'শুনছি',
  working: 'কাজ চলছে',
  alert: 'Alert',
  quiet: 'Quiet',
};

const MODE_HINTS: Record<JarvisMode, string> = {
  off: 'Jarvis বন্ধ — কোনো briefing বা proactive alert যাবে না।',
  ambient: 'Idle — প্রস্তুত, context ধরে সাহায্য করবে।',
  listening: 'শুনছে — Owner & user কথা বলছেন।',
  working: 'একটা কাজ চলছে।',
  alert: 'একটা proactive alert দেখানো হচ্ছে।',
  quiet: 'Jarvis নীরব — state রাখবে কিন্তু কিছু বলবে না।',
};

const PHASE_LABELS: Record<JarvisPhase, string> = {
  ambient: 'Ambient',
  listening: 'Listening',
  working: 'Working',
  result: 'Result',
  error: 'Error',
};

export function jarvisModeLabel(mode: JarvisMode): string {
  return MODE_LABELS[mode];
}

export function jarvisModeHint(mode: JarvisMode): string {
  return MODE_HINTS[mode];
}

export function jarvisPhaseLabel(phase: JarvisPhase): string {
  return PHASE_LABELS[phase];
}

export function jarvisIsOn(mode: JarvisMode): boolean {
  return mode !== 'off';
}

export function jarvisIsQuiet(mode: JarvisMode): boolean {
  return mode === 'quiet';
}

/** Power switch target: on → ambient (unless already running), off → off. */
export function jarvisPowerTarget(on: boolean): JarvisMode {
  return on ? 'ambient' : 'off';
}

/** Quiet switch target: on → quiet, off → back to ambient. */
export function jarvisQuietTarget(quiet: boolean): JarvisMode {
  return quiet ? 'quiet' : 'ambient';
}

/** A `no_route` answer means ordinary chat: fall back to the existing chat send. */
export function jarvisFallsBackToChat(status: JarvisAnswerStatus): boolean {
  return status === 'no_route';
}

export function jarvisPhaseForAnswer(status: JarvisAnswerStatus): JarvisPhase | null {
  switch (status) {
    case 'completed':
    case 'remembered':
    case 'needs_approval':
    case 'unconfigured':
      return 'result';
    case 'error':
    case 'input_required':
      return 'error';
    case 'no_route':
      return null;
    default:
      return null;
  }
}

export interface JarvisChip {
  id: string;
  label: string;
}

/** Dismissible chip describing which skill the router used (if any). */
export function jarvisAnswerChip(answer: JarvisAnswer): JarvisChip | null {
  const skill = answer.skillName ?? answer.skillId;
  switch (answer.status) {
    case 'remembered':
      return { id: 'jarvis-commitment', label: 'Memory · commitment saved' };
    case 'completed':
      return skill ? { id: `jarvis-skill-${skill}`, label: `Skill used · ${skill}` } : null;
    case 'needs_approval':
      return { id: `jarvis-approval-${skill ?? 'action'}`, label: `Owner & user approval · ${skill ?? 'action'}` };
    case 'unconfigured':
      return { id: `jarvis-unconfigured-${skill ?? 'action'}`, label: `Not configured · ${skill ?? 'action'}` };
    case 'error':
      return skill ? { id: `jarvis-error-${skill}`, label: `Error · ${skill}` } : null;
    default:
      return null;
  }
}

export interface JarvisBriefingItem {
  id: string;
  kind: 'delivery' | 'commitment' | 'action';
  text: string;
}

export function jarvisBriefingItems(briefing: JarvisBriefing): JarvisBriefingItem[] {
  const items: JarvisBriefingItem[] = [];
  for (const delivery of briefing.unreadDeliveries) {
    const prefix = delivery.kind === 'alert' ? 'Alert' : 'Briefing';
    items.push({ id: `delivery-${delivery.id}`, kind: 'delivery', text: `${prefix} · ${delivery.title} — ${delivery.body}`.trim() });
  }
  briefing.commitments.forEach((commitment, index) => {
    items.push({ id: `commitment-${index}`, kind: 'commitment', text: `Commitment · ${commitment}` });
  });
  briefing.nextActions.forEach((action, index) => {
    items.push({ id: `action-${index}`, kind: 'action', text: `Next · ${action}` });
  });
  return items;
}

/** Client-side guard mirroring the Worker's message limits. */
export function jarvisSendGuard(rawMessage: string): string | null {
  const message = rawMessage.replace(/\s+/g, ' ').trim();
  if (!message) return 'Ask Jarvis something first.';
  if (message.length > MAX_JARVIS_MESSAGE_CHARS) {
    return `That message is too long for the Jarvis router (max ${MAX_JARVIS_MESSAGE_CHARS} characters).`;
  }
  return null;
}
