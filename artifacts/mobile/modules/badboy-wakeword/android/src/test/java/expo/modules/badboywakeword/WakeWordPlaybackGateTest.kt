package expo.modules.badboywakeword

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WakeWordPlaybackGateTest {
  @Test
  fun startsUnsuppressed() {
    val gate = WakeWordPlaybackGate({ 1_000L })
    assertFalse(gate.isSuppressed())
  }

  @Test
  fun suppressesWhilePlaybackIsActiveAndAppliesCooldownAfterItStops() {
    var now = 1_000L
    val gate = WakeWordPlaybackGate({ now })
    gate.setBargeInEnabled(false)
    gate.setPlaybackActive(true)
    assertTrue(gate.isSuppressed())

    now = 5_000L
    assertTrue(gate.isSuppressed())

    gate.setPlaybackActive(false)
    assertTrue(gate.isSuppressed())
    now += WakeWordPlaybackGate.DEFAULT_COOLDOWN_MS - 1
    assertTrue(gate.isSuppressed())
    now += 1
    assertFalse(gate.isSuppressed())
  }

  @Test
  fun repeatedInactivityDoesNotExtendCooldown() {
    var now = 1_000L
    val gate = WakeWordPlaybackGate({ now })
    gate.setBargeInEnabled(false)
    gate.setPlaybackActive(true)
    gate.setPlaybackActive(false)
    now += 400
    gate.setPlaybackActive(false)
    now += 100
    assertFalse(gate.isSuppressed())
  }

  @Test
  fun bargeInDefaultsOnMatchesJsSettingDefault() {
    val gate = WakeWordPlaybackGate({ 1_000L })
    assertTrue(gate.isBargeInEnabled())
    gate.setPlaybackActive(true)
    // Default ON: wake detection keeps running during playback so the wake
    // phrase can interrupt TTS; JS-side onset/confidence/cooldown still guard.
    assertFalse(gate.isSuppressed())
    // Post-playback echo cooldown still applies.
    gate.setPlaybackActive(false)
    assertTrue(gate.isSuppressed())
  }

  @Test
  fun bargeInDisabledKeepsPlaybackSuppression() {
    val gate = WakeWordPlaybackGate({ 1_000L })
    gate.setBargeInEnabled(false)
    assertFalse(gate.isBargeInEnabled())
    gate.setPlaybackActive(true)
    assertTrue(gate.isSuppressed())
  }

  @Test
  fun bargeInEnabledAllowsWakeDetectionDuringPlaybackButKeepsCooldown() {
    var now = 1_000L
    val gate = WakeWordPlaybackGate({ now })
    gate.setBargeInEnabled(true)
    assertTrue(gate.isBargeInEnabled())
    gate.setPlaybackActive(true)
    // Detector runs during playback so the wake phrase can interrupt TTS.
    assertFalse(gate.isSuppressed())
    now = 5_000L
    assertFalse(gate.isSuppressed())
    // Echo/cooldown tail after playback ends is unchanged.
    gate.setPlaybackActive(false)
    assertTrue(gate.isSuppressed())
    now += WakeWordPlaybackGate.DEFAULT_COOLDOWN_MS
    assertFalse(gate.isSuppressed())
    // Turning barge-in back off restores full suppression during playback.
    gate.setBargeInEnabled(false)
    gate.setPlaybackActive(true)
    assertTrue(gate.isSuppressed())
  }

  @Test
  fun playbackRestartingDuringCooldownSuppressesImmediatelyAndRestartsCooldown() {
    var now = 1_000L
    val gate = WakeWordPlaybackGate({ now })
    gate.setBargeInEnabled(false)
    gate.setPlaybackActive(true)
    gate.setPlaybackActive(false)
    now += 200
    gate.setPlaybackActive(true)
    assertTrue(gate.isSuppressed())
    now += 2_000
    assertTrue(gate.isSuppressed())
    gate.setPlaybackActive(false)
    now += WakeWordPlaybackGate.DEFAULT_COOLDOWN_MS
    assertFalse(gate.isSuppressed())
  }
}
