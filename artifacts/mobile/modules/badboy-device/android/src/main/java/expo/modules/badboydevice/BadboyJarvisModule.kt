package expo.modules.badboydevice

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class BadboyJarvisModule : Module() {
  private fun startServiceCompat(context: Context, intent: Intent) {
    try {
      if (android.os.Build.VERSION.SDK_INT >= 26) {
        context.startForegroundService(intent)
      } else {
        context.startService(intent)
      }
    } catch (cause: Exception) {
      throw IllegalStateException("Android could not start the Jarvis floating assistant service: ${cause.message ?: "service start rejected"}", cause)
    }
  }

  private fun isAccessibilityServiceEnabled(context: Context): Boolean {
    val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
    val expected = ComponentName(context, BadboyScreenReaderService::class.java).flattenToString()
    return enabled.split(':').any { it.equals(expected, ignoreCase = true) }
  }

  override fun definition() = ModuleDefinition {
    Name("BadboyJarvis")
    Events("onFloatingAssistantStopRequested")
    OnCreate { BadboyJarvisBridge.emitStop = { sendEvent("onFloatingAssistantStopRequested", Bundle()) } }
    OnDestroy { BadboyJarvisBridge.emitStop = null }
    Function("canDrawOverlays") {
      appContext.reactContext?.let { Settings.canDrawOverlays(it) } ?: false
    }
    AsyncFunction("openOverlayPermissionSettings") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      context.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + context.packageName)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    }
    AsyncFunction("startFloatingAssistant") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      if (!Settings.canDrawOverlays(context)) throw SecurityException("Allow display over other apps before enabling the floating assistant.")
      val intent = Intent(context, FloatingAssistantService::class.java).setAction(FloatingAssistantService.ACTION_SHOW_WIDGET)
      startServiceCompat(context, intent)
      true
    }
    AsyncFunction("ensureFloatingAssistant") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      if (!Settings.canDrawOverlays(context)) throw SecurityException("Allow display over other apps before enabling the floating assistant.")
      val intent = Intent(context, FloatingAssistantService::class.java)
      startServiceCompat(context, intent)
      true
    }
    AsyncFunction("showFloatingAssistant") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      if (!Settings.canDrawOverlays(context)) throw SecurityException("Allow display over other apps before enabling the floating assistant.")
      if (!FloatingAssistantService.showActiveWidget()) {
        val intent = Intent(context, FloatingAssistantService::class.java).setAction(FloatingAssistantService.ACTION_SHOW_WIDGET)
        startServiceCompat(context, intent)
      }
      true
    }
    AsyncFunction("stopFloatingAssistant") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      FloatingAssistantService.clearPendingStatus()
      context.stopService(Intent(context, FloatingAssistantService::class.java))
      true
    }
    AsyncFunction("hideFloatingAssistant") {
      FloatingAssistantService.hideActiveWidget()
      true
    }
    AsyncFunction("setFloatingAssistantStatus") { status: String ->
      FloatingAssistantService.updateActiveStatus(status.take(120))
      true
    }
    Function("isAccessibilityEnabled") {
      val context = appContext.reactContext
      if (context == null) false else isAccessibilityServiceEnabled(context)
    }
    AsyncFunction("openAccessibilitySettings") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    }
    AsyncFunction("readVisibleScreenText") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      if (!isAccessibilityServiceEnabled(context)) {
        throw SecurityException("Enable Badboy Screen Awareness in Android Accessibility settings first.")
      }
      if (!BadboyScreenReaderService.isServiceConnected()) {
        throw IllegalStateException("Badboy Screen Reader is enabled in settings, but Android has not connected the service yet. Toggle it off and back on in Accessibility settings.")
      }
      BadboyScreenReaderService.readCurrentScreen(context.packageName) ?: throw IllegalStateException("No readable screen text is currently available.")
    }
    AsyncFunction("startScreenMonitoring") { intervalSec: Int, durationMin: Int ->
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      if (!isAccessibilityServiceEnabled(context)) {
        throw SecurityException("Enable Badboy Screen Awareness in Android Accessibility settings first.")
      }
      if (!BadboyScreenReaderService.isServiceConnected()) {
        throw IllegalStateException("Badboy Screen Reader is enabled in settings, but Android has not connected the service yet. Toggle it off and back on in Accessibility settings.")
      }
      BadboyScreenReaderService.startMonitoring(context, intervalSec, durationMin)
    }
    AsyncFunction("stopScreenMonitoring") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      BadboyScreenReaderService.stopMonitoring(context)
    }
    Function("getScreenMonitoringStatus") {
      val context = appContext.reactContext ?: return@Function emptyMap<String, Any>()
      BadboyScreenReaderService.monitoringStatus(context)
    }
    AsyncFunction("readScreenMonitoringCaptures") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      BadboyScreenReaderService.readMonitoringCaptures(context)
    }
    AsyncFunction("clearScreenMonitoringCaptures") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android context unavailable")
      BadboyScreenReaderService.clearMonitoringCaptures(context)
    }
  }
}

internal object BadboyJarvisBridge {
  @Volatile var emitStop: (() -> Unit)? = null
  fun requestVoiceStop(): Boolean {
    val handler = emitStop ?: return false
    handler.invoke()
    return true
  }
}
