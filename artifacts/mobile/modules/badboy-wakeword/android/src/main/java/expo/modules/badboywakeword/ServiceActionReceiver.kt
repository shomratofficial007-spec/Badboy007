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
    val updated = NotificationState.afterStopAction(saved, intent?.action)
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

    // The loopback Node terminal server lives outside this Android service, so
    // a notification Exit must also ask it to shut down even when no UI exists.
    if (saved.terminalRunning && !updated.terminalRunning) {
      val pendingResult = goAsync()
      TerminalServerControl.shutdownAsync(appContext) { pendingResult.finish() }
    }
  }
}
