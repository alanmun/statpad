package dev.statpad.kiosk

import android.content.Context
import android.content.SharedPreferences

/**
 * Everything adjustable, with its default and allowed range. Values are kept
 * in the app's private storage and survive restarts.
 *
 * Change one from the PC with:
 *   adb shell am broadcast -n dev.statpad.kiosk/.ConfigReceiver --es key holdMinutes --es value 60
 */
class Settings(context: Context) {
    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences("statpad", Context.MODE_PRIVATE)

    /**
     * Address of a dashboard host on another machine, or empty when the tablet
     * is its own host, which is the normal case.
     */
    var dashboardUrl: String
        get() = prefs.getString("dashboardUrl", null) ?: BuildConfig.DEFAULT_DASHBOARD_URL
        set(value) = prefs.edit().putString("dashboardUrl", value).apply()

    /** True when the page and its data come from inside the app. */
    val standalone get() = dashboardUrl.isEmpty()

    /** Where the page is loaded from. */
    val pageUrl get() = if (standalone) "${LocalHost.ORIGIN}/" else dashboardUrl

    /** How long the screen stays on after the last sign of presence. */
    val holdMinutes get() = int("holdMinutes")

    /** Taps are ignored for this long after the screen lights. */
    val tapGuardMs get() = int("tapGuardMs")

    /** Time between camera samples. */
    val sampleMs get() = int("sampleMs")

    /** 1 keeps the camera open between samples, 0 opens and closes it for each one. */
    val cameraHeldOpen get() = int("cameraHeldOpen") == 1

    /** 0 switches camera wake off entirely. */
    val cameraEnabled get() = int("cameraEnabled") == 1

    /** 0 switches bump wake off. */
    val bumpEnabled get() = int("bumpEnabled") == 1

    /** Optional quiet hours in minutes after midnight. -1 means none. Off by default. */
    val quietStartMin get() = int("quietStartMin")
    val quietEndMin get() = int("quietEndMin")

    /** Hour of the silent nightly restart. */
    val restartHour get() = int("restartHour")

    /** Height of the navigation bar that is pushed off screen, set by tablet/provision.sh. */

    /** How far the camera watchdog had climbed when the app last stopped. */
    var watchdogStage: Int
        get() = prefs.getInt("watchdogStage", 0)
        set(value) = prefs.edit().putInt("watchdogStage", value).apply()

    fun int(key: String): Int {
        val spec = SPECS.getValue(key)
        return prefs.getInt(key, spec.default).coerceIn(spec.min, spec.max)
    }

    /** Stores a value, clamped to its range. Returns false for an unknown key. */
    fun set(key: String, value: Int): Boolean {
        val spec = SPECS[key] ?: return false
        prefs.edit().putInt(key, value.coerceIn(spec.min, spec.max)).apply()
        return true
    }

    data class Spec(val default: Int, val min: Int, val max: Int)

    companion object {
        val SPECS = mapOf(
            "holdMinutes" to Spec(30, 1, 240),
            "tapGuardMs" to Spec(800, 0, 3000),
            "sampleMs" to Spec(1500, 500, 30_000),
            "cameraHeldOpen" to Spec(1, 0, 1),
            "cameraEnabled" to Spec(1, 0, 1),
            "bumpEnabled" to Spec(1, 0, 1),
            "quietStartMin" to Spec(-1, -1, 1439),
            "quietEndMin" to Spec(-1, -1, 1439),
            "restartHour" to Spec(4, 0, 23),
        )

        /** The settings the dashboard page is allowed to change from its drawer. */
        val PAGE_KEYS = setOf("holdMinutes", "tapGuardMs")
    }
}
