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
 *
 * [userStoppedWake] records an explicit notification Mic Exit (or Stop All).
 * It is distinct from a transient `stopped` status caused by missing
 * microphone permission: the JS layer only disables the wakeWordEnabled
 * setting when this flag is true, so granting permission later can resume
 * without the user having to flip the switch again. Starting wake from the
 * module (or enabling the setting) clears the flag.
 */
internal object CombinedServiceState {
  private const val STATE_PREFS_NAME = "badboy_wakeword_state"
  private const val KEY_WAKE = "wake_word_running"
  private const val KEY_TERMINAL = "terminal_running"
  private const val KEY_USER_STOPPED_WAKE = "user_stopped_wake"

  data class State(
    val wakeWordRunning: Boolean,
    val terminalRunning: Boolean,
    val userStoppedWake: Boolean = false,
  ) {
    fun toFlags(): NotificationState.CombinedFlags =
      NotificationState.CombinedFlags(wakeWordRunning = wakeWordRunning, terminalRunning = terminalRunning)
  }

  fun load(context: Context): NotificationState.CombinedFlags {
    val prefs = context.getSharedPreferences(STATE_PREFS_NAME, Context.MODE_PRIVATE)
    return NotificationState.CombinedFlags(
      wakeWordRunning = prefs.getBoolean(KEY_WAKE, false),
      terminalRunning = prefs.getBoolean(KEY_TERMINAL, false),
    )
  }

  fun loadFull(context: Context): State {
    val prefs = context.getSharedPreferences(STATE_PREFS_NAME, Context.MODE_PRIVATE)
    return State(
      wakeWordRunning = prefs.getBoolean(KEY_WAKE, false),
      terminalRunning = prefs.getBoolean(KEY_TERMINAL, false),
      userStoppedWake = prefs.getBoolean(KEY_USER_STOPPED_WAKE, false),
    )
  }

  fun save(context: Context, flags: NotificationState.CombinedFlags, userStoppedWake: Boolean? = null) {
    val prefs = context.getSharedPreferences(STATE_PREFS_NAME, Context.MODE_PRIVATE)
    val editor = prefs.edit()
      .putBoolean(KEY_WAKE, flags.wakeWordRunning)
      .putBoolean(KEY_TERMINAL, flags.terminalRunning)
    if (userStoppedWake != null) {
      editor.putBoolean(KEY_USER_STOPPED_WAKE, userStoppedWake)
    }
    editor.apply()
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
      .putBoolean(PREF_ENABLED, flags.wakeWordRunning)
      .apply()
  }

  fun markUserStoppedWake(context: Context, stopped: Boolean) {
    context.getSharedPreferences(STATE_PREFS_NAME, Context.MODE_PRIVATE).edit()
      .putBoolean(KEY_USER_STOPPED_WAKE, stopped)
      .apply()
  }

  fun isUserStoppedWake(context: Context): Boolean =
    context.getSharedPreferences(STATE_PREFS_NAME, Context.MODE_PRIVATE)
      .getBoolean(KEY_USER_STOPPED_WAKE, false)
}
