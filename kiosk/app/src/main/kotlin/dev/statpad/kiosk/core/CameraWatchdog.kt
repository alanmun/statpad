package dev.statpad.kiosk.core

/**
 * Recovers a stalled camera in three steps of rising force.
 *
 * 1. Frames stop arriving: restart the camera.
 * 2. Still nothing: restart the app.
 * 3. Still nothing: ask the root script to restart Android's camera service.
 *
 * The step reached is handed in and out as a plain number so the caller can
 * save it, because step 2 kills the app and the count has to survive that.
 * After step 3 the watchdog waits a long while before starting over, so a dead
 * camera cannot cause an endless restart loop.
 */
class CameraWatchdog(
    private val stallMs: Long = 20_000,
    private val retryMs: Long = 30_000,
    private val giveUpMs: Long = 15 * 60_000,
    startStage: Int = 0,
    now: Long,
) {
    enum class Action { NONE, RESTART_CAMERA, RESTART_APP, ASK_ROOT }

    var stage = startStage
        private set
    private var lastFrameAt = now
    private var lastActionAt = now

    /** A frame arrived: the camera is healthy again. Returns true if it had been failing. */
    fun onFrame(now: Long): Boolean {
        lastFrameAt = now
        val recovered = stage != 0
        stage = 0
        return recovered
    }

    /** The camera was deliberately closed or reopened. Restart the clock. */
    fun onCameraRestarted(now: Long) {
        lastFrameAt = now
        lastActionAt = now
    }

    fun tick(now: Long): Action {
        if (now - lastFrameAt < stallMs) return Action.NONE
        val wait = when (stage) {
            0 -> 0L
            3 -> giveUpMs
            else -> retryMs
        }
        if (now - lastActionAt < wait) return Action.NONE
        lastActionAt = now
        return when (stage) {
            0 -> { stage = 1; Action.RESTART_CAMERA }
            1 -> { stage = 2; Action.RESTART_APP }
            2 -> { stage = 3; Action.ASK_ROOT }
            else -> { stage = 1; Action.RESTART_CAMERA }
        }
    }
}
