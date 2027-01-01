package expo.modules.badboydevice

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.res.Configuration
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.TextView
import android.widget.LinearLayout
import android.widget.Toast
import kotlin.math.abs

class FloatingAssistantService : Service() {
  private var windowManager: WindowManager? = null
  private var bubble: View? = null
  private var statusLabel: TextView? = null
  private var logoView: TextView? = null
  private var logoAnimator: ObjectAnimator? = null
  private var restoreWidgetX: Int? = null
  private var restoreWidgetY: Int? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    val currentBubble = bubble ?: return
    val currentParams = currentBubble.layoutParams as? WindowManager.LayoutParams
    restoreWidgetX = currentParams?.x
    restoreWidgetY = currentParams?.y
    try {
      windowManager?.removeView(currentBubble)
    } catch (_: Exception) {
      // The system may already have removed the overlay during rotation.
    }
    bubble = null
    statusLabel = null
    logoView = null
    showBubble()
  }

  private val mainHandler = Handler(Looper.getMainLooper())

  override fun onCreate() {
    super.onCreate()
    activeInstance = this
    pendingStatus?.let { currentStatus = it.take(120).ifBlank { DEFAULT_STATUS } }
    windowManager = getSystemService(WINDOW_SERVICE) as? WindowManager
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    return try {
      if (!Settings.canDrawOverlays(this)) {
        stopSelf()
        START_NOT_STICKY
      } else {
        startForegroundCompat()
        when (intent?.action) {
          ACTION_HIDE_WIDGET -> hideAndPersistBubble()
          ACTION_SHOW_WIDGET -> {
            setWidgetHiddenPreference(false)
            if (bubble == null) showBubble()
          }
          ACTION_UPDATE_STATUS -> {
            val status = intent.getStringExtra(EXTRA_STATUS) ?: DEFAULT_STATUS
            pendingStatus = status.take(120).ifBlank { DEFAULT_STATUS }
            updateStatus(status)
          }
          else -> {
            val hidden = getSharedPreferences(PREFERENCES, MODE_PRIVATE).getBoolean(WIDGET_HIDDEN, false)
            if (!hidden && bubble == null) showBubble()
          }
        }
        START_STICKY
      }
    } catch (_: Exception) {
      // Android may reject a foreground-service start if permission or OS
      // policy changed between the caller's check and this service callback.
      stopSelf()
      START_NOT_STICKY
    }
  }

  private fun showBubble() {
    val manager = windowManager ?: run {
      stopSelf()
      return
    }

    val bubbleView = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(8), dp(6), dp(6), dp(6))
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(24).toFloat()
        setColor(Color.rgb(5, 16, 31))
        setStroke(dp(1), Color.rgb(0, 180, 235))
      }
      elevation = dp(10).toFloat()
      contentDescription = "Badboy AI floating voice assistant. Drag to move, tap to open chat, close to hide the widget."
    }

    val mainContent = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(2), 0, dp(6), 0)
      contentDescription = "Open Badboy AI chat. Long-press to read visible screen text."
    }

    val logo = TextView(this).apply {
      text = "B"
      textSize = 17f
      setTextColor(Color.WHITE)
      gravity = Gravity.CENTER
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        colors = intArrayOf(Color.rgb(0, 217, 255), Color.rgb(32, 93, 220))
        setStroke(dp(1), Color.WHITE)
      }
      elevation = dp(4).toFloat()
    }
    logoView = logo

    val textColumn = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(9), 0, dp(4), 0)
    }
    val title = TextView(this).apply {
      text = "Badboy AI"
      textSize = 12f
      setTextColor(Color.WHITE)
      setTypeface(typeface, android.graphics.Typeface.BOLD)
    }
    val status = TextView(this).apply {
      text = "Badboy প্রস্তুত"
      textSize = 10f
      setTextColor(Color.rgb(160, 190, 215))
      maxLines = 1
      ellipsize = android.text.TextUtils.TruncateAt.END
    }
    statusLabel = status
    title.maxLines = 1
    title.ellipsize = android.text.TextUtils.TruncateAt.END
    textColumn.addView(title, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    textColumn.addView(status, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    mainContent.addView(logo, LinearLayout.LayoutParams(dp(42), dp(42)))
    mainContent.addView(textColumn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
    val density = resources.displayMetrics.density
    val screenWidthDp = (resources.displayMetrics.widthPixels / density).toInt()
    val widgetWidthDp = VoiceWidgetLayoutPolicy.widthDp(screenWidthDp)
    val widgetHeightDp = VoiceWidgetLayoutPolicy.heightDp(resources.configuration.fontScale)
    val widgetWidthPx = dp(widgetWidthDp)
    val widgetHeightPx = dp(widgetHeightDp)
    val rowHeightPx = (widgetHeightPx - dp(12)).coerceAtLeast(dp(50))
    bubbleView.addView(mainContent, LinearLayout.LayoutParams(0, rowHeightPx, 1f))

    val stopButtonWidthPx = dp(VoiceWidgetLayoutPolicy.stopButtonWidthDp(widgetWidthDp))
    val closeButtonWidthPx = dp(VoiceWidgetLayoutPolicy.closeButtonWidthDp(widgetWidthDp))
    val micButtonWidthPx = dp(VoiceWidgetLayoutPolicy.micButtonWidthDp(widgetWidthDp))

    val stopButton = TextView(this).apply {
      text = "■"
      textSize = 13f
      setTextColor(Color.rgb(255, 170, 120))
      gravity = Gravity.CENTER
      contentDescription = "Close the active voice conversation, stop recording and speech, then return to Hey Badboy standby."
      setOnClickListener {
        if (!BadboyJarvisBridge.requestVoiceStop()) {
          openAssistant(null)
        }
      }
    }
    bubbleView.addView(stopButton, LinearLayout.LayoutParams(stopButtonWidthPx, rowHeightPx))

    // Phase 3 (additive): "Talk to Jarvis" mic button. It only opens the app
    // with badboyai://jarvis?action=listen; the app stops any TTS playback
    // and starts listening there (bubble tap-to-interrupt). Drag on the main
    // bubble area and the stop/close buttons above are unchanged.
    val micButton = TextView(this).apply {
      text = "\uD83C\uDFA4"
      textSize = 15f
      gravity = Gravity.CENTER
      contentDescription = "Talk to Jarvis: stop speech and start listening."
      setOnClickListener { openAssistantListen() }
    }
    bubbleView.addView(micButton, LinearLayout.LayoutParams(micButtonWidthPx, rowHeightPx))

    val closeButton = TextView(this).apply {
      text = "×"
      textSize = 22f
      setTextColor(Color.rgb(190, 210, 230))
      gravity = Gravity.CENTER
      contentDescription = "Hide floating widget without stopping the voice session."
      setOnClickListener { hideAndPersistBubble() }
    }
    bubbleView.addView(closeButton, LinearLayout.LayoutParams(closeButtonWidthPx, rowHeightPx))

    val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    } else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_PHONE
    }

    val statusBarResource = resources.getIdentifier("status_bar_height", "dimen", "android")
    val navigationBarResource = resources.getIdentifier("navigation_bar_height", "dimen", "android")
    val statusBarInset = if (statusBarResource > 0) resources.getDimensionPixelSize(statusBarResource) else 0
    val navigationBarInset = if (navigationBarResource > 0) resources.getDimensionPixelSize(navigationBarResource) else 0
    val minY = statusBarInset.coerceAtLeast(0)
    val maxX = VoiceWidgetLayoutPolicy.maxOffset(resources.displayMetrics.widthPixels, widgetWidthPx)
    val maxY = VoiceWidgetLayoutPolicy.maxOffset(resources.displayMetrics.heightPixels, widgetHeightPx, navigationBarInset).coerceAtLeast(minY)
    val params = WindowManager.LayoutParams(
      widgetWidthPx,
      widgetHeightPx,
      overlayType,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.END or Gravity.TOP
      x = (restoreWidgetX ?: dp(16)).coerceIn(0, maxX)
      y = (restoreWidgetY ?: dp(180)).coerceIn(minY, maxY)
    }
    restoreWidgetX = null
    restoreWidgetY = null

    var downX = 0f
    var downY = 0f
    var startX = 0
    var startY = 0
    var downAt = 0L
    var moved = false

    mainContent.setOnTouchListener { view, event ->
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          downX = event.rawX
          downY = event.rawY
          startX = params.x
          startY = params.y
          downAt = System.currentTimeMillis()
          moved = false
          true
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = event.rawX - downX
          val dy = event.rawY - downY
          if (abs(dx) > dp(8) || abs(dy) > dp(8)) moved = true
          val maxX = VoiceWidgetLayoutPolicy.maxOffset(resources.displayMetrics.widthPixels, params.width)
          val currentStatusBarResource = resources.getIdentifier("status_bar_height", "dimen", "android")
          val currentNavigationBarResource = resources.getIdentifier("navigation_bar_height", "dimen", "android")
          val currentStatusBarInset = if (currentStatusBarResource > 0) resources.getDimensionPixelSize(currentStatusBarResource) else 0
          val currentNavigationBarInset = if (currentNavigationBarResource > 0) resources.getDimensionPixelSize(currentNavigationBarResource) else 0
          val minY = currentStatusBarInset.coerceAtLeast(0)
          val maxY = VoiceWidgetLayoutPolicy.maxOffset(resources.displayMetrics.heightPixels, params.height, currentNavigationBarInset).coerceAtLeast(minY)
          params.x = (startX - dx.toInt()).coerceIn(0, maxX)
          params.y = (startY + dy.toInt()).coerceIn(minY, maxY)
          try {
            manager.updateViewLayout(bubbleView, params)
          } catch (_: Exception) {
            moved = true
          }
          true
        }
        MotionEvent.ACTION_UP -> {
          val heldFor = System.currentTimeMillis() - downAt
          if (!moved) {
            if (heldFor >= LONG_PRESS_MS) {
              val screenContext = BadboyScreenReaderService.readOtherAppScreen(packageName)
              if (screenContext.isNullOrBlank()) {
                val hint = if (BadboyScreenReaderService.isServiceConnected()) {
                  "No readable text found on this screen."
                } else {
                  "No readable text. Enable Screen Awareness in Android Accessibility settings."
                }
                Toast.makeText(this, hint, Toast.LENGTH_LONG).show()
              }
              openAssistant(screenContext)
            } else {
              openAssistant(null)
            }
          }
          downAt = 0L
          moved = false
          true
        }
        MotionEvent.ACTION_CANCEL -> {
          downAt = 0L
          moved = false
          true
        }
        else -> false
      }
    }

    try {
      manager.addView(bubbleView, params)
      bubble = bubbleView
      updateStatus(currentStatus)
    } catch (_: Exception) {
      bubble = null
      statusLabel = null
      logoView = null
      stopSelf()
    }
  }

  private var currentStatus: String = DEFAULT_STATUS

  private fun updateStatus(status: String) {
    currentStatus = status.take(120).ifBlank { DEFAULT_STATUS }
    statusLabel?.text = currentStatus.take(48)
    val active = VoiceWidgetLayoutPolicy.isActiveVoiceStatus(currentStatus)
    val logo = logoView
    if (logo != null) {
      if (active && logoAnimator?.isRunning != true) {
        logoAnimator?.cancel()
        logoAnimator = ObjectAnimator.ofPropertyValuesHolder(
          logo,
          android.animation.PropertyValuesHolder.ofFloat(View.SCALE_X, 1f, 1.12f, 1f),
          android.animation.PropertyValuesHolder.ofFloat(View.SCALE_Y, 1f, 1.12f, 1f),
        ).apply {
          duration = 760
          repeatCount = ValueAnimator.INFINITE
          start()
        }
      } else if (!active) {
        logoAnimator?.cancel()
        logoAnimator = null
        logo.scaleX = 1f
        logo.scaleY = 1f
      }
    }
    runCatching {
      getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, buildNotification())
    }
  }

  private fun setWidgetHiddenPreference(hidden: Boolean) {
    getSharedPreferences(PREFERENCES, MODE_PRIVATE).edit().putBoolean(WIDGET_HIDDEN, hidden).apply()
  }

  private fun hideAndPersistBubble() {
    setWidgetHiddenPreference(true)
    hideBubble()
  }

  private fun createAssistantIntent(uri: Uri): Intent? {
    val viewIntent = Intent(Intent.ACTION_VIEW, uri).setPackage(packageName)
    val baseIntent = if (viewIntent.resolveActivity(packageManager) != null) {
      viewIntent
    } else {
      packageManager.getLaunchIntentForPackage(packageName)?.apply { data = uri }
    } ?: return null
    return baseIntent.addFlags(
      Intent.FLAG_ACTIVITY_NEW_TASK or
        Intent.FLAG_ACTIVITY_CLEAR_TOP or
        Intent.FLAG_ACTIVITY_SINGLE_TOP,
    )
  }

  private fun hideBubble() {
    logoAnimator?.cancel()
    logoAnimator = null
    try {
      bubble?.let { windowManager?.removeView(it) }
    } catch (_: Exception) {
      // The overlay may already have been detached by the system.
    } finally {
      bubble = null
      statusLabel = null
      logoView = null
    }
  }

  private fun openAssistant(screenContext: String?) {
    val uriBuilder = Uri.Builder()
      .scheme("badboyai")
      .authority("jarvis")
    if (!screenContext.isNullOrBlank()) {
      uriBuilder.appendQueryParameter("screen_context", screenContext.take(MAX_SCREEN_CONTEXT_CHARS))
      // Single live snapshot: Chat resolves provenance 'single' to head-keep.
      // Context without provenance is dropped loud by the Chat consumer.
      uriBuilder.appendQueryParameter("screen_context_type", "single")
    }
    val intent = createAssistantIntent(uriBuilder.build()) ?: return
    try {
      startActivity(intent)
    } catch (_: Exception) {
      Toast.makeText(this, "Could not open Badboy AI.", Toast.LENGTH_SHORT).show()
    }
  }

  /** Phase 3: bubble mic button — same intent path, with action=listen. */
  private fun openAssistantListen() {
    val uri = Uri.Builder()
      .scheme("badboyai")
      .authority("jarvis")
      .appendQueryParameter("action", "listen")
      .build()
    val intent = createAssistantIntent(uri) ?: return
    try {
      startActivity(intent)
    } catch (_: Exception) {
      Toast.makeText(this, "Could not open Badboy AI.", Toast.LENGTH_SHORT).show()
    }
  }

  private fun buildNotification(channelId: String = "badboy_jarvis_floating"): Notification {
    val launchIntent = createAssistantIntent(Uri.parse("badboyai://jarvis"))
    val contentIntent = launchIntent?.let {
      PendingIntent.getActivity(
        this,
        NOTIFICATION_REQUEST_CODE,
        it,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, channelId)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    return builder.setContentTitle("Badboy AI")
      .setContentText(currentStatus)
      .setSmallIcon(android.R.drawable.ic_dialog_info)
      .setContentIntent(contentIntent)
      .setOngoing(true)
      .build()
  }

  private fun startForegroundCompat() {
    val channelId = "badboy_jarvis_floating"
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        channelId,
        "Badboy AI floating assistant",
        NotificationManager.IMPORTANCE_LOW,
      )
      getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    val notification = buildNotification(channelId)

    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(
        NOTIFICATION_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
      )
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  override fun onDestroy() {
    hideBubble()
    if (activeInstance === this) {
      activeInstance = null
      pendingStatus = null
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    super.onDestroy()
  }

  private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

  companion object {
    @Volatile private var activeInstance: FloatingAssistantService? = null
    @Volatile private var pendingStatus: String? = null

    fun hideActiveWidget() {
      val service = activeInstance ?: return
      service.mainHandler.post { service.hideAndPersistBubble() }
    }

    fun updateActiveStatus(status: String) {
      val safeStatus = status.take(120).ifBlank { DEFAULT_STATUS }
      pendingStatus = safeStatus
      val service = activeInstance ?: return
      service.mainHandler.post { service.updateStatus(safeStatus) }
    }

    fun clearPendingStatus() {
      pendingStatus = null
    }

    fun showActiveWidget(): Boolean {
      val service = activeInstance ?: return false
      service.mainHandler.post {
        service.setWidgetHiddenPreference(false)
        if (service.bubble == null) service.showBubble()
      }
      return true
    }

    const val ACTION_HIDE_WIDGET = "com.badboyai.action.HIDE_FLOATING_WIDGET"
    const val ACTION_SHOW_WIDGET = "com.badboyai.action.SHOW_FLOATING_WIDGET"
    const val ACTION_UPDATE_STATUS = "com.badboyai.action.UPDATE_FLOATING_STATUS"
    const val EXTRA_STATUS = "com.badboyai.extra.FLOATING_STATUS"
    private const val DEFAULT_STATUS = "Badboy প্রস্তুত"
    private const val PREFERENCES = "badboy_jarvis_widget"
    private const val WIDGET_HIDDEN = "floating_widget_hidden"
    private const val NOTIFICATION_ID = 7101
    private const val NOTIFICATION_REQUEST_CODE = 7102
    private const val LONG_PRESS_MS = 650L
    private const val MAX_SCREEN_CONTEXT_CHARS = 4_500
  }
}
