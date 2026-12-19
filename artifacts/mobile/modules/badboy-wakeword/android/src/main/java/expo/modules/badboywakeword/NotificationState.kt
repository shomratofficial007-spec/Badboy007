package expo.modules.badboywakeword

/**
 * Pure state rules for the single ongoing notification shared by the
 * wake-word listener and the developer terminal engine. Kept free of
 * Android framework types so every transition is unit-testable on the JVM.
 */
internal object NotificationState {
  internal data class CombinedFlags(
    val wakeWordRunning: Boolean,
    val terminalRunning: Boolean,
  )

  internal enum class ActionKind { TERMINAL, MIC }

  internal enum class ForegroundKind { MICROPHONE, SPECIAL_USE }

  internal val STOPPED = CombinedFlags(wakeWordRunning = false, terminalRunning = false)

  fun title(flags: CombinedFlags): String? = when {
    flags.wakeWordRunning && flags.terminalRunning -> "Terminal & Wake Word Running"
    flags.wakeWordRunning -> "Wake Word Running"
    flags.terminalRunning -> "Terminal Running"
    else -> null
  }

  fun actions(flags: CombinedFlags): List<ActionKind> = when {
    flags.wakeWordRunning && flags.terminalRunning -> listOf(ActionKind.TERMINAL, ActionKind.MIC)
    flags.wakeWordRunning -> listOf(ActionKind.MIC)
    flags.terminalRunning -> listOf(ActionKind.TERMINAL)
    else -> emptyList()
  }

  fun foregroundKinds(flags: CombinedFlags): Set<ForegroundKind> = buildSet {
    if (flags.wakeWordRunning) add(ForegroundKind.MICROPHONE)
    if (flags.terminalRunning) add(ForegroundKind.SPECIAL_USE)
  }

  /**
   * Resolves the flags a start command should run with. Explicit start
   * actions enable only their own feature while preserving the other saved
   * flag. Restoration (task removal, boot receiver, or a system sticky
   * restart without an action) reproduces the saved flags exactly so a
   * feature the user stopped never comes back on its own.
   */
  fun desiredFlags(saved: CombinedFlags, action: String?): CombinedFlags = when (action) {
    BadboyWakeWordService.ACTION_START_WAKE -> saved.copy(wakeWordRunning = true)
    BadboyWakeWordService.ACTION_START_TERMINAL -> saved.copy(terminalRunning = true)
    else -> saved
  }

  /**
   * Applies a notification "Exit" action to the persisted flags. Stopping wake
   * listening clears wakeWordRunning, which also clears the boot-restore flag
   * in CombinedServiceState.
   */
  fun afterStopAction(flags: CombinedFlags, action: String?): CombinedFlags = when (action) {
    BadboyWakeWordService.ACTION_STOP_TERMINAL -> flags.copy(terminalRunning = false)
    BadboyWakeWordService.ACTION_STOP_WAKE -> flags.copy(wakeWordRunning = false)
    BadboyWakeWordService.ACTION_STOP_ALL -> STOPPED
    else -> flags
  }

  /**
   * Advances the explicit-user-stop latch (`userStoppedWake`). Only the
   * notification Mic Exit and Stop All actions record a user stop; any other
   * action keeps the persisted value. A JS wake stop (setting toggle or voice
   * handoff) never reaches this helper, so it can never disable the setting.
   */
  fun nextUserStoppedWake(current: Boolean, action: String?): Boolean = when (action) {
    BadboyWakeWordService.ACTION_STOP_WAKE,
    BadboyWakeWordService.ACTION_STOP_ALL -> true
    else -> current
  }

  /**
   * The terminal engine shares the wake word foreground service. After a JS
   * wake-listener stop the service must stay alive while the terminal is
   * still running so the terminal keeps its notification and Exit action.
   */
  fun mustKeepServiceForTerminal(flags: CombinedFlags): Boolean = flags.terminalRunning
}
