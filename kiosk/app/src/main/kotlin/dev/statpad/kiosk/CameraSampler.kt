@file:Suppress("DEPRECATION")

package dev.statpad.kiosk

import android.graphics.ImageFormat
import android.graphics.SurfaceTexture
import android.hardware.Camera
import android.os.Handler
import android.os.HandlerThread

/**
 * Takes one small frame from the front camera every second or two.
 *
 * It uses Android's original camera interface on purpose. The tablet's 2012
 * camera hardware only speaks that one natively, and the newer interface would
 * just be a translation layer on top of it.
 *
 * Two ways of working, because old camera drivers can fail either way:
 *  - held open: the camera stays open and a frame is taken when wanted.
 *  - per sample: the camera is opened, read once and closed every time.
 *
 * Every frame is handed to [onFrame] as raw bytes with its size. Frames are
 * compared and dropped right away. Nothing is stored or sent anywhere.
 */
class CameraSampler(
    private val heldOpen: Boolean,
    private val sampleMs: Long,
    private val onFrame: (data: ByteArray, width: Int, height: Int) -> Unit,
    private val onProblem: (String) -> Unit,
) {
    private val thread = HandlerThread("statpad-camera").apply { start() }
    private val handler = Handler(thread.looper)
    private var camera: Camera? = null
    private var texture: SurfaceTexture? = null
    private var width = 0
    private var height = 0
    private var running = false
    private var framesToSkip = 0

    private val sampleTask = object : Runnable {
        override fun run() {
            if (!running) return
            try {
                if (heldOpen) sampleHeld() else samplePerOpen()
            } catch (e: Exception) {
                onProblem("sample failed: ${e.message}")
                closeNow()
            }
            handler.postDelayed(this, sampleMs)
        }
    }

    fun start() {
        handler.post {
            running = true
            handler.removeCallbacks(sampleTask)
            handler.post(sampleTask)
        }
    }

    /** Closes the camera and opens it fresh on the next sample. */
    fun restart() {
        handler.post {
            closeNow()
        }
    }

    fun stop() {
        handler.post {
            running = false
            handler.removeCallbacks(sampleTask)
            closeNow()
        }
    }

    fun shutdown() {
        stop()
        thread.quitSafely()
    }

    private fun sampleHeld() {
        val cam = camera ?: open() ?: return
        cam.setOneShotPreviewCallback { data, _ -> deliver(data) }
    }

    private fun samplePerOpen() {
        closeNow()
        val cam = open() ?: return
        // The first frames after opening are badly exposed. Skip them, take
        // the next, then close.
        framesToSkip = 3
        cam.setPreviewCallback { data, _ ->
            if (framesToSkip > 0) {
                framesToSkip -= 1
            } else {
                deliver(data)
                closeNow()
            }
        }
    }

    private fun deliver(data: ByteArray?) {
        if (data != null && width > 0) onFrame(data, width, height)
    }

    private fun open(): Camera? {
        val id = frontCameraId()
        if (id < 0) {
            onProblem("no camera found")
            return null
        }
        return try {
            val cam = Camera.open(id)
            val params = cam.parameters
            // The smallest picture the camera offers is plenty for spotting motion.
            val size = params.supportedPreviewSizes.minByOrNull { it.width * it.height }
            if (size != null) params.setPreviewSize(size.width, size.height)
            params.previewFormat = ImageFormat.NV21
            // The slowest frame rate on offer keeps the camera and the chip cool.
            params.supportedPreviewFpsRange?.minByOrNull { it[1] }?.let {
                params.setPreviewFpsRange(it[0], it[1])
            }
            cam.parameters = params
            val actual = cam.parameters.previewSize
            width = actual.width
            height = actual.height
            // The camera insists on somewhere to draw. This target is never shown.
            texture = SurfaceTexture(10)
            cam.setPreviewTexture(texture)
            cam.setErrorCallback { error, _ ->
                onProblem("camera error $error")
                handler.post { closeNow() }
            }
            cam.startPreview()
            camera = cam
            cam
        } catch (e: Exception) {
            onProblem("open failed: ${e.message}")
            closeNow()
            null
        }
    }

    private fun closeNow() {
        val cam = camera
        camera = null
        if (cam != null) {
            try { cam.setPreviewCallback(null) } catch (_: Exception) {}
            try { cam.stopPreview() } catch (_: Exception) {}
            try { cam.release() } catch (_: Exception) {}
        }
        texture?.release()
        texture = null
    }

    private fun frontCameraId(): Int {
        val info = Camera.CameraInfo()
        var fallback = -1
        for (i in 0 until Camera.getNumberOfCameras()) {
            Camera.getCameraInfo(i, info)
            if (info.facing == Camera.CameraInfo.CAMERA_FACING_FRONT) return i
            fallback = i
        }
        return fallback
    }
}
