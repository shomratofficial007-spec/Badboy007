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
 * Platform limits apply honestly: the system may reject a background
 * microphone foreground-service start (Android 12+ restrictions), and a
 * force-stopped app cannot run any receiver at all until the user opens it
 * again. Failures are caught and reflected in the bridge error state instead
 * of crashing the process; the in-app lifecycle still resumes the listener
 * whenever the app returns to the foreground.
 */
class WakeWordBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) {
      return
    }
    if (Build.VERSION.SDK_INT < 26) return
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    if (!prefs.getBoolean(PREF_ENABLED, false)) return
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
