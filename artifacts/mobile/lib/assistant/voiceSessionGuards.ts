/**
 * Voice session mode guards shared by Chat screen.
 * Prevents wake detections from stealing an in-flight live/manual capture.
 */

export function shouldBlockWakeSessionReplacement(options: {
  requestedMode: 'wake' | 'manual' | 'live' | null;
  currentMode: 'wake' | 'manual' | 'live' | null;
  captureStarting: boolean;
}): boolean {
  const { requestedMode, currentMode, captureStarting } = options;
  return (
    requestedMode === 'wake'
    && (currentMode === 'live' || currentMode === 'manual')
    && captureStarting
  );
}

export function shouldIgnoreWakeHandoff(options: {
  captureStarting: boolean;
  currentMode: 'wake' | 'manual' | 'live' | null;
}): boolean {
  const { captureStarting, currentMode } = options;
  return captureStarting && (currentMode === 'live' || currentMode === 'manual');
}
