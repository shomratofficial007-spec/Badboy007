package expo.modules.badboydevice

/**
 * Pure decisions for opt-in Screen Monitoring. A monitoring session only runs
 * between an explicit user Start (Accessibility permission already granted)
 * and its user-set end time; captures are throttled to the user-set interval.
 */
internal object ScreenMonitoringPolicy {
  const val MIN_INTERVAL_SEC = 15
  const val MAX_INTERVAL_SEC = 600
  const val MIN_DURATION_MIN = 1
  const val MAX_DURATION_MIN = 240
  const val MAX_CAPTURES = 100
  const val MAX_CAPTURE_CHARS = 4_500

  fun sanitizeIntervalSec(value: Int): Int = value.coerceIn(MIN_INTERVAL_SEC, MAX_INTERVAL_SEC)

  fun sanitizeDurationMin(value: Int): Int = value.coerceIn(MIN_DURATION_MIN, MAX_DURATION_MIN)

  fun sessionEndMs(startMs: Long, durationMin: Int): Long =
    startMs + sanitizeDurationMin(durationMin).toLong() * 60_000L

  fun isSessionActive(nowMs: Long, endAtMs: Long): Boolean = endAtMs > nowMs

  /** True when the session is live and at least [intervalSec] elapsed since the last capture. */
  fun shouldCapture(nowMs: Long, lastCaptureMs: Long, intervalSec: Int, endAtMs: Long): Boolean {
    if (!isSessionActive(nowMs, endAtMs)) return false
    if (lastCaptureMs <= 0L) return true
    return nowMs - lastCaptureMs >= sanitizeIntervalSec(intervalSec).toLong() * 1_000L
  }

  /** Identical consecutive screens are not stored twice. */
  fun isDuplicateOfLast(candidate: String, lastCaptureText: String?): Boolean =
    !lastCaptureText.isNullOrBlank() && candidate.trim() == lastCaptureText.trim()

  /** Keeps the newest [MAX_CAPTURES] entries, dropping the oldest first. */
  fun <T> trimToNewest(captures: List<T>): List<T> =
    if (captures.size <= MAX_CAPTURES) captures else captures.takeLast(MAX_CAPTURES)
}
