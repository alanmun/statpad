package dev.statpad.kiosk.core

/**
 * Stops the tap that woke the tablet from also pressing a button.
 *
 * For a short time after the screen is actually lit, the first touch is
 * swallowed. That touch ends the guard, and the whole gesture stays swallowed
 * until the finger lifts, so a swallowed tap can never turn into a scroll.
 */
class TapGuard(private var guardMs: Long) {
    private var litAt = NEVER
    private var armed = false
    private var swallowing = false

    var swallowedCount = 0
        private set

    fun setGuard(ms: Long) {
        guardMs = ms
    }

    /** The display has just become lit. */
    fun onScreenLit(now: Long) {
        litAt = now
        armed = true
        swallowing = false
    }

    fun onScreenOff() {
        armed = false
        swallowing = false
    }

    /**
     * Feed every touch event. Returns true when the event must be swallowed.
     * [isDown] marks the first finger landing, [isEnd] the last finger lifting
     * or the gesture being cancelled.
     */
    fun onTouch(now: Long, isDown: Boolean, isEnd: Boolean): Boolean {
        if (isDown) {
            swallowing = armed && now - litAt < guardMs
            // Any first touch ends the guard, swallowed or not.
            armed = false
            if (swallowing) swallowedCount += 1
        }
        val swallow = swallowing
        if (isEnd) swallowing = false
        return swallow
    }

    private companion object {
        const val NEVER = Long.MIN_VALUE / 2
    }
}
