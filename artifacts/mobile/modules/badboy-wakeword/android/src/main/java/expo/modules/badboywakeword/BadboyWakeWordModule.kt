package expo.modules.badboywakeword

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

internal const val PREFS_NAME = "badboy_wakeword"
internal const val PREF_ENABLED = "enabled"
internal const val PREF_THRESHOLD = "threshold"

class BadboyWakeWordModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BadboyWakeWord")
    Events("onWakeWordDetected", "onWakeWordStatus")
    OnCreate { BadboyWakeWordBridge.emit = { name, payload -> sendEvent(name, payload) } }
    OnDestroy { BadboyWakeWordBridge.emit = null }
    // API 26 (Android 8) is the floor: NotificationChannel and
    // startForegroundService both require it, and the service guards its
    // microphone-type startForeground call for API 29+. The previous API 34
    // floor excluded Android 8-13 devices even though the TFLite/AudioRecord
    // pipeline itself needs nothing newer (verified on an Android 12 device).
    Function("isSupported") { Build.VERSION.SDK_INT >= 26 }
    AsyncFunction("getStatus") { BadboyWakeWordBridge.status() }
    AsyncFunction("start") { options: Map<String, Double>? ->
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      if (Build.VERSION.SDK_INT < 26) throw IllegalStateException("Android 8 (API 26) or newer is required")
      if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
        throw SecurityException("Microphone permission is required before starting Hey Badboy.")
      }
      val threshold = options?.get("threshold") ?: 0.696
      if (threshold <= 0.0 || threshold >= 1.0) throw IllegalArgumentException("Invalid wake threshold")
      val intent = Intent(context, BadboyWakeWordService::class.java).putExtra("threshold", threshold)
      BadboyWakeWordBridge.update("starting", false)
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
    AsyncFunction("stop") {
      val context = appContext.reactContext
      context?.stopService(Intent(context, BadboyWakeWordService::class.java))
      context?.getSharedPreferences(PREFS_NAME, android.content.Context.MODE_PRIVATE)?.edit()
        ?.putBoolean(PREF_ENABLED, false)
        ?.apply()
      BadboyWakeWordBridge.stopped()
      BadboyWakeWordBridge.status()
    }
  }
}

internal object BadboyWakeWordBridge {
  @Volatile var emit: ((String, Bundle) -> Unit)? = null
  @Volatile var state = "stopped"
  @Volatile var loaded = false
  fun status() = Bundle().apply {
    putString("state", state); putBoolean("enabled", state == "listening" || state == "starting")
    putBoolean("modelLoaded", loaded)
  }
  fun stopped() { state = "stopped"; loaded = false }
  fun update(next: String, modelLoaded: Boolean = loaded, message: String? = null) {
    state = next; loaded = modelLoaded
    val data = status(); if (message != null) data.putString("message", message)
    emit?.invoke("onWakeWordStatus", data)
  }
  fun detected(confidence: Float) {
    val data = Bundle().apply { putString("phrase", "hey-badboy"); putDouble("confidence", confidence.toDouble()); putLong("timestamp", System.currentTimeMillis()) }
    emit?.invoke("onWakeWordDetected", data)
  }
}
