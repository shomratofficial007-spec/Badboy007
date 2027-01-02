package expo.modules.badboydevice

internal object VoiceWidgetLayoutPolicy {
  fun widthDp(screenWidthDp: Int): Int = (screenWidthDp.coerceAtLeast(1) - 24).coerceIn(160, 300)

  fun heightDp(fontScale: Float): Int {
    val safeScale = if (fontScale.isFinite()) fontScale.coerceIn(1f, 2f) else 1f
    return (62 * safeScale).toInt().coerceAtLeast(62)
  }

  fun stopButtonWidthDp(widgetWidthDp: Int): Int = if (widgetWidthDp >= 240) 36 else 30

  fun closeButtonWidthDp(widgetWidthDp: Int): Int = if (widgetWidthDp >= 240) 36 else 32

  /** Phase 3 additive bubble mic button ("Talk to Jarvis"); same footprint family as stop/close. */
  fun micButtonWidthDp(widgetWidthDp: Int): Int = if (widgetWidthDp >= 240) 36 else 30

  fun isActiveVoiceStatus(status: String): Boolean {
    if (status.contains("Offline", ignoreCase = true)) return false
    return status.contains("শুনছি") ||
      status.contains("বলছি") ||
      status.contains("বলছে") ||
      status.contains("ভাবছে") ||
      status.contains("ভাবছি") ||
      status.contains("কথা লেখা হচ্ছে") ||
      status.contains("লাইভ")
  }

  fun maxOffset(screenSizePx: Int, widgetSizePx: Int, trailingInsetPx: Int = 0): Int =
    (screenSizePx - widgetSizePx - trailingInsetPx).coerceAtLeast(0)
}
