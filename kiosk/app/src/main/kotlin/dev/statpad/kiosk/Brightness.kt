package dev.statpad.kiosk

import android.content.Context
import android.provider.Settings.System as Sys
import kotlin.math.pow
import kotlin.math.roundToInt

/**
 * Screen brightness, changed from the dashboard's settings drawer.
 *
 * Android's adaptive brightness stays in charge while "auto" is on. Moving the
 * slider then works the way it does on a phone: Android takes the new level as
 * a correction, and keeps following the room from there.
 *
 * Needs the "modify system settings" permission, which tablet/provision.sh grants.
 */
object Brightness {
    /** Lowest level the slider can reach. Below this the screen is hard to find again. */
    private const val MIN = 4
    private const val MAX = 255

    fun allowed(context: Context): Boolean = Sys.canWrite(context)

    fun auto(context: Context): Boolean =
        Sys.getInt(context.contentResolver, Sys.SCREEN_BRIGHTNESS_MODE, Sys.SCREEN_BRIGHTNESS_MODE_MANUAL) ==
            Sys.SCREEN_BRIGHTNESS_MODE_AUTOMATIC

    fun setAuto(context: Context, on: Boolean): Boolean {
        if (!allowed(context)) return false
        return Sys.putInt(
            context.contentResolver, Sys.SCREEN_BRIGHTNESS_MODE,
            if (on) Sys.SCREEN_BRIGHTNESS_MODE_AUTOMATIC else Sys.SCREEN_BRIGHTNESS_MODE_MANUAL,
        )
    }

    /** The current level as the slider shows it, 0 to 100. */
    fun percent(context: Context): Int = toPercent(Sys.getInt(context.contentResolver, Sys.SCREEN_BRIGHTNESS, 128))

    fun setPercent(context: Context, percent: Int): Boolean {
        if (!allowed(context)) return false
        return Sys.putInt(context.contentResolver, Sys.SCREEN_BRIGHTNESS, toLevel(percent))
    }

    /** The same level as a fraction for a window, used to preview while the slider moves. */
    fun windowFraction(percent: Int): Float = toLevel(percent) / MAX.toFloat()

    // Eyes judge brightness by ratio, so the slider is curved: the lower half
    // of its travel covers the dim levels, where small steps are visible.
    fun toLevel(percent: Int): Int {
        val p = percent.coerceIn(0, 100) / 100.0
        return (MIN + (MAX - MIN) * p.pow(2.0)).roundToInt().coerceIn(MIN, MAX)
    }

    fun toPercent(level: Int): Int {
        val l = level.coerceIn(MIN, MAX)
        return (100 * ((l - MIN).toDouble() / (MAX - MIN)).pow(0.5)).roundToInt().coerceIn(0, 100)
    }
}
