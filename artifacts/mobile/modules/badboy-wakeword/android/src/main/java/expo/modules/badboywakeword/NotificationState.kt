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
}
