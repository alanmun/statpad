package dev.statpad.kiosk.core

import dev.statpad.kiosk.core.CameraWatchdog.Action as Dog
import dev.statpad.kiosk.core.WakeController.Action
import dev.statpad.kiosk.core.WakeController.Source
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val MIN = 60_000L

class WakeControllerTest {
    @Test
    fun motionWakesThenSleepsAfterTheHold() {
        val wake = WakeController(30 * MIN)
        assertEquals(Action.NONE, wake.tick(0))
        assertEquals(Action.WAKE, wake.onPresence(1000, Source.MOTION))
        assertTrue(wake.screenWanted)
        assertEquals(Action.NONE, wake.tick(1000 + 30 * MIN - 1))
        assertEquals(Action.SLEEP, wake.tick(1000 + 30 * MIN))
        assertFalse(wake.screenWanted)
        // It only says SLEEP once.
        assertEquals(Action.NONE, wake.tick(1000 + 31 * MIN))
    }

    @Test
    fun furtherMotionRestartsTheHoldWithoutWakingAgain() {
        val wake = WakeController(30 * MIN)
        wake.onPresence(0, Source.MOTION)
        assertEquals(Action.NONE, wake.onPresence(20 * MIN, Source.MOTION))
        assertEquals(Action.NONE, wake.tick(45 * MIN))
        assertEquals(Action.SLEEP, wake.tick(50 * MIN))
    }

    @Test
    fun powerButtonOffIsRespectedAndTheNextMotionWakes() {
        val wake = WakeController(30 * MIN)
        wake.onPresence(0, Source.MOTION)
        wake.onScreenOffExternally()
        assertEquals(Action.NONE, wake.tick(40 * MIN))
        assertEquals(Action.WAKE, wake.onPresence(41 * MIN, Source.BUMP))
    }

    @Test
    fun quietHoursAreOffByDefault() {
        val wake = WakeController(30 * MIN)
        assertEquals(Action.WAKE, wake.onPresence(0, Source.MOTION, minuteOfDay = 3 * 60))
    }

    @Test
    fun quietHoursBlockMotionButNeverAnAlertOrATouch() {
        val wake = WakeController(30 * MIN, quietStartMin = 23 * 60, quietEndMin = 7 * 60)
        assertEquals(Action.NONE, wake.onPresence(0, Source.MOTION, minuteOfDay = 2 * 60))
        assertEquals(Action.NONE, wake.onPresence(0, Source.BUMP, minuteOfDay = 23 * 60 + 30))
        assertEquals(Action.WAKE, wake.onPresence(0, Source.ALERT, minuteOfDay = 2 * 60))
        wake.onScreenOffExternally()
        assertEquals(Action.WAKE, wake.onPresence(0, Source.TOUCH, minuteOfDay = 2 * 60))
        wake.onScreenOffExternally()
        assertEquals(Action.WAKE, wake.onPresence(0, Source.MOTION, minuteOfDay = 12 * 60))
    }

    @Test
    fun motionDuringQuietHoursStillExtendsAScreenThatIsAlreadyOn() {
        val wake = WakeController(30 * MIN, quietStartMin = 23 * 60, quietEndMin = 7 * 60)
        wake.onPresence(0, Source.TOUCH, minuteOfDay = 23 * 60 + 5)
        wake.onPresence(20 * MIN, Source.MOTION, minuteOfDay = 23 * 60 + 25)
        assertEquals(Action.NONE, wake.tick(40 * MIN))
        assertEquals(Action.SLEEP, wake.tick(50 * MIN))
    }
}

class TapGuardTest {
    @Test
    fun aTapRightAfterWakingIsSwallowedForTheWholeGesture() {
        val guard = TapGuard(800)
        guard.onScreenLit(10_000)
        assertTrue(guard.onTouch(10_300, isDown = true, isEnd = false))
        // The finger drags on well past the guard time. Still swallowed.
        assertTrue(guard.onTouch(11_500, isDown = false, isEnd = false))
        assertTrue(guard.onTouch(11_600, isDown = false, isEnd = true))
        assertEquals(1, guard.swallowedCount)
    }

    @Test
    fun aSwallowedTapEndsTheGuardSoTheNextTapWorks() {
        val guard = TapGuard(800)
        guard.onScreenLit(10_000)
        guard.onTouch(10_100, isDown = true, isEnd = false)
        guard.onTouch(10_150, isDown = false, isEnd = true)
        // Still inside 800 ms, but the guard was used up.
        assertFalse(guard.onTouch(10_400, isDown = true, isEnd = false))
        assertEquals(1, guard.swallowedCount)
    }

    @Test
    fun aTapAfterTheGuardTimePassesThrough() {
        val guard = TapGuard(800)
        guard.onScreenLit(10_000)
        assertFalse(guard.onTouch(10_800, isDown = true, isEnd = false))
        assertFalse(guard.onTouch(10_900, isDown = false, isEnd = true))
        assertEquals(0, guard.swallowedCount)
    }

    @Test
    fun aGuardOfZeroSwallowsNothing() {
        val guard = TapGuard(0)
        guard.onScreenLit(10_000)
        assertFalse(guard.onTouch(10_000, isDown = true, isEnd = false))
    }

    @Test
    fun touchesBeforeAnyWakeAreNotSwallowed() {
        assertFalse(TapGuard(800).onTouch(5, isDown = true, isEnd = false))
    }
}

class MotionDetectorTest {
    private val w = 160
    private val h = 120

    private fun frame(level: Int, block: Pair<Int, Int>? = null, blockLevel: Int = 0): ByteArray {
        val out = ByteArray(w * h) { level.toByte() }
        if (block != null) {
            for (y in block.second until block.second + 40) {
                for (x in block.first until block.first + 40) out[y * w + x] = blockLevel.toByte()
            }
        }
        return out
    }

    @Test
    fun aStillSceneIsNotMotion() {
        val d = MotionDetector()
        assertFalse(d.feed(frame(120), w, h).motion)
        assertFalse(d.feed(frame(120), w, h).motion)
    }

    @Test
    fun somethingMovingThroughTheSceneIsMotion() {
        val d = MotionDetector()
        d.feed(frame(120), w, h)
        val r = d.feed(frame(120, block = 40 to 30, blockLevel = 30), w, h)
        assertTrue(r.motion)
        assertTrue(r.changedCells >= 3)
    }

    @Test
    fun theWholePictureBrighteningEvenlyIsNotMotion() {
        val d = MotionDetector()
        d.feed(frame(100), w, h)
        assertFalse(d.feed(frame(135), w, h).motion)
    }

    @Test
    fun aDarkRoomNeverCountsEvenWithNoise() {
        val d = MotionDetector()
        d.feed(frame(4), w, h)
        val r = d.feed(frame(4, block = 40 to 30, blockLevel = 40), w, h)
        assertTrue(r.dark)
        assertFalse(r.motion)
    }

    @Test
    fun theFirstFrameAfterAResetIsNotMotion() {
        val d = MotionDetector()
        d.feed(frame(120), w, h)
        d.reset()
        assertFalse(d.feed(frame(120, block = 40 to 30, blockLevel = 30), w, h).motion)
    }
}

class BumpDetectorTest {
    @Test
    fun aRestingTabletIsQuietAndAKnockIsABump() {
        val d = BumpDetector()
        var t = 0L
        repeat(60) { assertFalse(d.feed(0.1f, 9.7f, 1.2f, t)); t += 20 }
        assertTrue(d.feed(0.1f, 12.5f, 1.2f, t))
    }

    @Test
    fun anUpsideDownTabletIsQuietAndAKnockIsABump() {
        val d = BumpDetector()
        var t = 0L
        repeat(60) { assertFalse(d.feed(0.1f, -9.7f, 1.2f, t)); t += 20 }
        assertTrue(d.feed(0.1f, -12.5f, 1.2f, t))
    }

    @Test
    fun oneKnockCountsOnce() {
        val d = BumpDetector()
        var t = 0L
        repeat(60) { d.feed(0f, 9.8f, 0f, t); t += 20 }
        assertTrue(d.feed(0f, 13f, 0f, t))
        assertFalse(d.feed(0f, 6f, 0f, t + 20))
        assertFalse(d.feed(0f, 13f, 0f, t + 400))
    }

    @Test
    fun slowTiltingIsNotABump() {
        val d = BumpDetector()
        var t = 0L
        var y = 9.8f
        repeat(200) {
            assertFalse(d.feed(0f, y, 0f, t))
            y -= 0.01f
            t += 20
        }
    }
}

class CameraWatchdogTest {
    @Test
    fun aHealthyCameraIsLeftAlone() {
        val dog = CameraWatchdog(now = 0)
        var t = 0L
        repeat(100) {
            t += 2000
            dog.onFrame(t)
            assertEquals(Dog.NONE, dog.tick(t + 1000))
        }
    }

    @Test
    fun aStalledCameraClimbsTheThreeSteps() {
        val dog = CameraWatchdog(stallMs = 20_000, retryMs = 30_000, now = 0)
        assertEquals(Dog.NONE, dog.tick(19_000))
        assertEquals(Dog.RESTART_CAMERA, dog.tick(20_000))
        dog.onCameraRestarted(20_000)
        assertEquals(Dog.NONE, dog.tick(39_000))
        assertEquals(Dog.NONE, dog.tick(45_000))
        assertEquals(Dog.RESTART_APP, dog.tick(50_000))
        assertEquals(2, dog.stage)
    }

    @Test
    fun afterAnAppRestartTheNextStepAsksRoot() {
        // The app came back with stage 2 saved from before it was killed.
        val dog = CameraWatchdog(stallMs = 20_000, retryMs = 30_000, startStage = 2, now = 0)
        assertEquals(Dog.NONE, dog.tick(25_000))
        assertEquals(Dog.ASK_ROOT, dog.tick(30_000))
        assertEquals(3, dog.stage)
    }

    @Test
    fun afterAskingRootItWaitsALongTimeBeforeStartingOver() {
        val dog = CameraWatchdog(stallMs = 20_000, retryMs = 30_000, giveUpMs = 15 * MIN, startStage = 3, now = 0)
        assertEquals(Dog.NONE, dog.tick(5 * MIN))
        assertEquals(Dog.RESTART_CAMERA, dog.tick(15 * MIN))
    }

    @Test
    fun aFrameAtAnyPointResetsEverything() {
        val dog = CameraWatchdog(now = 0)
        dog.tick(20_000)
        assertTrue(dog.onFrame(21_000))
        assertEquals(0, dog.stage)
        assertFalse(dog.onFrame(23_000))
        assertEquals(Dog.NONE, dog.tick(30_000))
    }
}

class BrightnessCurveTest {
    private val curve = BrightnessCurve(floatArrayOf(0f, 50f, 100f, 1000f, 10000f), floatArrayOf(10f, 40f, 60f, 150f, 255f))
    private fun point(lux: Float, level: Int) = BrightnessCurve.Point(lux, level)

    @Test
    fun nothingTaughtLeavesAndroidAlone() {
        assertEquals(null, curve.levelAt(91f, emptyList()))
    }

    @Test
    fun aCorrectionHoldsInTheSameLightAndInBrighterLight() {
        val taught = listOf(point(91f, 255))
        assertEquals(255, curve.levelAt(91f, taught))
        assertEquals(255, curve.levelAt(5000f, taught))
    }

    @Test
    fun darkerLightDimsGraduallyNotInOneStep() {
        val taught = listOf(point(91f, 255))
        val half = curve.levelAt(50f, taught)!!
        // Half the light gives about half the level, far above the built-in 40.
        assertTrue(half in 120..160)
        assertTrue(curve.levelAt(10f, taught)!! < half)
        assertTrue(curve.levelAt(0f, taught)!! <= 10)
    }

    @Test
    fun aDimmingCorrectionPullsBrighterLightDownNoFurtherThanItself() {
        val taught = listOf(point(1000f, 30))
        assertEquals(30, curve.levelAt(1000f, taught))
        assertTrue(curve.levelAt(100f, taught)!! <= 30)
        assertTrue(curve.levelAt(10000f, taught)!! >= 30)
    }

    @Test
    fun twoCorrectionsBothHold() {
        val taught = listOf(point(91f, 255), point(5f, 20))
        assertEquals(20, curve.levelAt(5f, taught))
        assertEquals(255, curve.levelAt(91f, taught))
    }

    @Test
    fun rememberingReplacesTheSameLightAndWhatItContradicts() {
        var taught = BrightnessCurve.remember(emptyList(), point(91f, 255))
        taught = BrightnessCurve.remember(taught, point(100f, 200))
        assertEquals(listOf(point(100f, 200)), taught)
        taught = BrightnessCurve.remember(taught, point(5f, 20))
        assertEquals(2, taught.size)
        // Brighter than this in a darker room no longer makes sense.
        taught = BrightnessCurve.remember(taught, point(400f, 100))
        assertEquals(listOf(point(5f, 20), point(400f, 100)), taught)
    }
}

