package expo.modules.badboywakeword

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

/**
 * Receives the notification "Exit" actions. Toggling one feature off only
 * updates that feature's flag; the service then refreshes the single
 * notification, or removes it entirely when both features are off.
 *
 * Mic Exit / Stop All also marks [CombinedServiceState.userStoppedWake] so
 * the JS layer can distinguish an explicit user stop from a transient
 * stopped status (e.g. missing microphone permission).
 */
class ServiceActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context?, intent: Intent?) {
    val appContext = context ?: return
    val saved = CombinedServiceState.load(appContext)
    val action = intent?.action
    val updated = NotificationState.afterStopAction(saved, action)
    val userStoppedWake = when (action) {
      BadboyWakeWordService.ACTION_STOP_WAKE,
      BadboyWakeWordService.ACTION_STOP_ALL -> true
      else -> CombinedServiceState.isUserStoppedWake(appContext)
    }
    CombinedServiceState.save(appContext, updated, userStoppedWake = userStoppedWake)
    BadboyWakeWordBridge.terminalUpdated(updated, userStoppedWake)

    val serviceIntent = Intent(appContext, BadboyWakeWordService::class.java)
      .setAction(action)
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
      TerminalServerControl.shutdownAsync { pendingResult.finish() }
    }
  }
}
