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
    gate.setPlaybackActive(true)
    gate.setPlaybackActive(false)
    now += 400
    gate.setPlaybackActive(false)
    now += 100
    assertFalse(gate.isSuppressed())
  }

  @Test
  fun playbackRestartingDuringCooldownSuppressesImmediatelyAndRestartsCooldown() {
    var now = 1_000L
    val gate = WakeWordPlaybackGate({ now })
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
