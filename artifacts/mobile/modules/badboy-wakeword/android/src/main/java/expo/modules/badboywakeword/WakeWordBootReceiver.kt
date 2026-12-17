package expo.modules.badboywakeword

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build

/**
 * Restores the Hey Badboy listener after reboot or app update, but only when
 * the user previously started it from the app (persisted by the module's
 * start/stop functions) and microphone permission is still granted.
 *
 * The wake-word engine and boot receiver require Android 8 (API 26) or newer;
 * the app itself still installs and runs on Android 7 (API 24) and newer.
 * Service, foreground-service type and notification handling are version-gated.
 * Some Android versions restrict background foreground-service starts
 * (including microphone-type starts from BOOT_COMPLETED) unless the app is
 * exempt. A force-stopped app cannot run any receiver at all until the user
 * opens it again. Failures are caught and reflected in the bridge error state
 * instead of crashing; the in-app foreground lifecycle still resumes the
 * listener on every Android version where the wake-word feature is supported
 * when the app returns to the foreground.
 */
class WakeWordBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) {
      return
    }
    if (Build.VERSION.SDK_INT < 26) return
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    // CombinedServiceState is the source of truth for whether the user still
    // has wake listening enabled. A notification "Exit" action or a wake
    // trigger clears wakeWordRunning there, so a stale legacy PREF_ENABLED
    // must not restart listening after a reboot.
    if (!CombinedServiceState.load(context).wakeWordRunning) {
      if (prefs.getBoolean(PREF_ENABLED, false)) {
        prefs.edit().putBoolean(PREF_ENABLED, false).apply()
      }
      return
    }
    if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      BadboyWakeWordBridge.update("error", false, "Microphone permission is required to start Hey Badboy.")
      return
    }
    val threshold = prefs.getFloat(PREF_THRESHOLD, 0.696f).toDouble()
    val serviceIntent = Intent(context, BadboyWakeWordService::class.java).putExtra("threshold", threshold)
    try {
      context.startForegroundService(serviceIntent)
    } catch (cause: Exception) {
      BadboyWakeWordBridge.update("error", false, cause.message ?: "Wake word service could not start.")
    }
  }
}
