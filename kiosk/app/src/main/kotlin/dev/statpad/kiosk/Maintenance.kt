package dev.statpad.kiosk

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.provider.Settings.System as Sys
import java.io.File

/**
 * The way out of the dashboard, for changing something in Android by hand.
 *
 * Pressing volume up and volume down together leaves the dashboard: the tablet
 * is no longer locked to it, the navigation bar comes back, and Android's own
 * home screen shows. Tapping statpad there returns. So does turning the screen
 * off, or restarting the tablet, so it can never be left out by accident.
 */
object Maintenance {
    private const val FLAG = "maintenance"
    private const val OUT_TIMEOUT_MS = 10 * 60_000
    private const val IN_TIMEOUT_MS = 30_000

    /** The root script looks for this file to bring the navigation bar back. */
    private fun flag(): File? = EventLog.dir()?.let { File(it, FLAG) }

    fun active(): Boolean = flag()?.exists() == true

    fun enter(activity: Activity) {
        if (active()) return
        val launcher = otherHome(activity)
        if (launcher == null) {
            EventLog.write("maintenance", "no other home screen is installed, staying")
            return
        }
        EventLog.write("maintenance", "enter home=${launcher.packageName}")
        try { flag()?.writeText("${System.currentTimeMillis() / 1000}\n") } catch (_: Exception) {}
        KioskService.maintenanceChanged(true)
        setHome(activity, launcher)
        navigationBar(activity, true)
        // The dashboard turns the screen off by itself. Out here Android's own
        // timeout does it, and 30 seconds is too short to change a setting in.
        if (Brightness.allowed(activity)) Sys.putInt(activity.contentResolver, Sys.SCREEN_OFF_TIMEOUT, OUT_TIMEOUT_MS)
        try { activity.stopLockTask() } catch (_: Exception) {}
        activity.startActivity(
            Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).setComponent(launcher)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }

    /** Safe to call at any time, also when not in maintenance. */
    fun exit(context: Context, why: String) {
        val was = active()
        flag()?.delete()
        setHome(context, ComponentName(context, MainActivity::class.java))
        if (!was) return
        EventLog.write("maintenance", "exit why=$why")
        navigationBar(context, false)
        if (Brightness.allowed(context)) Sys.putInt(context.contentResolver, Sys.SCREEN_OFF_TIMEOUT, IN_TIMEOUT_MS)
        KioskService.maintenanceChanged(false)
    }

    /** Android's own home screen: any home app that is not this one. */
    private fun otherHome(context: Context): ComponentName? {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        return context.packageManager.queryIntentActivities(intent, 0)
            .map { it.activityInfo }
            .firstOrNull { it.packageName != context.packageName && it.packageName != "com.android.settings" }
            ?.let { ComponentName(it.packageName, it.name) }
    }

    /** Chooses what the home button leads to. Only a device owner may. */
    private fun setHome(context: Context, home: ComponentName) {
        val dpm = context.getSystemService(DevicePolicyManager::class.java)
        if (!dpm.isDeviceOwnerApp(context.packageName)) return
        val admin = ComponentName(context, AdminReceiver::class.java)
        try {
            otherHome(context)?.let { dpm.clearPackagePersistentPreferredActivities(admin, it.packageName) }
            dpm.clearPackagePersistentPreferredActivities(admin, context.packageName)
            val filter = IntentFilter(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
                addCategory(Intent.CATEGORY_DEFAULT)
            }
            dpm.addPersistentPreferredActivity(admin, filter, home)
        } catch (e: Exception) {
            EventLog.write("warn", "could not set home app: ${e.message}")
        }
    }

    /**
     * The navigation bar is normally pushed off the screen edge. This asks
     * Android to bring it back or push it off again. It needs a permission
     * that tablet/provision.sh grants. Should it not work, the root script
     * does the same within a few seconds, going by the flag file.
     */
    private fun navigationBar(context: Context, show: Boolean) {
        val px = Settings(context).navBarPx
        val command = if (show || px <= 0) "wm overscan reset" else "wm overscan 0,-$px,0,-$px"
        Thread {
            try {
                val exit = Runtime.getRuntime().exec(arrayOf("sh", "-c", command)).waitFor()
                if (exit != 0) EventLog.write("maintenance", "navigation bar left to the root script (exit $exit)")
            } catch (e: Exception) {
                EventLog.write("maintenance", "navigation bar left to the root script (${e.message})")
            }
        }.start()
    }
}
