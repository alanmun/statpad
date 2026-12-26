package dev.statpad.kiosk

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import kotlin.concurrent.thread

/**
 * Writes to the log when the app's main thread stops answering, and what it
 * was doing at that moment.
 *
 * On 25 December 2026 the dashboard froze for a few seconds as the settings
 * drawer opened. By the time it was looked at, Android's own logs had rolled
 * over and nothing said why. This is here so the next freeze names its cause.
 *
 * Time is counted with the clock that stops while the tablet sleeps, so a
 * sleeping tablet is not mistaken for a stuck one.
 */
object StallWatch {
    private const val LOOK_EVERY_MS = 500L
    private const val STUCK_AFTER_MS = 1_500L

    @Volatile private var lastAnswer = 0L
    @Volatile private var asked = false
    private var started = false

    @Synchronized
    fun start() {
        if (started) return
        started = true
        val main = Handler(Looper.getMainLooper())
        lastAnswer = SystemClock.uptimeMillis()
        thread(isDaemon = true, name = "stall-watch") {
            var reported = false
            while (true) {
                try { Thread.sleep(LOOK_EVERY_MS) } catch (_: InterruptedException) {}
                if (!asked) {
                    asked = true
                    main.post {
                        lastAnswer = SystemClock.uptimeMillis()
                        asked = false
                    }
                }
                val quiet = SystemClock.uptimeMillis() - lastAnswer
                if (quiet > STUCK_AFTER_MS && !reported) {
                    reported = true
                    val doing = Looper.getMainLooper().thread.stackTrace.take(8)
                        .joinToString(" < ") { "${it.className.substringAfterLast('.')}.${it.methodName}:${it.lineNumber}" }
                    EventLog.write("stall", "app stuck ms=$quiet doing=$doing")
                } else if (reported && quiet < LOOK_EVERY_MS * 2) {
                    reported = false
                    EventLog.write("stall", "app answering again")
                }
            }
        }
    }

    /** Runs [work] and writes a line if it took long. For calls the page waits on. */
    fun <T> timed(what: String, work: () -> T): T {
        val began = SystemClock.uptimeMillis()
        try {
            return work()
        } finally {
            val took = SystemClock.uptimeMillis() - began
            if (took > 300) EventLog.write("stall", "page waited ms=$took for=$what")
        }
    }
}
