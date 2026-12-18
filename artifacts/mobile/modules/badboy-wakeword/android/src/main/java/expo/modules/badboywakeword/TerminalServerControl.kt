package expo.modules.badboywakeword

/**
 * Asks the embedded Node.js terminal runtime to stop its loopback HTTP server.
 *
 * Notification "Exit" actions and the in-app Stop path both use this helper so
 * the server stops accepting requests even when the React Native UI is not
 * running. The stop message is delivered over nodejs-mobile's app-local
 * rn-bridge (in-process native bridge) instead of HTTP: no socket is opened
 * and no terminal token is sent to an unverified local listener. Cleartext
 * network policy is therefore irrelevant to shutdown.
 */
internal object TerminalServerControl {
  private const val NODE_MODULE_CLASS = "com.janeasystems.rn_nodejs_mobile.RNNodeJsMobileModule"
  private const val EVENTS_CHANNEL = "_EVENTS_"
  // Serialized rn-bridge MessageCodec envelope for event "terminal-control"
  // with payload [{ action: "stop" }].
  private const val STOP_ENVELOPE = """{"event":"terminal-control","payload":"[{\"action\":\"stop\"}]"}"""

  internal fun stopEnvelope(): String = STOP_ENVELOPE

  fun shutdownAsync(onDone: (() -> Unit)? = null) {
    try {
      val worker = Thread({
        try {
          sendStopToNode()
        } finally {
          onDone?.invoke()
        }
      }, "BadboyTerminalShutdown")
      worker.isDaemon = true
      worker.start()
    } catch (_: Exception) {
      onDone?.invoke()
    }
  }

  /**
   * Sends the stop event through the nodejs-mobile native bridge. Returns
   * false when Node was never started in this process or the bridge is absent
   * (in which case there is no terminal server to stop).
   */
  internal fun sendStopToNode(): Boolean {
    return try {
      val moduleClass = Class.forName(NODE_MODULE_CLASS)
      val instance = moduleClass.getField("_instance").get(null) ?: return false
      val send = moduleClass.getMethod(
        "sendMessageToNodeChannel",
        String::class.java,
        String::class.java,
      )
      send.invoke(instance, EVENTS_CHANNEL, STOP_ENVELOPE)
      true
    } catch (_: Throwable) {
      false
    }
  }
}
