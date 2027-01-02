package expo.modules.badboywakeword

import android.Manifest
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.SecureRandom

internal const val PREFS_NAME = "badboy_wakeword"
internal const val PREF_ENABLED = "enabled"
internal const val PREF_THRESHOLD = "threshold"

class BadboyWakeWordModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BadboyWakeWord")
    Events("onWakeWordDetected", "onWakeWordStatus", "onTerminalStatus")
    OnCreate { BadboyWakeWordBridge.emit = { name, payload -> sendEvent(name, payload) } }
    OnDestroy { BadboyWakeWordBridge.emit = null }
    // API 26 (Android 8) is the floor: NotificationChannel and
    // startForegroundService both require it, and the service guards its
    // microphone-type startForeground call for API 29+. The previous API 34
    // floor excluded Android 8-13 devices even though the TFLite/AudioRecord
    // pipeline itself needs nothing newer (verified on an Android 12 device).
    Function("isSupported") { Build.VERSION.SDK_INT >= 26 }
    AsyncFunction("getStatus") {
      val context = appContext.reactContext
      if (context != null) BadboyWakeWordBridge.combinedStatus(context) else BadboyWakeWordBridge.status()
    }
    Function("setPlaybackActive") { active: Boolean ->
      BadboyWakeWordBridge.playbackGate.setPlaybackActive(active)
    }
    // Phase 3 (additive): let the wake phrase interrupt TTS playback.
    Function("setBargeInEnabled") { enabled: Boolean ->
      BadboyWakeWordBridge.playbackGate.setBargeInEnabled(enabled)
    }
    AsyncFunction("getCombinedStatus") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      BadboyWakeWordBridge.combinedStatus(context)
    }
    Function("getTotalRamBytes") {
      val context = appContext.reactContext ?: return@Function null
      val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return@Function null
      val info = ActivityManager.MemoryInfo()
      manager.getMemoryInfo(info)
      if (info.totalMem > 0) info.totalMem else null
    }
    Function("getTerminalToken") {
      val context = appContext.reactContext ?: return@Function null
      val prefs = context.getSharedPreferences("badboy_terminal", Context.MODE_PRIVATE)
      val existing = prefs.getString("token", null)
      if (!existing.isNullOrBlank()) return@Function existing
      val bytes = ByteArray(32)
      SecureRandom().nextBytes(bytes)
      val token = bytes.joinToString("") { "%02x".format(it) }
      prefs.edit().putString("token", token).apply()
      token
    }
    AsyncFunction("openBatteryOptimizationSettings") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      try {
        val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + context.packageName))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        true
      } catch (_: Exception) {
        try {
          context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
          true
        } catch (_: Exception) {
          false
        }
      }
    }
    AsyncFunction("startTerminal") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      if (Build.VERSION.SDK_INT < 26) throw IllegalStateException("Android 8 or newer is required for the terminal engine")
      if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
        throw SecurityException("Notification permission is required to show terminal engine status.")
      }
      val saved = CombinedServiceState.load(context)
      BadboyWakeWordBridge.terminalUpdated(saved.copy(terminalRunning = true))
      val intent = Intent(context, BadboyWakeWordService::class.java)
        .setAction(BadboyWakeWordService.ACTION_START_TERMINAL)
      try {
        context.startForegroundService(intent)
      } catch (cause: Exception) {
        try {
          context.startService(intent)
        } catch (_: Exception) {
          BadboyWakeWordBridge.terminalUpdated(saved)
          throw cause
        }
      }
      BadboyWakeWordBridge.combinedStatus(context)
    }
    AsyncFunction("stopTerminal") {
      val context = appContext.reactContext
      if (context != null) {
        val saved = CombinedServiceState.load(context)
        val updated = saved.copy(terminalRunning = false)
        CombinedServiceState.save(context, updated)
        BadboyWakeWordBridge.terminalUpdated(updated)
        // Same app-local IPC shutdown path used by the notification Exit.
        TerminalServerControl.shutdownAsync()
        if (updated.wakeWordRunning || saved.terminalRunning) {
          val intent = Intent(context, BadboyWakeWordService::class.java)
            .setAction(BadboyWakeWordService.ACTION_STOP_TERMINAL)
          try {
            context.startForegroundService(intent)
          } catch (_: Exception) {
            try { context.startService(intent) } catch (_: Exception) { }
          }
        }
      }
      val ctx = appContext.reactContext
      if (ctx != null) BadboyWakeWordBridge.combinedStatus(ctx) else BadboyWakeWordBridge.status()
    }
    AsyncFunction("start") { options: Map<String, Double>? ->
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      if (Build.VERSION.SDK_INT < 26) throw IllegalStateException("Android 8 (API 26) or newer is required")
      if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
        throw SecurityException("Microphone permission is required before starting Hey Badboy.")
      }
      val threshold = options?.get("threshold") ?: 0.696
      if (threshold <= 0.0 || threshold >= 1.0) throw IllegalArgumentException("Invalid wake threshold")
      val intent = Intent(context, BadboyWakeWordService::class.java)
        .setAction(BadboyWakeWordService.ACTION_START_WAKE)
        .putExtra("threshold", threshold)
      BadboyWakeWordBridge.update("starting", false)
      // A fresh user start clears any previous explicit Mic Exit latch.
      CombinedServiceState.markUserStoppedWake(context, false)
      BadboyWakeWordBridge.userStoppedWake = false
      // Persist the enabled intent so WakeWordBootReceiver can restore the
      // listener after reboot/package replacement without any JS running.
      context.getSharedPreferences(PREFS_NAME, android.content.Context.MODE_PRIVATE).edit()
        .putBoolean(PREF_ENABLED, true)
        .putFloat(PREF_THRESHOLD, threshold.toFloat())
        .apply()
      try {
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
      } catch (cause: Exception) {
        context.getSharedPreferences(PREFS_NAME, android.content.Context.MODE_PRIVATE).edit()
          .putBoolean(PREF_ENABLED, false)
          .apply()
        BadboyWakeWordBridge.update("error", false, cause.message ?: "Wake word service could not start.")
        throw cause
      }
      Bundle().apply { putString("state", "starting"); putBoolean("enabled", true); putBoolean("modelLoaded", false) }
    }
    AsyncFunction("clearUserStoppedWake") {
      // Called only from the explicit Settings toggle-on path. Clears the
      // notification Mic Exit latch WITHOUT starting capture, so the
      // subsequent setting-driven start is a deliberate user enable rather
      // than the first-mount auto-start reviving an explicit Exit.
      val context = appContext.reactContext
      if (context != null) {
        CombinedServiceState.markUserStoppedWake(context, false)
        BadboyWakeWordBridge.userStoppedWake = false
      }
      val ctx = appContext.reactContext
      if (ctx != null) BadboyWakeWordBridge.combinedStatus(ctx) else BadboyWakeWordBridge.status()
    }
    AsyncFunction("stop") {
      val context = appContext.reactContext
      if (context != null) {
        // Persist the stopped wake state so CombinedServiceState stays in sync
        // with the boot-restore flag and a reboot cannot restart listening.
        // userStoppedWake is intentionally untouched: a JS wake stop (setting
        // toggle or voice handoff) is not a notification Mic Exit.
        val updated = CombinedServiceState.load(context).copy(wakeWordRunning = false)
        CombinedServiceState.save(context, updated)
        context.getSharedPreferences(PREFS_NAME, android.content.Context.MODE_PRIVATE).edit()
          .putBoolean(PREF_ENABLED, false)
          .apply()
        BadboyWakeWordBridge.stopped()
        if (NotificationState.mustKeepServiceForTerminal(updated)) {
          // The terminal engine shares this foreground service: stop only the
          // wake listener and keep the terminal-only notification alive.
          val intent = Intent(context, BadboyWakeWordService::class.java)
            .setAction(BadboyWakeWordService.ACTION_STOP_WAKE)
          try {
            context.startForegroundService(intent)
          } catch (_: Exception) {
            try { context.startService(intent) } catch (_: Exception) { }
          }
        } else {
          context.stopService(Intent(context, BadboyWakeWordService::class.java))
        }
        BadboyWakeWordBridge.terminalRunning = updated.terminalRunning
        BadboyWakeWordBridge.userStoppedWake = CombinedServiceState.isUserStoppedWake(context)
      } else {
        BadboyWakeWordBridge.stopped()
      }
      BadboyWakeWordBridge.status()
    }
  }
}

internal object BadboyWakeWordBridge {
  @Volatile var emit: ((String, Bundle) -> Unit)? = null
  // Shared by the module (JS thread) and service (detector thread) so TTS
  // playback pauses wake inference in the same process.
  val playbackGate = WakeWordPlaybackGate(clock = { android.os.SystemClock.elapsedRealtime() })
  @Volatile var state = "stopped"
  @Volatile var loaded = false
  @Volatile var wakeRunning = false
  @Volatile var terminalRunning = false
  @Volatile var userStoppedWake = false
  fun status() = Bundle().apply {
    putString("state", state); putBoolean("enabled", state == "listening" || state == "starting")
    putBoolean("modelLoaded", loaded)
    putBoolean("wakeWordRunning", wakeRunning); putBoolean("terminalRunning", terminalRunning)
    putBoolean("userStoppedWake", userStoppedWake)
  }
  fun combinedStatus(context: Context): Bundle {
    val full = CombinedServiceState.loadFull(context)
    wakeRunning = full.wakeWordRunning
    terminalRunning = full.terminalRunning
    userStoppedWake = full.userStoppedWake
    return Bundle().apply {
      putString("state", state)
      putBoolean("enabled", wakeRunning)
      putBoolean("modelLoaded", loaded)
      putBoolean("wakeWordRunning", wakeRunning); putBoolean("terminalRunning", terminalRunning)
      putBoolean("userStoppedWake", userStoppedWake)
    }
  }
  fun terminalUpdated(flags: NotificationState.CombinedFlags, stoppedWake: Boolean? = null) {
    wakeRunning = flags.wakeWordRunning
    terminalRunning = flags.terminalRunning
    if (stoppedWake != null) userStoppedWake = stoppedWake
    val data = Bundle().apply {
      putString("state", state)
      putBoolean("wakeWordRunning", wakeRunning); putBoolean("terminalRunning", terminalRunning)
      putBoolean("userStoppedWake", userStoppedWake)
    }
    emit?.invoke("onTerminalStatus", data)
  }
  fun stopped() { state = "stopped"; loaded = false; wakeRunning = false }
  fun update(next: String, modelLoaded: Boolean = loaded, message: String? = null) {
    state = next; loaded = modelLoaded
    if (next == "listening" || next == "starting") wakeRunning = true
    if (next == "stopped" || next == "error") wakeRunning = false
    val data = status(); if (message != null) data.putString("message", message)
    emit?.invoke("onWakeWordStatus", data)
  }
  fun detected(confidence: Float, speechOnset: Boolean, energyDb: Float) {
    val data = Bundle().apply {
      putString("phrase", "hey-badboy")
      putDouble("confidence", confidence.toDouble())
      putLong("timestamp", System.currentTimeMillis())
      putBoolean("speechOnset", speechOnset)
      putDouble("energyDb", energyDb.toDouble())
    }
    emit?.invoke("onWakeWordDetected", data)
  }
}
