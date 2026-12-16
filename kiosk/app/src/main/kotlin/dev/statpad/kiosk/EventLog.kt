package dev.statpad.kiosk

import android.content.Context
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * The plain-text log read after a week of running: every wake, every watchdog
 * restart, the battery temperature and every swallowed tap.
 *
 * It lives where a PC can pull it without root:
 *   adb pull /sdcard/Android/data/dev.statpad.kiosk/files/statpad.log
 * At 1 MB the file is moved aside to statpad.log.1 and a new one starts, so it
 * can never fill the tablet.
 */
object EventLog {
    private const val TAG = "statpad"
    private const val MAX_BYTES = 1_000_000L
    private val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)
    private var dir: File? = null

    fun init(context: Context) {
        if (dir == null) dir = context.applicationContext.getExternalFilesDir(null)
    }

    fun dir(): File? = dir

    /** [kind] is one short word such as wake, sleep, watchdog, temp or tap. */
    @Synchronized
    fun write(kind: String, detail: String = "") {
        val line = "${stamp.format(Date())} $kind $detail".trimEnd()
        Log.i(TAG, line)
        val folder = dir ?: return
        try {
            val file = File(folder, "statpad.log")
            if (file.length() > MAX_BYTES) {
                val old = File(folder, "statpad.log.1")
                old.delete()
                file.renameTo(old)
            }
            file.appendText(line + "\n")
        } catch (e: Exception) {
            Log.w(TAG, "could not write log: ${e.message}")
        }
    }
}
