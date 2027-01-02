package expo.modules.badboydevice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VoiceWidgetLayoutPolicyTest {
  @Test
  fun widgetWidthLeavesSafeMarginOnCompactAndLargeScreens() {
    assertEquals(216, VoiceWidgetLayoutPolicy.widthDp(240))
    assertEquals(296, VoiceWidgetLayoutPolicy.widthDp(320))
    assertEquals(300, VoiceWidgetLayoutPolicy.widthDp(900))
  }

  @Test
  fun widgetHeightGrowsForAccessibilityTextWithinABound() {
    assertEquals(62, VoiceWidgetLayoutPolicy.heightDp(1f))
    assertEquals(93, VoiceWidgetLayoutPolicy.heightDp(1.5f))
    assertEquals(124, VoiceWidgetLayoutPolicy.heightDp(3f))
  }

  @Test
  fun actionButtonWidthsScaleForTouchTargetsWithoutCrowdingCompactWidgets() {
    assertEquals(30, VoiceWidgetLayoutPolicy.stopButtonWidthDp(216))
    assertEquals(32, VoiceWidgetLayoutPolicy.closeButtonWidthDp(216))
    assertEquals(36, VoiceWidgetLayoutPolicy.stopButtonWidthDp(300))
    assertEquals(36, VoiceWidgetLayoutPolicy.closeButtonWidthDp(300))
  }

  @Test
  fun micButtonUsesSameTouchTargetFamilyAsStopAndClose() {
    // Phase 3 additive "Talk to Jarvis" mic button (FloatingAssistantService).
    assertEquals(30, VoiceWidgetLayoutPolicy.micButtonWidthDp(216))
    assertEquals(36, VoiceWidgetLayoutPolicy.micButtonWidthDp(240))
    assertEquals(36, VoiceWidgetLayoutPolicy.micButtonWidthDp(300))
    // Compact widgets stay usable: all three action buttons fit within 98dp.
    val compactTotal = VoiceWidgetLayoutPolicy.stopButtonWidthDp(216) +
      VoiceWidgetLayoutPolicy.micButtonWidthDp(216) +
      VoiceWidgetLayoutPolicy.closeButtonWidthDp(216)
    assertEquals(92, compactTotal)
  }

  @Test
  fun activeVoiceStatusMatchesListeningSpeakingThinkingAndTranscribing() {
    assertTrue(VoiceWidgetLayoutPolicy.isActiveVoiceStatus("শুনছি…"))
    assertTrue(VoiceWidgetLayoutPolicy.isActiveVoiceStatus("বলছি…"))
    assertTrue(VoiceWidgetLayoutPolicy.isActiveVoiceStatus("বলছে…"))
    assertTrue(VoiceWidgetLayoutPolicy.isActiveVoiceStatus("ভাবছি…"))
    assertTrue(VoiceWidgetLayoutPolicy.isActiveVoiceStatus("কথা লেখা হচ্ছে…"))
    assertTrue(VoiceWidgetLayoutPolicy.isActiveVoiceStatus("লাইভ ভয়েস চালু · কথা বলুন"))
    assertFalse(VoiceWidgetLayoutPolicy.isActiveVoiceStatus("Badboy প্রস্তুত"))
    assertFalse(VoiceWidgetLayoutPolicy.isActiveVoiceStatus("Badboy AI Offline — আবার সক্রিয় করতে বলুন, ‘Hey Badboy’।"))
  }

  @Test
  fun dragOffsetsNeverMoveWidgetOutsideScreenBounds() {
    assertEquals(104, VoiceWidgetLayoutPolicy.maxOffset(400, 280, 16))
    assertEquals(0, VoiceWidgetLayoutPolicy.maxOffset(200, 240))
  }
}
