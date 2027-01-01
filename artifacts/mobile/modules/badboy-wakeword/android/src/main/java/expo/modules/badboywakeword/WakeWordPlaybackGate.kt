package expo.modules.badboywakeword

/**
 * Suppresses wake-word inference while Badboy is playing speech.
 *
 * The foreground service keeps draining the microphone so no stale audio sits
 * in AudioRecord's internal buffer, but the detector ignores that audio and
 * resets its ring buffer/streak state. After playback stops a short cooldown
 * lets the speaker/echo tail and audio-route switch settle before detection
 * resumes on fresh frames.
 */
internal class WakeWordPlaybackGate(
  private val clock: () -> Long,
  private val cooldownMs: Long = DEFAULT_COOLDOWN_MS,
) {
  @Volatile private var playbackActive = false
  @Volatile private var resumeAt = 0L

  /**
   * Phase 3 barge-in (additive, default OFF to preserve prior behaviour):
   * when the Owner & user enables it in Settings, wake inference is NOT
   * suppressed during playback, so saying the wake phrase can interrupt
   * TTS. The detector's own confidence threshold and the JS-side onset /
   * cooldown guards (jarvisVoicePhase3.decideBargeIn) remain the echo
   * protection; the post-playback cooldown below still applies.
   */
  @Volatile private var bargeInEnabled = false

  fun setBargeInEnabled(enabled: Boolean) {
    bargeInEnabled = enabled
  }

  fun isBargeInEnabled(): Boolean = bargeInEnabled

  fun setPlaybackActive(active: Boolean) {
    if (active) {
      playbackActive = true
      resumeAt = 0L
      return
    }
    // Only a true -> false transition starts a cooldown; repeated "inactive"
    // notifications must not extend suppression indefinitely.
    if (playbackActive) {
      playbackActive = false
      resumeAt = clock() + cooldownMs
    }
  }

  fun isSuppressed(): Boolean {
    // During playback the gate suppresses inference unless barge-in is on.
    if (playbackActive) return !bargeInEnabled
    return clock() < resumeAt
  }

  companion object {
    const val DEFAULT_COOLDOWN_MS = 500L
  }
}
