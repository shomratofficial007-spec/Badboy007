package expo.modules.badboywakeword

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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
}
