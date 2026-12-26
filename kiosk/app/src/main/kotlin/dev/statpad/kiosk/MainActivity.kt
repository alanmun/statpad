package dev.statpad.kiosk

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.hardware.display.DisplayManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.BatteryManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Display
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import dev.statpad.kiosk.core.TapGuard
import org.json.JSONObject

/**
 * The only screen: the dashboard page, full screen. It is the tablet's home
 * app, so the tablet boots straight into it and the home button leads back here.
 *
 * The page may load from the dashboard host and nowhere else. Any other request
 * is refused here and logged.
 */
class MainActivity : Activity() {
    private lateinit var settings: Settings
    private lateinit var frame: FrameLayout
    private var web: WebView? = null
    private val ui = Handler(Looper.getMainLooper())
    private val tapGuard = TapGuard(800)
    private var displayState = Display.STATE_UNKNOWN
    private var litAt = 0L
    private var lastTouchReport = 0L
    private var pageFailed = false
    private var retryMs = FIRST_RETRY_MS
    private val blockedHosts = HashSet<String>()
    private var volumeUpHeld = false
    private var volumeDownHeld = false

    private val displayListener = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(id: Int) {}
        override fun onDisplayRemoved(id: Int) {}
        override fun onDisplayChanged(id: Int) {
            if (id != Display.DEFAULT_DISPLAY) return
            val state = windowManager.defaultDisplay.state
            if (state == displayState) return
            // The guard counts from the moment the screen is actually lit, not
            // from when the wake was asked for.
            if (state == Display.STATE_ON) {
                litAt = SystemClock.uptimeMillis()
                tapGuard.setGuard(settings.tapGuardMs.toLong())
                tapGuard.onScreenLit(litAt)
            } else if (state == Display.STATE_OFF) {
                tapGuard.onScreenOff()
                // Also covers the screen being turned off by the power button.
                resetPage()
            }
            displayState = state
        }
    }

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            // Wifi came back. If the page had failed to load, try again now.
            ui.post { if (pageFailed) loadDashboard() }
        }
    }

    private val retryTask = Runnable { if (pageFailed) loadDashboard() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        EventLog.init(this)
        settings = Settings(this)
        instance = this

        // Show over any lock screen, but never turn the screen on from here:
        // only the service decides that.
        window.addFlags(
            WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD or
                WindowManager.LayoutParams.FLAG_FULLSCREEN,
        )
        // Brightness is not set here. It is a system setting, changed from the
        // settings drawer through the Brightness helper.

        frame = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        setContentView(frame)
        hideSystemBars()

        displayState = windowManager.defaultDisplay.state
        getSystemService(DisplayManager::class.java).registerDisplayListener(displayListener, ui)
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(networkCallback)

        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.CAMERA), 1)
        }
        KioskService.start(this)
        createWebView()
        loadDashboard()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        // The service read the permission when it started. Restart it to pick up a grant.
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) KioskService.settingsChanged("cameraEnabled")
    }

    override fun onResume() {
        super.onResume()
        // Coming back from Android's own home screen ends the time out there.
        Maintenance.exit(this, "returned")
        volumeUpHeld = false
        volumeDownHeld = false
        hideSystemBars()
        pinIfAllowed()
        web?.onResume()
    }

    override fun onPause() {
        web?.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        ui.removeCallbacksAndMessages(null)
        getSystemService(DisplayManager::class.java).unregisterDisplayListener(displayListener)
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(networkCallback)
        web?.destroy()
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemBars()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        // There is nowhere to go back to.
    }

    /**
     * Volume up and volume down pressed together leave the dashboard. The
     * volume keys do nothing else here: the dashboard makes no sound.
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        if (code != KeyEvent.KEYCODE_VOLUME_UP && code != KeyEvent.KEYCODE_VOLUME_DOWN) return super.dispatchKeyEvent(event)
        val down = event.action == KeyEvent.ACTION_DOWN
        if (code == KeyEvent.KEYCODE_VOLUME_UP) volumeUpHeld = down else volumeDownHeld = down
        if (volumeUpHeld && volumeDownHeld) {
            volumeUpHeld = false
            volumeDownHeld = false
            Maintenance.enter(this)
        }
        return true
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        val now = SystemClock.uptimeMillis()
        val action = event.actionMasked
        val isDown = action == MotionEvent.ACTION_DOWN
        val isEnd = action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL
        if (tapGuard.onTouch(now, isDown, isEnd)) {
            if (isDown) EventLog.write("tap", "swallowed ms_after_lit=${now - litAt}")
            return true
        }
        // Using the screen is presence too. Once a second is enough.
        if (now - lastTouchReport > 1000) {
            lastTouchReport = now
            KioskService.touched()
        }
        return super.dispatchTouchEvent(event)
    }

    @Suppress("DEPRECATION")
    private fun hideSystemBars() {
        window.decorView.systemUiVisibility =
            View.SYSTEM_UI_FLAG_FULLSCREEN or
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
    }

    /** When the app has been made device owner, lock the tablet to this one app. */
    private fun pinIfAllowed() {
        val dpm = getSystemService(DevicePolicyManager::class.java)
        if (!dpm.isDeviceOwnerApp(packageName)) return
        try {
            dpm.setLockTaskPackages(ComponentName(this, AdminReceiver::class.java), arrayOf(packageName))
            startLockTask()
        } catch (e: Exception) {
            EventLog.write("warn", "could not pin app: ${e.message}")
        }
    }

    // ---------- the page ----------

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView() {
        web?.let {
            frame.removeView(it)
            it.destroy()
        }
        val view = WebView(this)
        view.setBackgroundColor(Color.BLACK)
        view.overScrollMode = View.OVER_SCROLL_NEVER
        view.isVerticalScrollBarEnabled = false
        view.isHorizontalScrollBarEnabled = false
        view.isLongClickable = false
        view.setOnLongClickListener { true }
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            // Safe Browsing would phone a third party about every address.
            safeBrowsingEnabled = false
            allowFileAccess = false
            allowContentAccess = false
            setSupportZoom(false)
            setGeolocationEnabled(false)
            mediaPlaybackRequiresUserGesture = true
        }
        view.addJavascriptInterface(Bridge(), "StatpadKiosk")
        view.webViewClient = Client()
        view.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    EventLog.write("page", "error: ${message.message()} (${message.sourceId().substringAfterLast('/')}:${message.lineNumber()})")
                }
                return true
            }
        }
        frame.addView(view, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        web = view
    }

    /**
     * Puts the page back to its resting look: today selected, nothing pressed,
     * lists scrolled to the start. Called as the tablet goes to sleep, so each
     * wake starts from the same screen.
     */
    fun resetPage() {
        runOnUiThread {
            web?.evaluateJavascript("window.statpad && window.statpad.reset && window.statpad.reset()", null)
        }
    }

    fun loadDashboard() {
        ui.removeCallbacks(retryTask)
        pageFailed = false
        if (settings.standalone) LocalHost.start(this)
        web?.loadUrl(settings.pageUrl)
    }

    private fun sameOrigin(uri: Uri): Boolean {
        val home = Uri.parse(settings.pageUrl)
        return uri.scheme == home.scheme && uri.host == home.host && uri.port == home.port
    }

    private fun pageLoadFailed(why: String) {
        if (!pageFailed) EventLog.write("page", "load failed: $why")
        pageFailed = true
        web?.loadData(WAITING_PAGE, "text/html", "utf-8")
        ui.removeCallbacks(retryTask)
        ui.postDelayed(retryTask, retryMs)
        retryMs = (retryMs * 2).coerceAtMost(MAX_RETRY_MS)
    }

    /** One file of the dashboard page, from inside the app. */
    private fun pageFile(url: Uri): WebResourceResponse {
        val path = (url.path ?: "/").trimStart('/').ifEmpty { "index.html" }
        val type = PAGE_TYPES[path.substringAfterLast('.', "")]
        if (type != null && !path.contains("..")) {
            try {
                return WebResourceResponse(type, if (type.startsWith("text/")) "utf-8" else null, 200, "OK", PAGE_HEADERS, assets.open("public/$path"))
            } catch (_: Exception) {
                // Falls through to "not found".
            }
        }
        return WebResourceResponse("text/plain", "utf-8", 404, "Not found", PAGE_HEADERS, "".byteInputStream())
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            // Never navigate away from the dashboard.
            return !sameOrigin(request.url)
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            if (url.scheme == "data") return null
            if (sameOrigin(url)) return if (settings.standalone) pageFile(url) else null
            val host = url.host ?: "?"
            if (synchronized(blockedHosts) { blockedHosts.add(host) }) {
                EventLog.write("page", "blocked request to $host")
            }
            return WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), "".byteInputStream())
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame && request.url.scheme != "data") pageLoadFailed(error.description.toString())
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (request.isForMainFrame) pageLoadFailed("http ${response.statusCode}")
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // The browser engine crashed or was killed for memory. Build a
            // fresh one instead of letting it take the app down.
            EventLog.write("page", "renderer gone crashed=${detail.didCrash()}, rebuilding")
            ui.post {
                createWebView()
                loadDashboard()
            }
            return true
        }
    }

    /** The few things the page may ask of the app. */
    private inner class Bridge {
        @Volatile private var pendingBrightness = -1

        @JavascriptInterface
        fun getSettings(): String = StallWatch.timed("settings") {
            val out = JSONObject()
            for (key in Settings.PAGE_KEYS) out.put(key, settings.int(key))
            if (Brightness.allowed(this@MainActivity)) {
                // Just let go of the slider: the level it was left at, which is
                // saved a moment later.
                val pending = pendingBrightness
                out.put("brightness", if (pending >= 0) pending else Brightness.percent(this@MainActivity))
                out.put("brightnessAuto", if (Brightness.auto(this@MainActivity)) 1 else 0)
            }
            val battery = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            if (battery != null) {
                val level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
                val scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
                if (level >= 0 && scale > 0) {
                    out.put("battery", level * 100 / scale)
                    out.put("batteryPlugged", if (battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0) 1 else 0)
                }
            }
            out.toString()
        }

        /**
         * Sets the brightness from the slider, 0 to 100. While the finger is
         * still moving ([final] false) only this window changes, as a preview.
         * On release the level is saved as the system setting. With auto on,
         * Android takes that as a correction and keeps following the room.
         */
        @JavascriptInterface
        fun setBrightness(percent: Int, final: Boolean) {
            BrightnessMemory.sliderTouched()
            if (final) {
                pendingBrightness = percent
                EventLog.write("setting", "brightness=$percent auto=${if (Brightness.auto(this@MainActivity)) 1 else 0} from=page")
            }
            runOnUiThread {
                val attrs = window.attributes
                attrs.screenBrightness =
                    if (final) WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE else Brightness.windowFraction(percent)
                window.attributes = attrs
                if (final) {
                    // Saved a moment after the preview is taken off, not with
                    // it. While a preview is showing, Android's adaptive
                    // brightness is switched off and throws a correction
                    // away: the screen fell back to dim when the slider was
                    // let go.
                    ui.postDelayed({
                        Brightness.setPercent(this@MainActivity, percent)
                        BrightnessMemory.sliderSet(percent)
                        pendingBrightness = -1
                    }, 400)
                }
            }
        }

        @JavascriptInterface
        fun setBrightnessAuto(on: Boolean) {
            Brightness.setAuto(this@MainActivity, on)
            if (on) BrightnessMemory.hurry()
            EventLog.write("setting", "brightnessAuto=${if (on) 1 else 0} from=page")
        }

        @JavascriptInterface
        fun setSetting(key: String, value: Int) {
            if (key !in Settings.PAGE_KEYS) return
            settings.set(key, value)
            EventLog.write("setting", "$key=${settings.int(key)} from=page")
            KioskService.settingsChanged(key)
        }

        @JavascriptInterface
        fun pageReady(info: String) {
            retryMs = FIRST_RETRY_MS
            EventLog.write("page", "ready ${info.take(80)}")
        }

        /** True when the page's data comes from inside the app, through [api]. */
        @JavascriptInterface
        fun local(): Boolean = settings.standalone

        /**
         * One data request from the page, answered by the host inside the app.
         * The answer comes back through window.statpad.apiDone.
         */
        @JavascriptInterface
        fun api(id: Int, method: String, target: String, body: String) {
            LocalHost.requestAsync(method, "/" + target.trimStart('/'), body) { answer ->
                runOnUiThread {
                    web?.evaluateJavascript(
                        "window.statpad&&window.statpad.apiDone&&window.statpad.apiDone($id,${answer.status},${JSONObject.quote(answer.body)})",
                        null,
                    )
                }
            }
        }

        /** A short line from the page for the log. */
        @JavascriptInterface
        fun note(text: String) {
            EventLog.write("page", text.take(80))
        }

        /** Frame timing measured by the page while a finger was down. */
        @JavascriptInterface
        fun perf(info: String) {
            EventLog.write("perf", info.take(80))
        }
    }

    companion object {
        private const val FIRST_RETRY_MS = 5_000L
        private const val MAX_RETRY_MS = 60_000L
        private val PAGE_TYPES = mapOf(
            "html" to "text/html",
            "js" to "text/javascript",
            "css" to "text/css",
            "svg" to "image/svg+xml",
            "png" to "image/png",
            "woff2" to "font/woff2",
            "json" to "application/json",
        )

        // The same limits the host on a PC sends: the page may load from its
        // own address and nowhere else.
        private val PAGE_HEADERS = mapOf(
            "Content-Security-Policy" to
                "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            "X-Content-Type-Options" to "nosniff",
            "Referrer-Policy" to "no-referrer",
            "Cache-Control" to "no-cache",
        )

        private const val WAITING_PAGE =
            "<html><body style=\"background:#000;color:#888;font:40px sans-serif;display:flex;align-items:center;justify-content:center;height:100%;margin:0\">" +
                "Waiting for the dashboard host</body></html>"

        @Volatile
        var instance: MainActivity? = null
            private set
    }
}
