package dev.statpad.kiosk

import android.content.Context
import android.content.res.Resources
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.SystemClock
import android.provider.Settings.System as Sys
import dev.statpad.kiosk.core.BrightnessCurve
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.math.abs

/**
 * Remembers how bright Alan wants the screen in which light, for good.
 *
 * Android's adaptive brightness takes a slider move as a correction, but
 * forgets it again after a while. So every slider move made with "auto" on is
 * saved here together with the room light at that moment, and whenever
 * Android's level drifts away from what was saved, it is given the correction
 * again. Android still does the following of the room in between.
 */
object BrightnessMemory : SensorEventListener {
    private const val FILE = "brightness-points.json"
    private const val CHECK_EVERY_MS = 5_000L
    private const val HURRY_MS = 5_000L

    private lateinit var app: Context
    private lateinit var curve: BrightnessCurve
    private var points: List<BrightnessCurve.Point> = emptyList()
    private var listening = false
    @Volatile private var lux = -1f
    private var lastCheck = 0L
    @Volatile private var handler: Handler? = null
    @Volatile private var hurryUntil = 0L
    private var lastLogged = 0L

    fun init(context: Context) {
        app = context.applicationContext
        curve = builtInCurve()
        points = load()
        EventLog.write("brightness", "remembered=${points.joinToString(",") { "${it.lux.toInt()}lux:${it.level}" }.ifEmpty { "none" }}")
    }

    /** The slider was let go. With auto on, that is a correction worth keeping. */
    fun sliderSet(percent: Int) {
        val now = lux
        if (!Brightness.auto(app) || now < 0f) return
        val point = BrightnessCurve.Point(now, Brightness.toLevel(percent))
        synchronized(this) {
            points = BrightnessCurve.remember(points, point)
            save()
        }
        EventLog.write("brightness", "saved lux=${now.toInt()} level=${point.level} kept=${points.size}")
    }

    /**
     * Android has just started its adaptive brightness afresh, from its own
     * dim curve: auto was switched on, or the screen lit up. For the next few
     * seconds the level is checked five times a second, so the dim moment is
     * over before it can be seen.
     */
    fun hurry() {
        val handler = handler ?: return
        hurryUntil = SystemClock.elapsedRealtime() + HURRY_MS
        handler.removeCallbacks(hurryTask)
        handler.post(hurryTask)
    }

    private val hurryTask = object : Runnable {
        override fun run() {
            check()
            if (SystemClock.elapsedRealtime() < hurryUntil) handler?.postDelayed(this, 200)
        }
    }

    /** Called about once a second by the service. The light is only watched while the screen is on. */
    fun tick(screenOn: Boolean, handler: Handler) {
        this.handler = handler
        if (screenOn != listening) {
            listen(screenOn, handler)
            if (screenOn) hurry()
        }
        val now = SystemClock.elapsedRealtime()
        if (!screenOn || now - lastCheck < CHECK_EVERY_MS) return
        lastCheck = now
        check()
    }

    private fun check() {
        if (!listening || !Brightness.allowed(app) || !Brightness.auto(app)) return
        val want = synchronized(this) { curve.levelAt(lux, points) } ?: return
        val have = Sys.getInt(app.contentResolver, Sys.SCREEN_BRIGHTNESS, -1)
        // Small differences are Android following the room. Leave those alone.
        if (have < 0 || abs(want - have) <= maxOf(6, want / 8)) return
        Sys.putInt(app.contentResolver, Sys.SCREEN_BRIGHTNESS, want)
        // Said once per hurry, not five times a second.
        val now = SystemClock.elapsedRealtime()
        if (now - lastLogged > 2_000) EventLog.write("brightness", "corrected lux=${lux.toInt()} from=$have to=$want")
        lastLogged = now
    }

    private fun listen(on: Boolean, handler: Handler) {
        val sensors = app.getSystemService(SensorManager::class.java)
        if (on) {
            val light = sensors.getDefaultSensor(Sensor.TYPE_LIGHT) ?: return
            // A fresh start each time the screen lights, so the first reading
            // is of the room now, not of the room when the screen went dark.
            lux = -1f
            sensors.registerListener(this, light, SensorManager.SENSOR_DELAY_NORMAL, handler)
        } else {
            sensors.unregisterListener(this)
        }
        listening = on
    }

    override fun onSensorChanged(event: SensorEvent) {
        val reading = event.values[0]
        // Evened out a little, so one flicker of the sensor changes nothing.
        lux = if (lux < 0f) reading else lux * 0.7f + reading * 0.3f
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    /** The curve this tablet's Android uses before any correction. */
    private fun builtInCurve(): BrightnessCurve {
        return try {
            val res = Resources.getSystem()
            val steps = res.getIntArray(res.getIdentifier("config_autoBrightnessLevels", "array", "android"))
            val levels = res.getIntArray(res.getIdentifier("config_autoBrightnessLcdBacklightValues", "array", "android"))
            // One more level than steps: the first level is for no light at all.
            val luxes = FloatArray(levels.size) { if (it == 0) 0f else steps[it - 1].toFloat() }
            EventLog.write("brightness", "built-in curve has ${levels.size} steps")
            BrightnessCurve(luxes, FloatArray(levels.size) { levels[it].toFloat() })
        } catch (e: Exception) {
            EventLog.write("warn", "the tablet's own brightness curve could not be read, using a plain one")
            BrightnessCurve(FloatArray(0), FloatArray(0))
        }
    }

    private fun file() = File(app.filesDir, FILE)

    private fun load(): List<BrightnessCurve.Point> = try {
        val list = JSONArray(file().readText())
        (0 until list.length()).map {
            val o = list.getJSONObject(it)
            BrightnessCurve.Point(o.getDouble("lux").toFloat(), o.getInt("level"))
        }
    } catch (_: Exception) {
        emptyList()
    }

    private fun save() {
        val list = JSONArray()
        for (p in points) list.put(JSONObject().put("lux", p.lux.toDouble()).put("level", p.level))
        try { file().writeText(list.toString()) } catch (_: Exception) {}
    }
}
