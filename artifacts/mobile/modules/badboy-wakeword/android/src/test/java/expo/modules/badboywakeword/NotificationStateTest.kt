package expo.modules.badboywakeword

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationStateTest {
  private fun flags(wake: Boolean, terminal: Boolean) =
    NotificationState.CombinedFlags(wakeWordRunning = wake, terminalRunning = terminal)

  @Test
  fun bothRunningTitleAndTwoExitActions() {
    val both = flags(wake = true, terminal = true)
    assertEquals("Terminal & Wake Word Running", NotificationState.title(both))
    assertEquals(
      listOf(NotificationState.ActionKind.TERMINAL, NotificationState.ActionKind.MIC),
      NotificationState.actions(both),
    )
    assertEquals(
      setOf(NotificationState.ForegroundKind.MICROPHONE, NotificationState.ForegroundKind.SPECIAL_USE),
      NotificationState.foregroundKinds(both),
    )
  }

  @Test
  fun wakeOnlyTitleAndSingleMicExit() {
    val wakeOnly = flags(wake = true, terminal = false)
    assertEquals("Wake Word Running", NotificationState.title(wakeOnly))
    assertEquals(listOf(NotificationState.ActionKind.MIC), NotificationState.actions(wakeOnly))
    assertEquals(
      setOf(NotificationState.ForegroundKind.MICROPHONE),
      NotificationState.foregroundKinds(wakeOnly),
    )
  }

  @Test
  fun terminalOnlyTitleAndSingleTerminalExit() {
    val terminalOnly = flags(wake = false, terminal = true)
    assertEquals("Terminal Running", NotificationState.title(terminalOnly))
    assertEquals(listOf(NotificationState.ActionKind.TERMINAL), NotificationState.actions(terminalOnly))
    assertEquals(
      setOf(NotificationState.ForegroundKind.SPECIAL_USE),
      NotificationState.foregroundKinds(terminalOnly),
    )
  }

  @Test
  fun nothingRunningHasNoTitleActionsOrKinds() {
    val none = flags(wake = false, terminal = false)
    assertNull(NotificationState.title(none))
    assertEquals(emptyList<NotificationState.ActionKind>(), NotificationState.actions(none))
    assertEquals(emptySet<NotificationState.ForegroundKind>(), NotificationState.foregroundKinds(none))
  }

  @Test
  fun notificationStopWakeActionClearsWakeFlagForBootRestore() {
    val both = flags(wake = true, terminal = true)
    val updated = NotificationState.afterStopAction(both, BadboyWakeWordService.ACTION_STOP_WAKE)
    assertEquals(flags(wake = false, terminal = true), updated)
  }

  @Test
  fun notificationStopTerminalActionKeepsWakeRunning() {
    val both = flags(wake = true, terminal = true)
    val updated = NotificationState.afterStopAction(both, BadboyWakeWordService.ACTION_STOP_TERMINAL)
    assertEquals(flags(wake = true, terminal = false), updated)
  }

  @Test
  fun notificationStopAllActionClearsBothFlags() {
    val both = flags(wake = true, terminal = true)
    assertEquals(NotificationState.STOPPED, NotificationState.afterStopAction(both, BadboyWakeWordService.ACTION_STOP_ALL))
  }

  @Test
  fun explicitStartWakeEnablesOnlyWakeAndPreservesTerminal() {
    val terminalOnly = flags(wake = false, terminal = true)
    assertEquals(
      flags(wake = true, terminal = true),
      NotificationState.desiredFlags(terminalOnly, BadboyWakeWordService.ACTION_START_WAKE),
    )
  }

  @Test
  fun explicitStartTerminalEnablesOnlyTerminalAndPreservesWake() {
    val wakeOnly = flags(wake = true, terminal = false)
    assertEquals(
      flags(wake = true, terminal = true),
      NotificationState.desiredFlags(wakeOnly, BadboyWakeWordService.ACTION_START_TERMINAL),
    )
  }

  @Test
  fun restoreAndStickyRestartReproduceSavedFlagsExactly() {
    val terminalOnly = flags(wake = false, terminal = true)
    assertEquals(
      terminalOnly,
      NotificationState.desiredFlags(terminalOnly, BadboyWakeWordService.ACTION_RESTORE_STATE),
    )
    assertEquals(terminalOnly, NotificationState.desiredFlags(terminalOnly, null))
    assertEquals(
      NotificationState.STOPPED,
      NotificationState.desiredFlags(NotificationState.STOPPED, null),
    )
  }

  @Test
  fun unknownActionKeepsFlagsUnchanged() {
    val both = flags(wake = true, terminal = true)
    assertEquals(both, NotificationState.afterStopAction(both, "unknown"))
    assertEquals(both, NotificationState.afterStopAction(both, null))
  }

  @Test
  fun notificationMicExitWhileTerminalRunsKeepsTerminalAndRecordsUserStop() {
    val both = flags(wake = true, terminal = true)
    val updated = NotificationState.afterStopAction(both, BadboyWakeWordService.ACTION_STOP_WAKE)
    assertEquals(flags(wake = false, terminal = true), updated)
    // Terminal-only notification must still offer its Exit action, and the
    // shared foreground service must stay alive for it.
    assertEquals(listOf(NotificationState.ActionKind.TERMINAL), NotificationState.actions(updated))
    assertTrue(NotificationState.mustKeepServiceForTerminal(updated))
    // The Mic Exit is an explicit user stop.
    assertTrue(NotificationState.nextUserStoppedWake(false, BadboyWakeWordService.ACTION_STOP_WAKE))
  }

  @Test
  fun jsWakeStopPreservesExistingLatchesAndKeepsTerminalService() {
    val both = flags(wake = true, terminal = true)
    val updated = both.copy(wakeWordRunning = false)
    assertTrue(NotificationState.mustKeepServiceForTerminal(updated))
    // A JS wake stop never flips the explicit-user-stop latch on by itself:
    // neither through the stop-action mapping nor through the wake-only path.
    assertFalse(NotificationState.nextUserStoppedWake(false, "js-wake-stop"))
    assertTrue(NotificationState.nextUserStoppedWake(true, "js-wake-stop"))
  }

  @Test
  fun stopAllAndStopTerminalLatchRules() {
    assertTrue(NotificationState.nextUserStoppedWake(false, BadboyWakeWordService.ACTION_STOP_ALL))
    assertFalse(NotificationState.nextUserStoppedWake(false, BadboyWakeWordService.ACTION_STOP_TERMINAL))
    assertTrue(NotificationState.nextUserStoppedWake(true, BadboyWakeWordService.ACTION_STOP_TERMINAL))
    assertFalse(NotificationState.nextUserStoppedWake(false, null))
    assertFalse(NotificationState.mustKeepServiceForTerminal(flags(wake = false, terminal = false)))
  }
}
