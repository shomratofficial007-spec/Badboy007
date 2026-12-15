package expo.modules.badboydevice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ScreenMonitoringPolicyTest {
  @Test
  fun sessionIsActiveUntilUserSetEndTime() {
    val end = ScreenMonitoringPolicy.sessionEndMs(1_000L, 5)
    assertEquals(1_000L + 5 * 60_000L, end)
    assertTrue(ScreenMonitoringPolicy.isSessionActive(1_001L, end))
    assertFalse(ScreenMonitoringPolicy.isSessionActive(end, end))
    assertFalse(ScreenMonitoringPolicy.isSessionActive(end + 1, end))
  }

  @Test
  fun captureIsThrottledToUserInterval() {
    val end = 10_000_000L
    // First capture is immediate once a session starts.
    assertTrue(ScreenMonitoringPolicy.shouldCapture(1_000L, 0L, 60, end))
    // Within the interval: no capture.
    assertFalse(ScreenMonitoringPolicy.shouldCapture(30_000L, 1_000L, 60, end))
    // At/after the interval: capture again.
    assertTrue(ScreenMonitoringPolicy.shouldCapture(61_000L, 1_000L, 60, end))
    assertTrue(ScreenMonitoringPolicy.shouldCapture(120_000L, 1_000L, 60, end))
  }

  @Test
  fun noCaptureAfterSessionWindowEnds() {
    assertFalse(ScreenMonitoringPolicy.shouldCapture(5_000L, 0L, 60, 4_000L))
    assertFalse(ScreenMonitoringPolicy.shouldCapture(5_000L, 0L, 60, 0L))
  }

  @Test
  fun intervalAndDurationAreClampedToSafeBounds() {
    assertEquals(ScreenMonitoringPolicy.MIN_INTERVAL_SEC, ScreenMonitoringPolicy.sanitizeIntervalSec(1))
    assertEquals(ScreenMonitoringPolicy.MAX_INTERVAL_SEC, ScreenMonitoringPolicy.sanitizeIntervalSec(9_999))
    assertEquals(60, ScreenMonitoringPolicy.sanitizeIntervalSec(60))
    assertEquals(ScreenMonitoringPolicy.MIN_DURATION_MIN, ScreenMonitoringPolicy.sanitizeDurationMin(0))
    assertEquals(ScreenMonitoringPolicy.MAX_DURATION_MIN, ScreenMonitoringPolicy.sanitizeDurationMin(10_000))
  }

  @Test
  fun duplicateConsecutiveScreensAreDetected() {
    assertTrue(ScreenMonitoringPolicy.isDuplicateOfLast("Home\nSettings", " Home\nSettings "))
    assertFalse(ScreenMonitoringPolicy.isDuplicateOfLast("Other", "Home\nSettings"))
    assertFalse(ScreenMonitoringPolicy.isDuplicateOfLast("Other", null))
    assertFalse(ScreenMonitoringPolicy.isDuplicateOfLast("Other", "  "))
  }

  @Test
  fun captureStoreKeepsNewestBoundedCount() {
    val captures = (1..150).toList()
    val trimmed = ScreenMonitoringPolicy.trimToNewest(captures)
    assertEquals(ScreenMonitoringPolicy.MAX_CAPTURES, trimmed.size)
    assertEquals(51, trimmed.first())
    assertEquals(150, trimmed.last())
    assertEquals(listOf(1, 2), ScreenMonitoringPolicy.trimToNewest(listOf(1, 2)))
  }
}
