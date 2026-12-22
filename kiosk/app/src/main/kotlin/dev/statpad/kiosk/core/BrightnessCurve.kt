package dev.statpad.kiosk.core

/**
 * Which backlight level goes with which room light, after Alan has corrected
 * it with the slider.
 *
 * It starts from the tablet's built-in curve. Each correction pins one spot:
 * "in this light, this bright". The curve around a pinned spot is bent to
 * meet it, the same way Android does it, so there is no sudden step when the
 * room gets a little darker or brighter.
 *
 * Light is in lux as the tablet's sensor reports it. Levels are Android's 0 to 255.
 */
class BrightnessCurve(baseLux: FloatArray, baseLevel: FloatArray) {
    data class Point(val lux: Float, val level: Int)

    private val base: List<Pair<Float, Float>> =
        baseLux.zip(baseLevel).sortedBy { it.first }.distinctBy { it.first }
            .ifEmpty { FALLBACK }

    /** The level for this light, or null while nothing has been corrected yet. */
    fun levelAt(lux: Float, taught: List<Point>): Int? {
        if (taught.isEmpty() || lux < 0f) return null
        val xs = base.map { it.first }.toMutableList()
        val ys = base.map { it.second }.toMutableList()
        // Oldest first, so a newer correction has the last word.
        for (point in taught) pin(xs, ys, point)
        return Math.round(interpolate(xs, ys, lux)).coerceIn(LOWEST, HIGHEST)
    }

    private fun pin(xs: MutableList<Float>, ys: MutableList<Float>, point: Point) {
        var at = xs.indexOfFirst { it >= point.lux }
        if (at < 0) at = xs.size
        if (at < xs.size && xs[at] == point.lux) {
            ys[at] = point.level.toFloat()
        } else {
            xs.add(at, point.lux)
            ys.add(at, point.level.toFloat())
        }
        // Brighter light never gets a dimmer screen, and the screen never
        // changes faster than the light does.
        for (i in at + 1 until xs.size) {
            val most = ys[i - 1] * ratio(xs[i], xs[i - 1])
            ys[i] = ys[i].coerceIn(ys[i - 1], maxOf(ys[i - 1], most))
        }
        for (i in at - 1 downTo 0) {
            val least = ys[i + 1] * ratio(xs[i], xs[i + 1])
            ys[i] = ys[i].coerceIn(minOf(least, ys[i + 1]), ys[i + 1])
        }
    }

    private fun ratio(lux: Float, otherLux: Float) = (lux + LUX_GRAD_SMOOTHING) / (otherLux + LUX_GRAD_SMOOTHING)

    private fun interpolate(xs: List<Float>, ys: List<Float>, x: Float): Float {
        if (x <= xs.first()) return ys.first()
        if (x >= xs.last()) return ys.last()
        val i = xs.indexOfFirst { it >= x }
        val span = xs[i] - xs[i - 1]
        return ys[i - 1] + (ys[i] - ys[i - 1]) * ((x - xs[i - 1]) / span)
    }

    companion object {
        const val LOWEST = 4
        const val HIGHEST = 255
        private const val LUX_GRAD_SMOOTHING = 0.25f
        private const val KEEP = 8

        /** Used only if the tablet does not say what its own curve is. */
        private val FALLBACK = listOf(0f to 10f, 100f to 60f, 1000f to 150f, 10000f to 255f)

        /**
         * Adds a correction to the remembered ones. Older corrections made in
         * about the same light are replaced, and so are any that the new one
         * contradicts, such as a brighter screen saved for a darker room.
         */
        fun remember(taught: List<Point>, added: Point): List<Point> {
            val kept = taught.filter { old ->
                val near = (old.lux + 1f) / (added.lux + 1f)
                val sameLight = near > 1 / 1.5f && near < 1.5f
                val contradicts = (old.lux < added.lux && old.level > added.level) ||
                    (old.lux > added.lux && old.level < added.level)
                !sameLight && !contradicts
            }
            return (kept + added).takeLast(KEEP)
        }
    }
}
