package dev.statpad.kiosk

import android.annotation.SuppressLint
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.json.JSONObject

/**
 * The dashboard's host, running on the tablet itself, so the tablet needs no
 * other machine. It fetches the weather, the calendar and the alerts, and
 * answers the dashboard page's data requests.
 *
 * The logic is the same JavaScript the host on a PC runs (host/lib), built
 * into one file and run here in a browser engine that never shows anything.
 * This class supplies what that code cannot do for itself:
 *   - files, kept in the app's private storage
 *   - the network: every request leaves from here, and only to the few
 *     services the dashboard uses
 *   - a tick once a minute, since timers in an unseen page cannot be trusted
 */
@SuppressLint("StaticFieldLeak")
object LocalHost {
    /** The made-up address the dashboard is served under. Nothing is ever sent to it. */
    const val ORIGIN = "https://statpad.local"

    class Answer(val status: Int, val body: String)

    /** The services the tablet may contact. The calendar link's own host is added from the settings. */
    private val SERVICES = setOf(
        "api.open-meteo.com",
        "geocoding-api.open-meteo.com",
        "api.weather.gov",
        "oauth2.googleapis.com",
        "www.googleapis.com",
    )
    private const val MAX_BODY = 5_000_000
    private const val HOST_PAGE = "<!doctype html><html><body><script src=\"host.js\"></script></body></html>"
    private val SAFE_NAME = Regex("[A-Za-z0-9._-]{1,64}")

    private val ui = Handler(Looper.getMainLooper())
    private val net = Executors.newFixedThreadPool(4)
    private val pending = ConcurrentHashMap<Int, (Answer) -> Unit>()
    private val ids = AtomicInteger(1)
    private lateinit var app: Context
    private lateinit var dataDir: File
    private var web: WebView? = null
    @Volatile private var ready = CountDownLatch(1)
    @Volatile private var calendarHost = ""

    /** Starts the host if it is not running. Call from the main thread. */
    fun start(context: Context) {
        if (web != null) return
        app = context.applicationContext
        dataDir = File(app.filesDir, "data").apply { mkdirs() }
        calendarHost = try {
            Uri.parse(JSONObject(File(dataDir, "config.json").readText()).optString("STATPAD_ICS_URL")).host ?: ""
        } catch (_: Exception) {
            ""
        }
        build()
        // The first fetches after a boot come before the wifi is up and fail.
        // Try again the moment a network appears, not a minute later.
        app.getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(
            object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    ui.postDelayed({ tick() }, 3000)
                }
            },
        )
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun build() {
        ready = CountDownLatch(1)
        val view = WebView(app)
        view.settings.javaScriptEnabled = true
        view.settings.allowFileAccess = false
        view.settings.allowContentAccess = false
        view.settings.safeBrowsingEnabled = false
        view.addJavascriptInterface(Bridge(), "StatpadHost")
        view.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    EventLog.write("host", "error: ${message.message().take(160)} (line ${message.lineNumber()})")
                }
                return true
            }
        }
        view.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                // The engine loads these two things and nothing else. Everything
                // the host fetches goes through fetch() below instead.
                return when (request.url.toString()) {
                    "$ORIGIN/host/" -> WebResourceResponse("text/html", "utf-8", HOST_PAGE.byteInputStream())
                    "$ORIGIN/host/host.js" -> WebResourceResponse("text/javascript", "utf-8", app.assets.open("host/host.js"))
                    else -> WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), "".byteInputStream())
                }
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                EventLog.write("host", "engine gone crashed=${detail.didCrash()}, rebuilding")
                ui.post {
                    web = null
                    view.destroy()
                    failAll("The host restarted.")
                    build()
                }
                return true
            }
        }
        web = view
        view.loadUrl("$ORIGIN/host/")
    }

    /** Asks the host for something and waits. Never call from the main thread. */
    fun request(method: String, target: String, body: String = "", timeoutMs: Long = 30_000): Answer {
        val done = CountDownLatch(1)
        var result = Answer(504, "{\"error\":\"The host did not answer in time.\"}")
        requestAsync(method, target, body) {
            result = it
            done.countDown()
        }
        done.await(timeoutMs, TimeUnit.MILLISECONDS)
        return result
    }

    /** Asks the host for something. [then] is called on another thread, once. */
    fun requestAsync(method: String, target: String, body: String, then: (Answer) -> Unit) {
        net.execute {
            if (!ready.await(20, TimeUnit.SECONDS)) {
                then(Answer(503, "{\"error\":\"The host is still starting.\"}"))
                return@execute
            }
            val id = ids.getAndIncrement()
            pending[id] = then
            run("statpadHandle($id,${quote(method)},${quote(target)},${quote(body)})")
            // Nothing may wait forever, whatever happens inside the engine.
            ui.postDelayed({ pending.remove(id)?.invoke(Answer(504, "{\"error\":\"The host did not answer in time.\"}")) }, 60_000)
        }
    }

    /** Call about once a minute. The host refreshes whatever data is due. */
    fun tick() {
        if (ready.count == 0L) run("statpadTick()")
    }

    private fun run(script: String) {
        ui.post { web?.evaluateJavascript(script, null) }
    }

    private fun failAll(why: String) {
        val body = JSONObject().put("error", why).toString()
        for (id in pending.keys.toList()) pending.remove(id)?.invoke(Answer(503, body))
    }

    /** A JavaScript string literal. */
    private fun quote(text: String): String =
        JSONObject.quote(text).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")

    private fun file(name: String): File? = if (SAFE_NAME.matches(name)) File(dataDir, name) else null

    private fun allowed(url: URL): Boolean =
        url.protocol == "https" && (url.host in SERVICES || (calendarHost.isNotEmpty() && url.host == calendarHost))

    /** What the host's JavaScript may ask of the app. */
    private class Bridge {
        @JavascriptInterface
        fun read(name: String): String? = try {
            file(name)?.takeIf { it.isFile }?.readText()
        } catch (_: Exception) {
            null
        }

        @JavascriptInterface
        fun write(name: String, text: String) {
            try { file(name)?.writeText(text) } catch (e: Exception) { EventLog.write("host", "could not save $name: ${e.message}") }
        }

        @JavascriptInterface
        fun remove(name: String) {
            file(name)?.delete()
        }

        @JavascriptInterface
        fun log(text: String) {
            EventLog.write("host", text.take(200))
        }

        @JavascriptInterface
        fun ready() {
            ready.countDown()
        }

        @JavascriptInterface
        fun respond(id: Int, status: Int, body: String) {
            pending.remove(id)?.invoke(Answer(status, body))
        }

        /** One request to the outside world, made here and handed back to the script. */
        @JavascriptInterface
        fun fetch(id: Int, address: String, method: String, headers: String, body: String) {
            net.execute {
                var status = 0
                var text = ""
                var error = ""
                try {
                    val url = URL(address)
                    if (!allowed(url)) throw SecurityException("${url.host} is not a service the dashboard uses")
                    val conn = url.openConnection() as HttpURLConnection
                    try {
                        conn.connectTimeout = 10_000
                        conn.readTimeout = 20_000
                        conn.requestMethod = method
                        conn.instanceFollowRedirects = false
                        val wanted = JSONObject(headers)
                        for (key in wanted.keys()) conn.setRequestProperty(key, wanted.getString(key))
                        if (body.isNotEmpty()) {
                            conn.doOutput = true
                            conn.outputStream.use { it.write(body.toByteArray()) }
                        }
                        status = conn.responseCode
                        val stream = if (status >= 400) conn.errorStream else conn.inputStream
                        text = stream?.use { input ->
                            val bytes = input.readNBytesCompat(MAX_BODY)
                            String(bytes, Charsets.UTF_8)
                        } ?: ""
                    } finally {
                        conn.disconnect()
                    }
                } catch (e: Exception) {
                    error = e.message ?: e.javaClass.simpleName
                }
                run("statpadFetched($id,$status,${quote(text)},${quote(error)})")
            }
        }
    }

    private fun java.io.InputStream.readNBytesCompat(max: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val buffer = ByteArray(16_384)
        while (out.size() < max) {
            val n = read(buffer)
            if (n < 0) break
            out.write(buffer, 0, n)
        }
        return out.toByteArray()
    }
}
