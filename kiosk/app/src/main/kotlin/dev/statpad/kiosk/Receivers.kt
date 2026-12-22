package dev.statpad.kiosk

import android.app.admin.DeviceAdminReceiver
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Starts the watching service when the tablet finishes booting. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        EventLog.init(context)
        // A restart always ends up on the dashboard, whatever was open before.
        Maintenance.exit(context, "boot")
        KioskService.start(context)
    }
}

/** Fires at the nightly restart hour. */
class NightlyReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val service = KioskService.instance
        if (service != null) service.nightlyRestart() else KioskService.start(context)
    }
}

/**
 * Lets the app turn the screen fully off and, as device owner, lock the tablet
 * to this one app. Granted once from the PC by tablet/provision.sh.
 */
class AdminReceiver : DeviceAdminReceiver()

/**
 * Changes a setting from the PC over USB. Only the adb shell can send this:
 * the manifest demands a permission no ordinary app can hold.
 *
 *   adb shell am broadcast -n dev.statpad.kiosk/.ConfigReceiver --es key holdMinutes --es value 60
 *   adb shell am broadcast -n dev.statpad.kiosk/.ConfigReceiver --es key dashboardUrl --es value http://192.168.1.50:8787/
 *   adb shell am broadcast -n dev.statpad.kiosk/.ConfigReceiver --es key dashboardUrl --es value local
 */
class ConfigReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        EventLog.init(context)
        val settings = Settings(context)
        val key = intent.getStringExtra("key") ?: return
        val value = intent.getStringExtra("value") ?: return
        if (key == "dashboardUrl") {
            // "local" makes the tablet its own host again.
            if (value != "local" && !value.startsWith("http://") && !value.startsWith("https://")) return
            settings.dashboardUrl = if (value == "local") "" else if (value.endsWith("/")) value else "$value/"
            EventLog.write("setting", "dashboardUrl changed from=adb")
            MainActivity.instance?.let { activity -> activity.runOnUiThread { activity.loadDashboard() } }
            return
        }
        val number = value.toIntOrNull() ?: return
        if (settings.set(key, number)) {
            EventLog.write("setting", "$key=${settings.int(key)} from=adb")
            KioskService.settingsChanged(key)
        }
    }
}
