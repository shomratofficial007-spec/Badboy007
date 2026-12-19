package expo.modules.badboywakeword

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class TerminalServerControlTest {
  @Test
  fun stopEnvelopeMatchesRnBridgeMessageCodec() {
    assertEquals(
      "{\"event\":\"terminal-control\",\"payload\":\"[{\\\"action\\\":\\\"stop\\\"}]\"}",
      TerminalServerControl.stopEnvelope(),
    )
  }

  @Test
  fun missingNodeBridgeFailsClosedWithoutThrowing() {
    assertFalse(TerminalServerControl.sendStopToNode())
  }

  @Test
  fun shutdownWithoutNodeBridgeStillInvokesCallback() {
    var called = false
    TerminalServerControl.shutdownAsync { called = true }
    val deadline = System.currentTimeMillis() + 2000
    while (!called && System.currentTimeMillis() < deadline) {
      Thread.sleep(10)
    }
    assertEquals(true, called)
  }
}
