package expo.modules.badboywakeword

import android.content.Context
import java.net.HttpURLConnection
import java.net.URL

/**
 * Shuts down the loopback terminal HTTP server owned by the embedded Node.js
 * runtime. Notification "Exit" actions and the in-app Stop path both use this
 * helper so the server stops accepting requests even when the React Native UI
 * is not running. The request only targets 127.0.0.1 and authenticates with
 * the app-local terminal token stored by BadboyWakeWordModule.
 */
internal object TerminalServerControl {
  private const val TERMINAL_PREFS = "badboy_terminal"
  private const val TOKEN_KEY = "token"
  private const val SHUTDOWN_URL = "http://127.0.0.1:3000/shutdown"
  private const val TIMEOUT_MS = 2000

  fun shutdownAsync(context: Context, onDone: (() -> Unit)? = null) {
    val appContext = context.applicationContext ?: context
    val token = appContext.getSharedPreferences(TERMINAL_PREFS, Context.MODE_PRIVATE)
      .getString(TOKEN_KEY, null)
    if (token.isNullOrBlank()) {
      onDone?.invoke()
      return
    }
    try {
      val worker = Thread({ requestShutdown(token, onDone) }, "BadboyTerminalShutdown")
      worker.isDaemon = true
      worker.start()
    } catch (_: Exception) {
      onDone?.invoke()
    }
  }

  private fun requestShutdown(token: String, onDone: (() -> Unit)?) {
    var connection: HttpURLConnection? = null
    try {
      connection = (URL(SHUTDOWN_URL).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = TIMEOUT_MS
        readTimeout = TIMEOUT_MS
        doOutput = true
        setRequestProperty("x-badboy-terminal-token", token)
        setRequestProperty("Content-Length", "0")
      }
      connection.outputStream.use { }
      connection.responseCode
    } catch (_: Exception) {
      // The Node runtime or loopback server may already be stopped.
    } finally {
      connection?.disconnect()
      onDone?.invoke()
    }
  }
}
