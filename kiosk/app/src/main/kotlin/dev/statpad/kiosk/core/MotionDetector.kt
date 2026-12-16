package dev.statpad.kiosk.core

import kotlin.math.abs

/**
 * Spots motion by comparing each camera frame with the one before it.
 *
 * A frame is reduced to a coarse grid of brightness averages. A cell counts as
 * changed when its brightness moved by more than the whole picture did, which
 * ignores the camera slowly adjusting its exposure. Enough changed cells is
 * motion. A dark picture is only sensor noise, so it never counts.
 */
class MotionDetector(
    private val cols: Int = 16,
    private val rows: Int = 10,
    private val cellThreshold: Int = 14,
    private val minChangedCells: Int = 3,
    private val darkLevel: Int = 14,
) {
    data class Result(val motion: Boolean, val changedCells: Int, val brightness: Int, val dark: Boolean)

    private var previous: IntArray? = null

    fun reset() {
        previous = null
    }

    /**
     * [luma] holds one brightness byte per pixel, row by row. Camera frames in
     * the NV21 format start with exactly that, so they can be passed directly.
     */
    fun feed(luma: ByteArray, width: Int, height: Int): Result {
        val grid = IntArray(cols * rows)
        val cellW = width / cols
        val cellH = height / rows
        if (cellW == 0 || cellH == 0 || luma.size < width * height) {
            return Result(false, 0, 0, true)
        }
        // Sampling every other pixel is plenty for an average and halves the work.
        var total = 0L
        for (r in 0 until rows) {
            for (c in 0 until cols) {
                var sum = 0
                var n = 0
                var y = r * cellH
                while (y < (r + 1) * cellH) {
                    var x = c * cellW
                    val row = y * width
                    while (x < (c + 1) * cellW) {
                        sum += luma[row + x].toInt() and 0xFF
                        n += 1
                        x += 2
                    }
                    y += 2
                }
                val mean = sum / n
                grid[r * cols + c] = mean
                total += mean
            }
        }
        val brightness = (total / grid.size).toInt()
        val before = previous
        previous = grid
        val dark = brightness < darkLevel
        if (before == null || dark) return Result(false, 0, brightness, dark)

        var shift = 0
        for (i in grid.indices) shift += grid[i] - before[i]
        shift /= grid.size

        var changed = 0
        for (i in grid.indices) {
            if (abs(grid[i] - before[i] - shift) > cellThreshold) changed += 1
        }
        return Result(changed >= minChangedCells, changed, brightness, false)
    }
}
