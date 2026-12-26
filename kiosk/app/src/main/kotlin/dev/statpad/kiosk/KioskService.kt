@file:Suppress("DEPRECATION")

package dev.statpad.kiosk

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.admin.DevicePolicyManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.BatteryManager
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.PowerManager
import android.os.Process
import android.os.SystemClock
import dev.statpad.kiosk.core.BumpDetector
import dev.statpad.kiosk.core.CameraWatchdog
import dev.statpad.kiosk.core.MotionDetector
import dev.statpad.kiosk.core.WakeController
import dev.statpad.kiosk.core.WakeController.Source
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar
import java.util.concurrent.Executors
import org.json.JSONObject

/**
 * The part that runs all the time: watches the camera and the accelerometer,
 * turns the screen on and off, recovers from faults and writes the log.
 *
 * It is a foreground service because Android 9 cuts off camera access for
 * anything running in the background.
 */
class KioskService : Service(), SensorEventListener {
    private lateinit var settings: Settings
    private lateinit var power: PowerManager
    private lateinit var wake: WakeController
    private lateinit var watchdog: CameraWatchdog
    private lateinit var cpuLock: PowerManager.WakeLock
    private lateinit var screenLock: PowerManager.WakeLock

    private val thread = HandlerThread("statpad-main").apply { start() }
    private val handler = Handler(thread.looper)
    private val network = Executors.newSingleThreadExecutor()
    private val motion = MotionDetector()
    private val bump = BumpDetector()
    private var sampler: CameraSampler? = null
    private var bumpListening = false
    private var lastHeartbeat = 0L
    private var lastHostTick = 0L
    private var lastTempLog = 0L
    private var lastAlertPoll = 0L
    private var lastAlertId = ""
    private var lastCameraProblem = ""
    private var warnedNoAdmin = false
    private var maintenance = false

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val on = intent.action == Intent.ACTION_SCREEN_ON
            handler.post { onScreenChangedOutside(on) }
        }
    }

    private val tickTask = object : Runnable {
        override fun run() {
            tick()
            handler.postDelayed(this, TICK_MS)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        EventLog.init(this)
        settings = Settings(this)
        power = getSystemService(PowerManager::class.java)
        startForeground(1, notification())

        // Mains powered, so the processor may stay awake to watch the camera.
        cpuLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "statpad:watch").apply { acquire() }
        // Keeps the screen on during the hold. It does not set a brightness:
        // that stays with Android's adaptive brightness.
        screenLock = power.newWakeLock(
            PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
            "statpad:screen",
        ).apply { setReferenceCounted(false) }

        val now = SystemClock.elapsedRealtime()
        wake = WakeController(holdMs(), settings.quietStartMin, settings.quietEndMin)
        watchdog = CameraWatchdog(startStage = settings.watchdogStage, now = now)

        registerReceiver(screenReceiver, IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
        })

        EventLog.write("start", "version=${BuildConfig.VERSION_NAME} screen=${if (power.isInteractive) "on" else "off"} watchdog_stage=${watchdog.stage}")
        BrightnessMemory.init(this)
        StallWatch.start()
        instance = this
        // The tablet is normally its own host. It runs here, in the part of
        // the app that never stops, so data stays fresh while the screen is off.
        if (settings.standalone) LocalHost.start(this)
        // A restart of the app always ends up on the dashboard.
        Maintenance.exit(this, "app-start")
        handler.post {
            // Started with the screen already lit: someone is using it. Started
            // dark, as after the nightly restart: stay dark.
            if (power.isInteractive) presence(Source.BUTTON, "screen-already-on") else listenForBumps(true)
            startCamera()
            scheduleNightlyRestart()
            tickTask.run()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onDestroy() {
        instance = null
        EventLog.write("stop")
        unregisterReceiver(screenReceiver)
        handler.removeCallbacksAndMessages(null)
        sampler?.shutdown()
        listenForBumps(false)
        if (screenLock.isHeld) screenLock.release()
        if (cpuLock.isHeld) cpuLock.release()
        thread.quitSafely()
        network.shutdown()
        super.onDestroy()
    }

    // ---------- presence and the screen ----------

    private fun holdMs() = settings.holdMinutes * 60_000L

    private fun presence(source: Source, detail: String = "") {
        // Out on Android's own home screen, nothing here touches the screen.
        if (maintenance) return
        val now = SystemClock.elapsedRealtime()
        wake.setHold(holdMs())
        wake.setQuietHours(settings.quietStartMin, settings.quietEndMin)
        val cal = Calendar.getInstance()
        val minuteOfDay = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
        if (wake.onPresence(now, source, minuteOfDay) == WakeController.Action.WAKE) {
            EventLog.write("wake", "source=${source.name.lowercase()} $detail".trim())
            listenForBumps(false)
            // Lights the screen and holds it on.
            screenLock.acquire()
            bringPageForward()
        }
    }

    private fun sleep() {
        EventLog.write("sleep", "source=hold-ended hold_min=${settings.holdMinutes}")
        if (screenLock.isHeld) screenLock.release()
        val dpm = getSystemService(DevicePolicyManager::class.java)
        // Reset the page first, while it can still run. The short wait gives it
        // time to finish before the screen goes dark and the page is paused.
        MainActivity.instance?.resetPage()
        if (dpm.isAdminActive(ComponentName(this, AdminReceiver::class.java))) {
            // Truly off. Not a black picture with the backlight on.
            handler.postDelayed({ if (!wake.screenWanted) dpm.lockNow() }, 250)
        } else if (!warnedNoAdmin) {
            warnedNoAdmin = true
            EventLog.write("warn", "not device admin, screen turns off by the system timeout instead")
        }
        listenForBumps(true)
    }

    /** The screen changed without this service asking: power button or system timeout. */
    private fun onScreenChangedOutside(on: Boolean) {
        // These notices can arrive late. Only believe one that still matches
        // what the screen is doing now, or a stale "on" wakes a sleeping screen.
        if (on != power.isInteractive) return
        if (maintenance) {
            // The screen went off out on Android's home screen. That ends the
            // time out there: the next wake shows the dashboard again.
            if (!on) {
                Maintenance.exit(this, "screen-off")
                bringPageForward()
            }
            return
        }
        if (on && !wake.screenWanted) {
            presence(Source.BUTTON)
        } else if (!on && wake.screenWanted) {
            wake.onScreenOffExternally()
            if (screenLock.isHeld) screenLock.release()
            EventLog.write("sleep", "source=outside")
            listenForBumps(true)
        }
    }

    private fun bringPageForward() {
        try {
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: Exception) {
            EventLog.write("warn", "could not show page: ${e.message}")
        }
    }

    // ---------- camera ----------

    private fun startCamera() {
        sampler?.shutdown()
        sampler = null
        if (!settings.cameraEnabled) {
            EventLog.write("camera", "disabled in settings")
            return
        }
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            EventLog.write("camera", "permission missing")
            return
        }
        motion.reset()
        watchdog.onCameraRestarted(SystemClock.elapsedRealtime())
        sampler = CameraSampler(
            heldOpen = settings.cameraHeldOpen,
            sampleMs = settings.sampleMs.toLong(),
            onFrame = { data, w, h ->
                val result = motion.feed(data, w, h)
                handler.post { onFrameChecked(result) }
            },
            onProblem = { text -> handler.post { onCameraProblem(text) } },
        ).apply { start() }
        EventLog.write("camera", "started mode=${if (settings.cameraHeldOpen) "held-open" else "per-sample"} every_ms=${settings.sampleMs}")
    }

    private fun onFrameChecked(result: MotionDetector.Result) {
        if (watchdog.onFrame(SystemClock.elapsedRealtime())) {
            settings.watchdogStage = 0
            lastCameraProblem = ""
            EventLog.write("watchdog", "camera recovered")
        }
        frames += 1
        if (result.motion) presence(Source.MOTION, "cells=${result.changedCells} brightness=${result.brightness}")
    }

    private fun onCameraProblem(text: String) {
        // The same fault repeats every sample. Log it once until it changes.
        if (text != lastCameraProblem) {
            lastCameraProblem = text
            EventLog.write("camera", "problem: $text")
        }
    }

    private fun runWatchdog(now: Long) {
        if (sampler == null) return
        when (watchdog.tick(now)) {
            CameraWatchdog.Action.NONE -> return
            CameraWatchdog.Action.RESTART_CAMERA -> {
                EventLog.write("watchdog", "step=1 no frames, restarting camera")
                settings.watchdogStage = watchdog.stage
                motion.reset()
                sampler?.restart()
                watchdog.onCameraRestarted(now)
            }
            CameraWatchdog.Action.RESTART_APP -> {
                EventLog.write("watchdog", "step=2 still no frames, restarting app")
                settings.watchdogStage = watchdog.stage
                restartApp("watchdog")
            }
            CameraWatchdog.Action.ASK_ROOT -> {
                EventLog.write("watchdog", "step=3 still no frames, asking root to restart the camera service")
                settings.watchdogStage = watchdog.stage
                request("restart-camera-service")
                motion.reset()
                sampler?.restart()
                watchdog.onCameraRestarted(now)
            }
        }
    }

    // ---------- bump wake ----------

    /** The accelerometer is only read while the screen is off. When it is on, touch works. */
    private fun listenForBumps(listen: Boolean) {
        val sensors = getSystemService(SensorManager::class.java)
        if (listen && !bumpListening && settings.bumpEnabled) {
            val accel = sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) ?: return
            bump.reset()
            sensors.registerListener(this, accel, SensorManager.SENSOR_DELAY_GAME, handler)
            bumpListening = true
        } else if (!listen && bumpListening) {
            sensors.unregisterListener(this)
            bumpListening = false
        }
    }

    override fun onSensorChanged(event: SensorEvent) {
        if (bump.feed(event.values[0], event.values[1], event.values[2], SystemClock.elapsedRealtime())) {
            presence(Source.BUMP)
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    // ---------- the once-a-second tick ----------

    private fun tick() {
        val now = SystemClock.elapsedRealtime()
        wake.setHold(holdMs())
        if (!maintenance && wake.tick(now) == WakeController.Action.SLEEP) sleep()
        runWatchdog(now)
        BrightnessMemory.tick(power.isInteractive && !maintenance, handler)

        if (now - lastHeartbeat >= 30_000) {
            lastHeartbeat = now
            // The root script restarts the app if this file stops being updated.
            try { File(EventLog.dir(), "heartbeat").writeText("${System.currentTimeMillis() / 1000}\n") } catch (_: Exception) {}
        }
        if (now - lastHostTick >= 60_000) {
            lastHostTick = now
            if (settings.standalone) LocalHost.tick()
        }
        if (now - lastTempLog >= 5 * 60_000 || lastTempLog == 0L) {
            lastTempLog = now
            logBattery()
        }
        // While the screen is off, ask the host now and then whether a
        // take-shelter warning is active. That is the one thing allowed to wake
        // the tablet in a dark room.
        if (!wake.screenWanted && now - lastAlertPoll >= 5 * 60_000) {
            lastAlertPoll = now
            pollAlert()
        }
    }

    private fun logBattery() {
        val battery = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return
        val tenths = battery.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, -1)
        val level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val plugged = battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
        EventLog.write("temp", "battery_c=${tenths / 10.0} level=$level plugged=${if (plugged) 1 else 0} frames=$frames")
        frames = 0
    }

    private fun pollAlert() {
        val standalone = settings.standalone
        val base = settings.dashboardUrl
        network.execute {
            try {
                val body = if (standalone) {
                    LocalHost.request("GET", "/api/wake").body
                } else {
                    val conn = URL(URL(base), "api/wake").openConnection() as HttpURLConnection
                    conn.connectTimeout = 8000
                    conn.readTimeout = 8000
                    conn.inputStream.bufferedReader().use { it.readText() }.also { conn.disconnect() }
                }
                val json = JSONObject(body)
                val id = json.optString("id")
                if (json.optBoolean("wake") && id != lastAlertId) {
                    lastAlertId = id
                    handler.post { presence(Source.ALERT, "event=\"${json.optString("reason")}\"") }
                }
            } catch (_: Exception) {
                // The host being unreachable is normal now and then. The page
                // shows its own offline note.
            }
        }
    }

    /** Leaves a note for the root script, which is the only thing with root. */
    private fun request(name: String) {
        try { File(EventLog.dir(), "request-$name").writeText("${System.currentTimeMillis() / 1000}\n") } catch (_: Exception) {}
    }

    // ---------- restarts ----------

    private fun scheduleNightlyRestart() {
        val next = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, settings.restartHour)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
            if (timeInMillis <= System.currentTimeMillis() + 60_000) add(Calendar.DAY_OF_YEAR, 1)
        }
        val intent = PendingIntent.getBroadcast(
            this, 1, Intent(this, NightlyReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        getSystemService(AlarmManager::class.java)
            .setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next.timeInMillis, intent)
    }

    fun nightlyRestart() {
        handler.post {
            if (wake.screenWanted) {
                // Someone is looking at it. Try again once they are gone.
                EventLog.write("restart", "nightly postponed, screen is on")
                handler.postDelayed({ nightlyRestart() }, 30 * 60_000L)
            } else {
                restartApp("nightly")
            }
        }
    }

    /** Ends the whole app and has Android start it again a moment later. Silent: the screen is not touched. */
    private fun restartApp(reason: String) {
        EventLog.write("restart", "reason=$reason")
        val intent = PendingIntent.getForegroundService(
            this, 2, Intent(this, KioskService::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        getSystemService(AlarmManager::class.java)
            .setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + 1500, intent)
        sampler?.shutdown()
        Thread.sleep(300)
        Process.killProcess(Process.myPid())
    }

    private fun notification(): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel("statpad", "statpad", NotificationManager.IMPORTANCE_MIN))
        return Notification.Builder(this, "statpad")
            .setContentTitle("statpad is watching for presence")
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .build()
    }

    companion object {
        private const val TICK_MS = 1000L

        @Volatile
        var instance: KioskService? = null
            private set

        @Volatile
        private var frames = 0

        fun start(context: Context) {
            context.startForegroundService(Intent(context, KioskService::class.java))
        }

        /**
         * The dashboard was left for Android's own home screen, or returned to.
         * While away, this service leaves the screen alone.
         */
        fun maintenanceChanged(active: Boolean) {
            val service = instance ?: return
            service.handler.post {
                service.maintenance = active
                if (active) {
                    if (service.screenLock.isHeld) service.screenLock.release()
                } else if (service.power.isInteractive) {
                    service.wake.onScreenOffExternally()
                    service.presence(Source.TOUCH, "back-from-maintenance")
                } else {
                    service.wake.onScreenOffExternally()
                    service.listenForBumps(true)
                }
            }
        }

        /** A touch on the page counts as presence and restarts the hold. */
        fun touched() {
            val service = instance ?: return
            service.handler.post { service.presence(Source.TOUCH) }
        }

        /** Settings changed. Camera settings only take effect on a camera restart. */
        fun settingsChanged(key: String) {
            val service = instance ?: return
            if (key in setOf("sampleMs", "cameraHeldOpen", "cameraEnabled")) {
                service.handler.post { service.startCamera() }
            } else if (key == "restartHour") {
                service.handler.post { service.scheduleNightlyRestart() }
            } else if (key == "bumpEnabled") {
                service.handler.post {
                    service.listenForBumps(false)
                    if (!service.wake.screenWanted) service.listenForBumps(true)
                }
            }
        }
    }
}
