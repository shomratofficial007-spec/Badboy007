package expo.modules.badboywakeword

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.sin

class WakeWordFiltersTest {
  private val sampleRate = 16000.0

  private fun testTone(samples: Int = 1600): FloatArray =
    FloatArray(samples) { i -> (0.6 * sin(2 * PI * 100.0 * i / sampleRate)).toFloat() }

  private fun runChain(chain: List<Biquad>, input: FloatArray): FloatArray =
    chain.fold(input.copyOf()) { frame, filter ->
      FloatArray(frame.size) { i -> filter.run(frame[i]) }
    }

  @Test
  fun everyDetectionRunBuildsItsOwnSevenStageChain() {
    val first = WakeWordFilters.create(sampleRate)
    val second = WakeWordFilters.create(sampleRate)
    val third = WakeWordFilters.create(sampleRate)
    assertEquals(7, first.size)
    assertEquals(7, second.size)
    assertEquals(7, third.size)
    assertNotSame(first[0], second[0])
    assertNotSame(second[0], third[0])
  }

  @Test
  fun repeatedStartsDoNotStackFiltersOrChangeTheOutput() {
    val input = testTone()
    val first = runChain(WakeWordFilters.create(sampleRate), input)
    val second = runChain(WakeWordFilters.create(sampleRate), input)
    val third = runChain(WakeWordFilters.create(sampleRate), input)
    for (i in input.indices) {
      assertEquals(first[i], second[i], 0.0f)
      assertEquals(second[i], third[i], 0.0f)
    }
  }

  @Test
  fun resetClearsFilterHistoryBeforeWakeDetectionResumes() {
    val input = testTone(64)
    val chain = WakeWordFilters.create(sampleRate)
    runChain(chain, input)
    chain.forEach(Biquad::reset)

    val resetOutput = runChain(chain, input)
    val freshOutput = runChain(WakeWordFilters.create(sampleRate), input)
    for (i in input.indices) {
      assertEquals(freshOutput[i], resetOutput[i], 0.0f)
    }
  }

  @Test
  fun voiceBandGateKeepsTheTestToneAboveTheGateAfterRestarts() {
    // A single chain leaves the 100 Hz tone near 0.42 of its input energy.
    // Before the fix the service's shared list accumulated 7 filters per
    // start, so the third start dropped the same tone to ~0.086 and the
    // voice-band gate (0.15) discarded every frame before the model.
    val input = testTone()
    repeat(3) {
      val filtered = runChain(WakeWordFilters.create(sampleRate), input)
      var inputEnergy = 0.0
      var filteredEnergy = 0.0
      for (i in input.indices) {
        inputEnergy += input[i].toDouble() * input[i]
        filteredEnergy += filtered[i].toDouble() * filtered[i]
      }
      assertTrue(filteredEnergy / inputEnergy > 0.3)
    }
  }
}
