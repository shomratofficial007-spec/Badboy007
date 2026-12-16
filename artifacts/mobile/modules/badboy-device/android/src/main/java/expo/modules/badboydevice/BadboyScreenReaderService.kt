package expo.modules.badboydevice

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import java.io.File
import java.util.ArrayDeque
import org.json.JSONObject

/**
 * Reads visible UI text only after an explicit user action, or during a
 * user-started Screen Monitoring session (see [ScreenMonitoringPolicy]):
 * the user sets the duration and capture interval, monitoring auto-stops at
 * the session end, captures stay on-device in a capped local store, and no
 * event content is read while monitoring is off.
 *
 * It never clicks, types, captures screenshots, or records video. Returned
 * and stored text is bounded and best-effort redacted before it leaves the
 * Android service.
 */
class BadboyScreenReaderService : AccessibilityService() {
  private val monitoringHandler = Handler(Looper.getMainLooper())
  private val monitoringRunnable = object : Runnable {
    override fun run() {
      captureMonitoringSnapshot(System.currentTimeMillis())
      val prefs = getSharedPreferences(MONITORING_PREFS, MODE_PRIVATE)
      val endAtMs = prefs.getLong(KEY_END_AT_MS, 0L)
      if (ScreenMonitoringPolicy.isSessionActive(System.currentTimeMillis(), endAtMs)) {
        val intervalSec = ScreenMonitoringPolicy.sanitizeIntervalSec(prefs.getInt(KEY_INTERVAL_SEC, DEFAULT_INTERVAL_SEC))
        monitoringHandler.postDelayed(this, intervalSec.toLong() * 1_000L)
      } else {
        expireMonitoringSession()
      }
    }
  }

  override fun onServiceConnected() {
    super.onServiceConnected()
    activeInstance = this
    // Resume a still-live monitoring session after a service restart.
    val prefs = getSharedPreferences(MONITORING_PREFS, MODE_PRIVATE)
    if (ScreenMonitoringPolicy.isSessionActive(System.currentTimeMillis(), prefs.getLong(KEY_END_AT_MS, 0L))) {
      scheduleMonitoringLoop()
    }
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    // Event content is never read directly. During an active monitoring
    // session an event only prompts a throttled snapshot attempt of the
    // currently visible other-app window.
    val prefs = getSharedPreferences(MONITORING_PREFS, MODE_PRIVATE)
    if (prefs.getBoolean(KEY_ENABLED, false)) {
      captureMonitoringSnapshot(System.currentTimeMillis())
    }
  }

  private fun scheduleMonitoringLoop() {
    monitoringHandler.removeCallbacks(monitoringRunnable)
    monitoringHandler.post(monitoringRunnable)
  }

  private fun stopMonitoringLoop() {
    monitoringHandler.removeCallbacks(monitoringRunnable)
  }

  private fun expireMonitoringSession() {
    getSharedPreferences(MONITORING_PREFS, MODE_PRIVATE).edit()
      .putBoolean(KEY_ENABLED, false)
      .putLong(KEY_END_AT_MS, 0L)
      .apply()
    stopMonitoringLoop()
  }

  private fun captureMonitoringSnapshot(nowMs: Long) {
    val prefs = getSharedPreferences(MONITORING_PREFS, MODE_PRIVATE)
    if (!prefs.getBoolean(KEY_ENABLED, false)) return
    val endAtMs = prefs.getLong(KEY_END_AT_MS, 0L)
    val intervalSec = prefs.getInt(KEY_INTERVAL_SEC, DEFAULT_INTERVAL_SEC)
    val lastCaptureMs = prefs.getLong(KEY_LAST_CAPTURE_MS, 0L)
    if (!ScreenMonitoringPolicy.shouldCapture(nowMs, lastCaptureMs, intervalSec, endAtMs)) {
      if (!ScreenMonitoringPolicy.isSessionActive(nowMs, endAtMs)) expireMonitoringSession()
      return
    }
    val text = readOtherAppScreen(packageName)?.trim()?.take(ScreenMonitoringPolicy.MAX_CAPTURE_CHARS)
      ?: return
    if (text.isBlank()) return
    // Mark the attempt so frequent events cannot re-read the tree every time.
    prefs.edit().putLong(KEY_LAST_CAPTURE_MS, nowMs).apply()
    appendMonitoringCapture(this, nowMs, text)
  }

  override fun onInterrupt() = Unit

  override fun onUnbind(intent: Intent?): Boolean {
    if (activeInstance === this) activeInstance = null
    return super.onUnbind(intent)
  }

  override fun onDestroy() {
    stopMonitoringLoop()
    if (activeInstance === this) activeInstance = null
    super.onDestroy()
  }

  fun readCurrentScreen(ownPackage: String): String? {
    val root = try {
      rootInActiveWindow
    } catch (_: Exception) {
      null
    } ?: return null

    if (root.packageName?.toString() != ownPackage) {
      try {
        root.recycle()
      } catch (_: Exception) {
        // Ignore an already-released root node.
      }
      return null
    }

    // collectVisibleText takes ownership and recycles every node.
    return collectVisibleText(root)
  }

  fun readOtherAppScreen(ownPackage: String): String? {
    val allWindows = try {
      windows.toList()
    } catch (_: Exception) {
      return readFallbackOtherAppRoot(ownPackage)
    }

    try {
      val candidates = allWindows
        .filter { window ->
          window.type == AccessibilityWindowInfo.TYPE_APPLICATION &&
            (window.isFocused || window.isActive)
        }
        .sortedByDescending { it.isFocused }

      for (window in candidates) {
        var root: AccessibilityNodeInfo? = null
        try {
          val selectedRoot = window.root ?: continue
          root = selectedRoot
          val packageName = selectedRoot.packageName?.toString()
          if (packageName.isNullOrBlank() || packageName == ownPackage) continue

          root = null // Ownership transfers to collectVisibleText.
          val text = collectVisibleText(selectedRoot)
          if (!text.isNullOrBlank()) return text
        } catch (_: Exception) {
          // A window may disappear while the user is switching applications.
        } finally {
          try {
            root?.recycle()
          } catch (_: Exception) {
            // Ignore an already-released root node.
          }
        }
      }
    } catch (_: Exception) {
      // Fall back to rootInActiveWindow below when window enumeration fails.
    } finally {
      // AccessibilityWindowInfo instances returned by getWindows are recyclable.
      allWindows.forEach { window ->
        try {
          window.recycle()
        } catch (_: Exception) {
          // Ignore windows already released by the framework.
        }
      }
    }

    return readFallbackOtherAppRoot(ownPackage)
  }

  private fun readFallbackOtherAppRoot(ownPackage: String): String? {
    val activeRoot = try {
      rootInActiveWindow
    } catch (_: Exception) {
      null
    } ?: return null

    val packageName = activeRoot.packageName?.toString()
    if (packageName.isNullOrBlank() || packageName == ownPackage) {
      try {
        activeRoot.recycle()
      } catch (_: Exception) {
        // Ignore an already-released root node.
      }
      return null
    }
    return collectVisibleText(activeRoot)
  }

  /**
   * Takes ownership of root. Every obtained AccessibilityNodeInfo is
   * recycled, including queued children left behind when either bound is hit.
   */
  private fun collectVisibleText(root: AccessibilityNodeInfo): String? {
    val queue = ArrayDeque<AccessibilityNodeInfo>()
    val seen = HashSet<String>()
    val output = StringBuilder()
    queue.add(root)
    var visited = 0

    try {
      while (queue.isNotEmpty() && visited < MAX_VISITED_NODES && output.length < MAX_OUTPUT_CHARS) {
        val node = queue.removeFirst()
        visited += 1
        try {
          // Skip editable/password subtrees so text nested inside them is not read.
          if (!node.isPassword && !node.isEditable) {
            if (node.isVisibleToUser) {
              val candidates = listOfNotNull(
                node.text?.toString()?.trim()?.takeIf { it.isNotEmpty() },
                node.contentDescription?.toString()?.trim()?.takeIf { it.isNotEmpty() },
              )

              for (candidate in candidates) {
                val safe = redactPrivatePatterns(candidate).take(MAX_NODE_TEXT_CHARS)
                if (safe.isNotBlank() && seen.add(safe)) {
                  if (output.isNotEmpty()) output.append('\n')
                  output.append(safe)
                  if (output.length >= MAX_OUTPUT_CHARS) break
                }
              }
            }

            val remainingNodeBudget = (MAX_VISITED_NODES - visited - queue.size).coerceAtLeast(0)
            val childCount = node.childCount.coerceAtMost(remainingNodeBudget)
            for (index in 0 until childCount) {
              try {
                node.getChild(index)?.let(queue::addLast)
              } catch (_: Exception) {
                // The accessibility tree can change while it is traversed.
              }
            }
          }
        } finally {
          try {
            node.recycle()
          } catch (_: Exception) {
            // Continue draining any queued nodes.
          }
        }
      }
    } finally {
      // The node/character bounds can leave children in the queue.
      while (queue.isNotEmpty()) {
        try {
          queue.removeFirst().recycle()
        } catch (_: Exception) {
          // Continue releasing the remaining nodes.
        }
      }
    }

    return output.toString().trim().take(MAX_OUTPUT_CHARS).takeIf { it.isNotEmpty() }
  }

  private fun redactPrivatePatterns(value: String): String {
    val preservedDates = mutableListOf<String>()
    val protectedValue = ISO_DATE_PATTERN.replace(value) { match ->
      val index = preservedDates.size
      preservedDates.add(match.value)
      "__BADBOY_DATE_" + index + "__"
    }

    val redacted = protectedValue
      .replace(EMAIL_PATTERN, "[email]")
      .replace(OTP_PATTERN, "$1: [code]")
      .replace(CVV_PATTERN, "$1: [redacted]")
      .replace(ACCOUNT_PATTERN, "$1: [redacted]")
      .replace(IBAN_PATTERN, "$1: [redacted]")
      .replace(PASSWORD_PATTERN, "$1: [redacted]")
      .replace(API_CREDENTIAL_PATTERN, "$1: [redacted]")
      .replace(AUTHORIZATION_PATTERN, "$1 [redacted]")
      .replace(COOKIE_PATTERN, "$1[redacted]")
      .replace(URL_SECRET_PATTERN, "$1[redacted]")
      .replace(JWT_PATTERN, "[token]")
      .replace(SECRET_TOKEN_PATTERN, "[secret token]")
      .replace(CARD_NUMBER_PATTERN, "[card number]")
      .replace(PHONE_OR_ACCOUNT_PATTERN, "[phone/account number]")

    return DATE_PLACEHOLDER_PATTERN.replace(redacted) { match ->
      preservedDates.getOrNull(match.groupValues[1].toIntOrNull() ?: -1) ?: ""
    }
  }

  companion object {
    private const val MAX_VISITED_NODES = 140
    private const val MAX_OUTPUT_CHARS = 4_500
    private const val MAX_NODE_TEXT_CHARS = 260

    private val EMAIL_PATTERN = Regex("[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}", RegexOption.IGNORE_CASE)
    private val CARD_NUMBER_PATTERN = Regex("\\b(?:\\d[ -]?){13,19}\\b")
    private val PHONE_OR_ACCOUNT_PATTERN = Regex("\\+?\\d(?:[\\s().-]{0,4}\\d){9,}")
    private val OTP_PATTERN = Regex("\\b(OTP|one[- ]time code|verification code|security code|2FA code)(?:\\s*[:=]\\s*|\\s+)\\d{4,8}\\b", RegexOption.IGNORE_CASE)
    private val CVV_PATTERN = Regex("\\b(cvv|cvc|card security code)\\s*[:=]\\s*\\d{3,4}\\b", RegexOption.IGNORE_CASE)
    private val ACCOUNT_PATTERN = Regex("\\b(account number|bank account|routing number|national id|ssn)\\s*[:=]\\s*[A-Z0-9 -]{6,34}\\b", RegexOption.IGNORE_CASE)
    private val IBAN_PATTERN = Regex("\\b(IBAN)(?:\\s*[:=]\\s*|\\s+)[A-Z]{2}\\d{2}[A-Z0-9]{11,30}\\b", RegexOption.IGNORE_CASE)
    private val PASSWORD_PATTERN = Regex("\\b(password|passcode|pin|cvv|cvc|security answer|secret)\\s*[:=]\\s*[^\\r\\n]+", RegexOption.IGNORE_CASE)
    private val API_CREDENTIAL_PATTERN = Regex("\\b(api[-_ ]?key|access token|refresh token|client secret|secret key)\\s*[:=]\\s*[^\\r\\n]+", RegexOption.IGNORE_CASE)
    private val AUTHORIZATION_PATTERN = Regex("\\b(authorization\\s*[:=]\\s*(?:bearer|basic))\\s+\\S+", RegexOption.IGNORE_CASE)
    private val COOKIE_PATTERN = Regex("\\b(cookie\\s*[:=]\\s*)[^\\r\\n]+", RegexOption.IGNORE_CASE)
    private val URL_SECRET_PATTERN = Regex("([?&](?:access_token|api_key|token|key|secret|password|auth|code|session)=)[^&#\\s]+", RegexOption.IGNORE_CASE)
    private val JWT_PATTERN = Regex("\\beyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\b")
    private val SECRET_TOKEN_PATTERN = Regex("\\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|cf_[A-Za-z0-9_-]{20,}|sbp_[A-Za-z0-9_-]{20,}|\\d{8,10}:[A-Za-z0-9_-]{30,})\\b")
    private val ISO_DATE_PATTERN = Regex("\\b\\d{4}-\\d{2}-\\d{2}(?:[ T]\\d{2}:\\d{2}(?::\\d{2})?)?\\b")
    private val DATE_PLACEHOLDER_PATTERN = Regex("__BADBOY_DATE_(\\d+)__")
    @Volatile private var activeInstance: BadboyScreenReaderService? = null

    fun isServiceConnected(): Boolean = activeInstance != null

    fun readCurrentScreen(ownPackage: String): String? =
      activeInstance?.readCurrentScreen(ownPackage)

    fun readOtherAppScreen(ownPackage: String): String? =
      activeInstance?.readOtherAppScreen(ownPackage)

    // ---- Opt-in Screen Monitoring (user-started, user-timed sessions) ----

    private const val MONITORING_PREFS = "screen_monitoring"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_INTERVAL_SEC = "interval_sec"
    private const val KEY_END_AT_MS = "end_at_ms"
    private const val KEY_LAST_CAPTURE_MS = "last_capture_ms"
    private const val DEFAULT_INTERVAL_SEC = 60
    private const val CAPTURES_FILE = "screen_monitoring_captures.jsonl"
    private val capturesLock = Any()

    fun startMonitoring(context: Context, intervalSec: Int, durationMin: Int): Boolean {
      val instance = activeInstance ?: return false
      val nowMs = System.currentTimeMillis()
      val safeInterval = ScreenMonitoringPolicy.sanitizeIntervalSec(intervalSec)
      context.getSharedPreferences(MONITORING_PREFS, Context.MODE_PRIVATE).edit()
        .putBoolean(KEY_ENABLED, true)
        .putInt(KEY_INTERVAL_SEC, safeInterval)
        .putLong(KEY_END_AT_MS, ScreenMonitoringPolicy.sessionEndMs(nowMs, durationMin))
        .putLong(KEY_LAST_CAPTURE_MS, 0L)
        .apply()
      instance.scheduleMonitoringLoop()
      return true
    }

    fun stopMonitoring(context: Context): Boolean {
      context.getSharedPreferences(MONITORING_PREFS, Context.MODE_PRIVATE).edit()
        .putBoolean(KEY_ENABLED, false)
        .putLong(KEY_END_AT_MS, 0L)
        .apply()
      activeInstance?.stopMonitoringLoop()
      return true
    }

    fun monitoringStatus(context: Context): Map<String, Any> {
      val prefs = context.getSharedPreferences(MONITORING_PREFS, Context.MODE_PRIVATE)
      val nowMs = System.currentTimeMillis()
      val endAtMs = prefs.getLong(KEY_END_AT_MS, 0L)
      val active = prefs.getBoolean(KEY_ENABLED, false) &&
        ScreenMonitoringPolicy.isSessionActive(nowMs, endAtMs)
      if (prefs.getBoolean(KEY_ENABLED, false) && !active) {
        // Session elapsed: persist the stopped state instead of reporting it forever.
        prefs.edit().putBoolean(KEY_ENABLED, false).putLong(KEY_END_AT_MS, 0L).apply()
        activeInstance?.stopMonitoringLoop()
      }
      return mapOf(
        "active" to active,
        "intervalSec" to prefs.getInt(KEY_INTERVAL_SEC, DEFAULT_INTERVAL_SEC),
        "endsAtMs" to if (active) endAtMs else 0L,
        "remainingMs" to if (active) (endAtMs - nowMs).coerceAtLeast(0L) else 0L,
        "captureCount" to readMonitoringCaptures(context).size,
      )
    }

    fun readMonitoringCaptures(context: Context): List<Map<String, Any>> =
      synchronized(capturesLock) {
        val file = File(context.filesDir, CAPTURES_FILE)
        if (!file.exists()) return@synchronized emptyList()
        try {
          file.readLines().mapNotNull { line ->
            try {
              val json = JSONObject(line)
              mapOf<String, Any>(
                "capturedAtMs" to json.optLong("t", 0L),
                "text" to json.optString("text", ""),
              )
            } catch (_: Exception) {
              null
            }
          }.filter { (it["text"] as? String)?.isNotBlank() == true }
        } catch (_: Exception) {
          emptyList()
        }
      }

    fun clearMonitoringCaptures(context: Context): Boolean {
      synchronized(capturesLock) {
        try {
          File(context.filesDir, CAPTURES_FILE).delete()
        } catch (_: Exception) {
          return false
        }
      }
      return true
    }

    private fun appendMonitoringCapture(context: Context, capturedAtMs: Long, text: String) {
      synchronized(capturesLock) {
        try {
          val file = File(context.filesDir, CAPTURES_FILE)
          val existing = if (file.exists()) file.readLines() else emptyList()
          val lastText = existing.lastOrNull()?.let { line ->
            try {
              JSONObject(line).optString("text", "")
            } catch (_: Exception) {
              ""
            }
          }
          if (ScreenMonitoringPolicy.isDuplicateOfLast(text, lastText)) return
          val entry = JSONObject()
            .put("t", capturedAtMs)
            .put("text", text.take(ScreenMonitoringPolicy.MAX_CAPTURE_CHARS))
            .toString()
          val trimmed = ScreenMonitoringPolicy.trimToNewest(existing + entry)
          file.writeText(trimmed.joinToString(separator = "\n", postfix = "\n"))
        } catch (_: Exception) {
          // A failed on-device write must never break screen reading.
        }
      }
    }
  }
}
