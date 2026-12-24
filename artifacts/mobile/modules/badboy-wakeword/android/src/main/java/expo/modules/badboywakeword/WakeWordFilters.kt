package expo.modules.badboywakeword

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * Biquad filter used by the offline wake-word front-end. Instances are
 * stateful, so every detection run must get a fresh chain.
 */
class Biquad(val b0: Double, val b1: Double, val b2: Double, val a1: Double, val a2: Double) {
  private var x1 = 0.0
  private var x2 = 0.0
  private var y1 = 0.0
  private var y2 = 0.0
  fun reset() {
    x1 = 0.0
    x2 = 0.0
    y1 = 0.0
    y2 = 0.0
  }

  fun run(f: Float): Float {
    val x = f.toDouble()
    val y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    return y.toFloat()
  }

  companion object {
    fun hp(fc: Double, q: Double, fs: Double): Biquad {
      val w = 2 * PI * fc / fs
      val c = cos(w)
      val a = sin(w) / (2 * q)
      val d = 1 + a
      return Biquad((1 + c) / 2 / d, -(1 + c) / d, (1 + c) / 2 / d, -2 * c / d, (1 - a) / d)
    }

    fun notch(fc: Double, q: Double, fs: Double): Biquad {
      val w = 2 * PI * fc / fs
      val c = cos(w)
      val a = sin(w) / (2 * q)
      val d = 1 + a
      return Biquad(1 / d, -2 * c / d, 1 / d, -2 * c / d, (1 - a) / d)
    }

    fun lp(fc: Double, q: Double, fs: Double): Biquad {
      val w = 2 * PI * fc / fs
      val c = cos(w)
      val a = sin(w) / (2 * q)
      val d = 1 + a
      return Biquad((1 - c) / 2 / d, (1 - c) / d, (1 - c) / 2 / d, -2 * c / d, (1 - a) / d)
    }
  }
}

/**
 * Builds the wake-word audio filter chain for one detection run. A new chain
 * is returned on every call: reusing the service's shared list appended the
 * seven filters again after each wake stop/start cycle and attenuated the
 * voice band until frames were dropped before reaching the model.
 */
object WakeWordFilters {
  private val HIGH_PASS_CUTOFFS = listOf(0.5098, 0.6013, 0.8999, 2.5629)

  fun create(sampleRate: Double): List<Biquad> {
    val chain = mutableListOf<Biquad>()
    HIGH_PASS_CUTOFFS.forEach { chain.add(Biquad.hp(100.0, it, sampleRate)) }
    chain.add(Biquad.notch(50.0, 30.0, sampleRate))
    chain.add(Biquad.notch(60.0, 30.0, sampleRate))
    // Match wake.json's 100–7000 Hz voice-band gate before log-mel extraction.
    chain.add(Biquad.lp(7000.0, 0.707, sampleRate))
    return chain
  }
}
