/**
 * Jarvis all-in-one (Phase 1) mobile client and pure view-model helpers.
 *
 * Everything the Jarvis mode screen shows is derived here so the screen stays
 * declarative and the logic is unit-testable without React Native:
 *
 *  - mode state        GET/POST /jarvis/state        (off/ambient/listening/working/alert/quiet)
 *  - briefing          GET/POST /jarvis/briefing     (summary, unread deliveries, commitments,
 *                                                     pending alerts, structured deadlines)
 *  - orchestrated ask  POST /jarvis/answer           (single server-side router)
 *  - proactive alerts  GET /jarvis/alerts/pending    (read = delivery)
 *                      POST /jarvis/alerts/:id/dismiss
 *  - commitments       GET/POST /jarvis/commitments  (confirmed=1)
 *                      PATCH/DELETE /jarvis/commitments/:id
 *  - reminders         POST /jarvis/reminders        (kind='reminder' pending alert)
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

/** Kinds the Worker allows in `jarvis_pending_alerts`. */
export type JarvisAlertKind = 'briefing' | 'deadline_soon' | 'sponsor_reply_pending' | 'skill_job_failed' | 'reminder';

const ALERT_KINDS: readonly JarvisAlertKind[] = ['briefing', 'deadline_soon', 'sponsor_reply_pending', 'skill_job_failed', 'reminder'];

/** One row of the proactive alert queue (read = delivered, then dismissible). */
export interface JarvisPendingAlert {
  id: string;
  kind: JarvisAlertKind;
  payload: Record<string, unknown>;
  createdAt: string;
  /** Planned delivery time (ISO) for scheduled alerts; absent/null = due now. */
  notBefore?: string | null;
}

/** Kinds the Owner & user can queue manually (POST /jarvis/alerts). */
export type JarvisManualAlertKind = 'deadline_soon' | 'sponsor_reply_pending';

export interface JarvisManualAlertInput {
  kind: JarvisManualAlertKind;
  title?: string;
  message?: string;
  /** ISO timestamp: required (future) for deadlines, optional follow-up time for sponsor alerts. */
  at?: string;
}

/** A proactive routine managed through GET/POST/PATCH/DELETE /jarvis/routines. */
export interface JarvisRoutine {
  id: string;
  name: string;
  kind: 'briefing' | 'alert';
  schedule: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A structured deadline taken from a `deadline_soon` alert — never from chat text. */
export interface JarvisDeadline {
  alertId: string;
  title: string;
  at: string;
}

export interface JarvisCommitment {
  id: string;
  content: string;
  source: string;
  createdAt: string;
  updatedAt: string;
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
  pendingAlerts: number | null;
  upcomingDeadlines: JarvisDeadline[];
  deadlineSource: string;
  unreadDeliveries: JarvisDelivery[];
  commitments: string[];
  nextActions: string[];
}

type Requester = <T>(path: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', body?: Record<string, unknown>) => Promise<T>;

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
  const deadlines = Array.isArray(record?.upcomingDeadlines) ? record.upcomingDeadlines : [];
  return {
    generatedAt: typeof record?.generatedAt === 'string' ? record.generatedAt : '',
    mode: record && isJarvisMode(record.mode) ? record.mode : 'off',
    enabled: record?.enabled === true,
    summary: typeof record?.summary === 'string' ? record.summary : '',
    memoryCount: asCount(record?.memoryCount),
    activeRoutines: asCount(record?.activeRoutines),
    enabledInternalSkills: asCount(record?.enabledInternalSkills),
    githubConnected: record?.githubConnected === true,
    pendingAlerts: asCount(record?.pendingAlerts),
    upcomingDeadlines: deadlines.map(parseDeadline).filter((entry): entry is JarvisDeadline => entry !== null),
    deadlineSource: typeof record?.deadlineSource === 'string' ? record.deadlineSource : '',
    unreadDeliveries: deliveries.map(parseDelivery).filter((entry): entry is JarvisDelivery => entry !== null),
    commitments: asStringArray(record?.commitments),
    nextActions: asStringArray(record?.nextActions),
  };
}

function isAlertKind(value: unknown): value is JarvisAlertKind {
  return typeof value === 'string' && (ALERT_KINDS as readonly string[]).includes(value);
}

function parsePendingAlert(value: unknown): JarvisPendingAlert | null {
  const record = asRecord(value);
  if (!record || typeof record.id !== 'string' || !isAlertKind(record.kind)) return null;
  return {
    id: record.id,
    kind: record.kind,
    payload: asRecord(record.payload) ?? {},
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : '',
    notBefore: typeof record.notBefore === 'string' && record.notBefore ? record.notBefore : null,
  };
}

function parseRoutine(value: unknown): JarvisRoutine | null {
  const record = asRecord(value);
  if (!record || typeof record.id !== 'string' || typeof record.name !== 'string') return null;
  return {
    id: record.id,
    name: record.name,
    kind: record.kind === 'alert' ? 'alert' : 'briefing',
    schedule: typeof record.schedule === 'string' && record.schedule.trim() ? record.schedule : null,
    active: record.active === true,
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : '',
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : '',
  };
}

function parseDeadline(value: unknown): JarvisDeadline | null {
  const record = asRecord(value);
  if (!record || typeof record.at !== 'string' || !Number.isFinite(Date.parse(record.at))) return null;
  return {
    alertId: typeof record.alertId === 'string' ? record.alertId : '',
    title: typeof record.title === 'string' ? record.title : 'Upcoming deadline',
    at: record.at,
  };
}

function parseCommitment(value: unknown): JarvisCommitment | null {
  const record = asRecord(value);
  if (!record || typeof record.id !== 'string' || typeof record.content !== 'string') return null;
  return {
    id: record.id,
    content: record.content,
    source: typeof record.source === 'string' ? record.source : 'jarvis',
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : '',
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : '',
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

type JarvisStateListener = (state: JarvisState) => void;
const jarvisStateListeners = new Set<JarvisStateListener>();

/** Subscribe to owner-fetched / mode-changed Jarvis state (in-process). */
export function subscribeJarvisState(listener: JarvisStateListener): { remove(): void } {
  jarvisStateListeners.add(listener);
  return {
    remove: () => {
      jarvisStateListeners.delete(listener);
    },
  };
}

function publishJarvisState(state: JarvisState): void {
  for (const listener of [...jarvisStateListeners]) {
    try {
      listener(state);
    } catch {
      // A listener must never break state fetching or mode switching.
    }
  }
}

export function createJarvisClient(request: Requester = requestOwnerJson as unknown as Requester) {
  return {
    async getState(): Promise<JarvisState> {
      const state = parseJarvisState(await request<unknown>('/jarvis/state', 'GET'));
      publishJarvisState(state);
      return state;
    },
    async setMode(mode: JarvisMode): Promise<JarvisState> {
      const state = parseJarvisState(await request<unknown>('/jarvis/state', 'POST', { mode }));
      publishJarvisState(state);
      return state;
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
    /** Read = delivery: the first call stamps `delivered_at` on every row it returns. */
    async listPendingAlerts(): Promise<JarvisPendingAlert[]> {
      const payload = asRecord(await request<unknown>('/jarvis/alerts/pending', 'GET'));
      const alerts = Array.isArray(payload?.alerts) ? payload.alerts : [];
      return alerts.map(parsePendingAlert).filter((entry): entry is JarvisPendingAlert => entry !== null);
    },
    async dismissAlert(alertId: string): Promise<boolean> {
      const payload = asRecord(await request<unknown>(`/jarvis/alerts/${encodeURIComponent(alertId)}/dismiss`, 'POST'));
      return payload?.dismissed === true;
    },
    async listCommitments(options?: { query?: string; limit?: number; offset?: number }): Promise<JarvisCommitment[]> {
      const params: string[] = [];
      if (options?.query) params.push(`q=${encodeURIComponent(options.query)}`);
      if (typeof options?.limit === 'number') params.push(`limit=${options.limit}`);
      if (typeof options?.offset === 'number') params.push(`offset=${options.offset}`);
      const path = params.length > 0 ? `/jarvis/commitments?${params.join('&')}` : '/jarvis/commitments';
      const payload = asRecord(await request<unknown>(path, 'GET'));
      const commitments = Array.isArray(payload?.commitments) ? payload.commitments : [];
      return commitments.map(parseCommitment).filter((entry): entry is JarvisCommitment => entry !== null);
    },
    async createCommitment(content: string): Promise<JarvisCommitment | null> {
      const payload = asRecord(await request<unknown>('/jarvis/commitments', 'POST', { content }));
      return parseCommitment(asRecord(payload?.commitment));
    },
    async updateCommitment(commitmentId: string, content: string): Promise<JarvisCommitment | null> {
      const payload = asRecord(
        await request<unknown>(`/jarvis/commitments/${encodeURIComponent(commitmentId)}`, 'PATCH', { content }),
      );
      return parseCommitment(asRecord(payload?.commitment));
    },
    async removeCommitment(commitmentId: string): Promise<boolean> {
      const payload = asRecord(await request<unknown>(`/jarvis/commitments/${encodeURIComponent(commitmentId)}`, 'DELETE'));
      return payload?.deleted === true;
    },
    async createReminder(message: string, title?: string, at?: string): Promise<JarvisPendingAlert | null> {
      const body: Record<string, unknown> = { message };
      if (title) body.title = title;
      if (at) body.at = at;
      const payload = asRecord(await request<unknown>('/jarvis/reminders', 'POST', body));
      return parsePendingAlert(asRecord(payload?.alert));
    },
    /** Queues a deadline or sponsor follow-up alert the Owner & user asked for explicitly. */
    async createAlert(input: JarvisManualAlertInput): Promise<JarvisPendingAlert | null> {
      const body: Record<string, unknown> = { kind: input.kind };
      if (input.title) body.title = input.title;
      if (input.message) body.message = input.message;
      if (input.at) body.at = input.at;
      const payload = asRecord(await request<unknown>('/jarvis/alerts', 'POST', body));
      return parsePendingAlert(asRecord(payload?.alert));
    },
    async listRoutines(): Promise<JarvisRoutine[]> {
      const payload = asRecord(await request<unknown>('/jarvis/routines', 'GET'));
      const routines = Array.isArray(payload?.routines) ? payload.routines : [];
      return routines.map(parseRoutine).filter((entry): entry is JarvisRoutine => entry !== null);
    },
    async createRoutine(input: { name: string; kind: JarvisRoutine['kind']; schedule?: string | null }): Promise<JarvisRoutine | null> {
      const body: Record<string, unknown> = { name: input.name, kind: input.kind };
      if (input.schedule) body.schedule = input.schedule;
      const payload = asRecord(await request<unknown>('/jarvis/routines', 'POST', body));
      return parseRoutine(asRecord(payload?.routine));
    },
    async updateRoutine(
      routineId: string,
      patch: { name?: string; kind?: JarvisRoutine['kind']; schedule?: string | null; active?: boolean },
    ): Promise<JarvisRoutine | null> {
      const payload = asRecord(await request<unknown>(`/jarvis/routines/${encodeURIComponent(routineId)}`, 'PATCH', { ...patch }));
      return parseRoutine(asRecord(payload?.routine));
    },
    async removeRoutine(routineId: string): Promise<boolean> {
      const payload = asRecord(await request<unknown>(`/jarvis/routines/${encodeURIComponent(routineId)}`, 'DELETE'));
      return payload?.deleted === true;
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

const ALERT_KIND_LABELS: Record<JarvisAlertKind, string> = {
  briefing: 'Briefing',
  deadline_soon: 'Deadline soon',
  sponsor_reply_pending: 'Sponsor reply',
  skill_job_failed: 'Job failed',
  reminder: 'Reminder',
};

export function jarvisAlertKindLabel(kind: JarvisAlertKind): string {
  return ALERT_KIND_LABELS[kind];
}

/** One readable line for a queued alert, built only from its stored payload. */
export function jarvisAlertText(alert: JarvisPendingAlert): string {
  const payload = alert.payload;
  const title =
    typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim() : ALERT_KIND_LABELS[alert.kind];
  const detail =
    typeof payload.body === 'string' && payload.body.trim()
      ? payload.body.trim()
      : typeof payload.message === 'string' && payload.message.trim()
        ? payload.message.trim()
        : '';
  return detail ? `${title} — ${detail}` : title;
}

export function jarvisIsOn(mode: JarvisMode): boolean {
  return mode !== 'off';
}

export function jarvisIsQuiet(mode: JarvisMode): boolean {
  return mode === 'quiet';
}

const ROUTINE_KIND_LABELS: Record<JarvisRoutine['kind'], string> = {
  briefing: 'Briefing',
  alert: 'Alert',
};

export function jarvisRoutineKindLabel(kind: JarvisRoutine['kind']): string {
  return ROUTINE_KIND_LABELS[kind];
}

/** True when the alert is queued for a future time and must not show as delivered yet. */
export function jarvisAlertIsScheduled(alert: JarvisPendingAlert, nowMs: number = Date.now()): boolean {
  if (!alert.notBefore) return false;
  const parsed = Date.parse(alert.notBefore);
  return Number.isFinite(parsed) && parsed > nowMs;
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
  kind: 'delivery' | 'action';
  text: string;
}

/**
 * Read-only briefing rows. Commitments are deliberately not listed here:
 * they live in the interactive Commitments card (GET/POST/PATCH/DELETE
 * /jarvis/commitments), so every commitment is shown exactly once and can be
 * edited or deleted from one place.
 */
export function jarvisBriefingItems(briefing: JarvisBriefing): JarvisBriefingItem[] {
  const items: JarvisBriefingItem[] = [];
  for (const delivery of briefing.unreadDeliveries) {
    const prefix = delivery.kind === 'alert' ? 'Alert' : 'Briefing';
    items.push({ id: `delivery-${delivery.id}`, kind: 'delivery', text: `${prefix} · ${delivery.title} — ${delivery.body}`.trim() });
  }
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
