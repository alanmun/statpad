package dev.statpad.kiosk.core

import kotlin.math.abs
import kotlin.math.sqrt

/**
 * Spots a tap or knock on the tablet from the accelerometer.
 *
 * A resting tablet reads steady gravity. A bump shows up as a sudden jump away
 * from the recent average. After a bump, further jumps are ignored briefly so
 * one knock counts once.
 */
class BumpDetector(
    private val threshold: Float = 1.2f,
    private val quietMs: Long = 1500,
    private val settleSamples: Int = 20,
) {
    private var average = 0f
    private var seen = 0
    private var lastBumpAt = Long.MIN_VALUE / 2

    fun reset() {
        seen = 0
    }

    /** Feed one reading in m/s². Returns true on a bump. */
    fun feed(x: Float, y: Float, z: Float, now: Long): Boolean {
        val magnitude = sqrt(x * x + y * y + z * z)
        if (seen == 0) average = magnitude
        seen += 1
        val jump = abs(magnitude - average)
        // Slow average, so it follows gravity and drift but not a knock.
        average += (magnitude - average) * 0.1f
        if (seen <= settleSamples) return false
        if (jump < threshold) return false
        if (now - lastBumpAt < quietMs) return false
        lastBumpAt = now
        return true
    }
}
