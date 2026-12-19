/**
 * Typed boundary for the optional Android-native offline Hey Badboy engine.
 * The native module owns microphone capture and must never upload audio.
 */
export type WakeWordState = 'stopped' | 'starting' | 'listening' | 'triggered' | 'error';
export interface WakeWordStatus {
  state: WakeWordState;
  enabled: boolean;
  modelLoaded: boolean;
  message?: string;
  /** True only after an explicit notification Mic Exit / Stop All. */
  userStoppedWake?: boolean;
  wakeWordRunning?: boolean;
  terminalRunning?: boolean;
}
