package expo.modules.badboywakeword

import android.content.Context

/**
 * Persists the two independent feature flags so a sticky service restart
 * (or a notification action delivered while the service is down) restores
 * exactly the state the user left running.
 *
 * Every state write also mirrors wakeWordRunning into the boot-restore flag
 * (PREF_ENABLED) read by [WakeWordBootReceiver], so a notification stop or a
 * wake trigger cannot leave a stale enabled=true behind and restart listening
 * after a reboot.
 */
internal object CombinedServiceState {
  private const val STATE_PREFS_NAME = "badboy_wakeword_state"
  private const val KEY_WAKE = "wake_word_running"
  private const val KEY_TERMINAL = "terminal_running"

  fun load(context: Context): NotificationState.CombinedFlags {
    val prefs = context.getSharedPreferences(STATE_PREFS_NAME, Context.MODE_PRIVATE)
    return NotificationState.CombinedFlags(
      wakeWordRunning = prefs.getBoolean(KEY_WAKE, false),
      terminalRunning = prefs.getBoolean(KEY_TERMINAL, false),
    )
  }

  fun save(context: Context, flags: NotificationState.CombinedFlags) {
    context.getSharedPreferences(STATE_PREFS_NAME, Context.MODE_PRIVATE).edit()
      .putBoolean(KEY_WAKE, flags.wakeWordRunning)
      .putBoolean(KEY_TERMINAL, flags.terminalRunning)
      .apply()
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
      .putBoolean(PREF_ENABLED, flags.wakeWordRunning)
      .apply()
  }
}
