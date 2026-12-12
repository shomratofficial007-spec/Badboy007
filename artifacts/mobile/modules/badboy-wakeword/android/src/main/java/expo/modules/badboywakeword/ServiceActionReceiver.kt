package expo.modules.badboywakeword

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

/**
 * Receives the notification "Exit" actions. Toggling one feature off only
 * updates that feature's flag; the service then refreshes the single
 * notification, or removes it entirely when both features are off.
 */
class ServiceActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context?, intent: Intent?) {
    val appContext = context ?: return
    val saved = CombinedServiceState.load(appContext)
    val updated = when (intent?.action) {
      BadboyWakeWordService.ACTION_STOP_TERMINAL -> saved.copy(terminalRunning = false)
      BadboyWakeWordService.ACTION_STOP_WAKE -> saved.copy(wakeWordRunning = false)
      BadboyWakeWordService.ACTION_STOP_ALL -> NotificationState.STOPPED
      else -> saved
    }
    CombinedServiceState.save(appContext, updated)
    BadboyWakeWordBridge.terminalUpdated(updated)

    val serviceIntent = Intent(appContext, BadboyWakeWordService::class.java)
      .setAction(intent?.action)
    if (updated.wakeWordRunning || updated.terminalRunning) {
      try {
        if (Build.VERSION.SDK_INT >= 26) appContext.startForegroundService(serviceIntent)
        else appContext.startService(serviceIntent)
      } catch (_: Exception) {
        try { appContext.startService(serviceIntent) } catch (_: Exception) { }
      }
    } else {
      appContext.stopService(serviceIntent)
    }
  }
}
