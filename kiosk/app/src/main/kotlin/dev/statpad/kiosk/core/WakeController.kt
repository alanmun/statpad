package dev.statpad.kiosk.core

/**
 * Decides when the screen should be on.
 *
 * The screen is off by default. Any sign of presence turns it on and keeps it
 * on for the hold time. Each further sign restarts the hold. Nothing here
 * touches Android, so the rules can be tested on their own.
 */
class WakeController(
    private var holdMs: Long,
    /** Optional quiet hours, in minutes after midnight. Off unless both are set. */
    private var quietStartMin: Int = OFF,
    private var quietEndMin: Int = OFF,
) {
    enum class Source { MOTION, BUMP, TOUCH, ALERT, BUTTON }
    enum class Action { NONE, WAKE, SLEEP }

    var screenWanted = false
        private set
    var holdUntil = 0L
        private set

    fun setHold(ms: Long) {
        holdMs = ms
    }

    fun setQuietHours(startMin: Int, endMin: Int) {
        quietStartMin = startMin
        quietEndMin = endMin
    }

    /**
     * Someone is here. Returns WAKE when the screen has to be turned on, NONE
     * when it is already on (the hold is still restarted).
     *
     * [minuteOfDay] is only used for the optional quiet hours.
     */
    fun onPresence(now: Long, source: Source, minuteOfDay: Int = 0): Action {
        // A severe weather alert, a touch and the power button always count.
        val gated = source == Source.MOTION || source == Source.BUMP
        if (gated && !screenWanted && inQuietHours(minuteOfDay)) return Action.NONE
        holdUntil = now + holdMs
        if (screenWanted) return Action.NONE
        screenWanted = true
        return Action.WAKE
    }

    /** Call regularly. Returns SLEEP once the hold has run out. */
    fun tick(now: Long): Action {
        if (screenWanted && now >= holdUntil) {
            screenWanted = false
            return Action.SLEEP
        }
        return Action.NONE
    }

    /** The screen went off by some other route, such as the power button. */
    fun onScreenOffExternally() {
        screenWanted = false
    }

    fun inQuietHours(minuteOfDay: Int): Boolean {
        if (quietStartMin == OFF || quietEndMin == OFF || quietStartMin == quietEndMin) return false
        return if (quietStartMin < quietEndMin) {
            minuteOfDay in quietStartMin until quietEndMin
        } else {
            // The window crosses midnight.
            minuteOfDay >= quietStartMin || minuteOfDay < quietEndMin
        }
    }

    companion object {
        const val OFF = -1
    }
}
