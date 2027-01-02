/**
 * Phase 2 — owner-scoped config routines client for Jarvis settings.
 * requestOwnerJson already prefixes /api via resolveApiUrl.
 */
import { requestOwnerJson } from './ownerJsonRequest';

export interface JarvisRoutineConfigView {
  id: string;
  name: string;
  kind: string;
  active: boolean;
  schedule: string | null;
  config: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export async function listJarvisRoutineConfigs(requester = requestOwnerJson): Promise<JarvisRoutineConfigView[]> {
  const payload = asRecord(await requester<unknown>('/jarvis/routines', 'GET'));
  const rows = Array.isArray(payload.routines) ? payload.routines : [];
  return rows
    .map((row) => {
      const item = asRecord(row);
      const id = typeof item.id === 'string' ? item.id : typeof item.routineId === 'string' ? item.routineId : '';
      if (!id || typeof item.kind !== 'string') return null;
      return {
        id,
        name: typeof item.name === 'string' ? item.name : item.kind,
        kind: item.kind,
        active: item.active === true,
        schedule: typeof item.schedule === 'string' && item.schedule.trim() ? item.schedule : null,
        config: asRecord(item.config),
      };
    })
    .filter((row): row is JarvisRoutineConfigView => row !== null);
}

export interface JarvisRoutineSettingsSnapshot {
  briefing: { enabled: boolean; hour: number; minute: number; timezone: string } | null;
  deadlineHours: number | null;
}

let cachedSnapshot: JarvisRoutineSettingsSnapshot | null = null;

export function getCachedJarvisRoutines(): JarvisRoutineSettingsSnapshot | null {
  return cachedSnapshot;
}

export async function loadJarvisRoutineSettings(requester = requestOwnerJson): Promise<JarvisRoutineSettingsSnapshot | null> {
  try {
    const rows = await listJarvisRoutineConfigs(requester);
    const briefingRow = rows.find((row) => row.kind === 'morning_briefing' || row.kind === 'briefing');
    const thresholdRow = rows.find((row) => row.kind === 'deadline_threshold');
    const hour = typeof briefingRow?.config.hour === 'number' ? briefingRow.config.hour : 8;
    const minute = typeof briefingRow?.config.minute === 'number' ? briefingRow.config.minute : 0;
    const timezone = typeof briefingRow?.config.timezone === 'string' ? briefingRow.config.timezone : 'Asia/Kolkata';
    const deadlineHours = typeof thresholdRow?.config.hours === 'number'
      ? thresholdRow.config.hours
      : typeof briefingRow?.config.deadlineHours === 'number'
        ? briefingRow.config.deadlineHours
        : 24;
    cachedSnapshot = {
      briefing: { enabled: briefingRow ? briefingRow.active : true, hour, minute, timezone },
      deadlineHours,
    };
  } catch {
    cachedSnapshot = null;
  }
  return cachedSnapshot;
}

export async function saveMorningBriefingRoutine(
  input: { enabled: boolean; hour: number; minute: number; timezone: string },
  requester = requestOwnerJson,
): Promise<boolean> {
  const result = asRecord(await requester<unknown>('/jarvis/routines', 'POST', {
    kind: 'morning_briefing',
    config: input,
  }));
  if (result.routine) await loadJarvisRoutineSettings(requester);
  return Boolean(result.routine);
}

export async function saveDeadlineThresholdRoutine(
  hours: number,
  requester = requestOwnerJson,
): Promise<boolean> {
  const result = asRecord(await requester<unknown>('/jarvis/routines', 'POST', {
    kind: 'deadline_threshold',
    config: { hours },
  }));
  if (result.routine) await loadJarvisRoutineSettings(requester);
  return Boolean(result.routine);
}
