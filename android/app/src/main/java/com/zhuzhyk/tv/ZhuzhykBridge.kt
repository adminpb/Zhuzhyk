package com.zhuzhyk.tv

import android.os.Build
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject

/**
 * window.ZhuzhykNative. Methods run on a WebView binder thread, so anything touching
 * Android services is posted to the UI thread by the activity.
 */
class ZhuzhykBridge(private val activity: MainActivity) {

    @JavascriptInterface
    fun getConfig(): String = activity.prefs.toJson()

    @JavascriptInterface
    fun getDeviceInfo(): String {
        val am = activity.getSystemService(android.app.ActivityManager::class.java)
        val mem = android.app.ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
        val webview = WebView.getCurrentWebViewPackage()?.versionName ?: "unknown"
        return JSONObject()
            .put("model", "${Build.MANUFACTURER} ${Build.MODEL}")
            .put("sdk", Build.VERSION.SDK_INT)
            .put("webview", webview)
            .put("ramMb", mem.totalMem / (1024 * 1024))
            .put("abi", Build.SUPPORTED_ABIS.firstOrNull() ?: "")
            .put("appVersion", BuildConfig.VERSION_NAME)
            .toString()
    }

    @JavascriptInterface
    fun speak(text: String, lang: String, id: String) = activity.runOnUiThread {
        if (!activity.isPausedNow || activity.music.on) {   // no talking from the background, except over his music
            activity.recorder.cancelHandsFree()
            activity.tts.speak(text, lang, id)
        }
    }

    @JavascriptInterface
    fun stopSpeaking() = activity.runOnUiThread { activity.tts.stop() }

    @JavascriptInterface
    fun listen(lang: String) = activity.runOnUiThread { activity.startListening(lang) }

    /** Hands-free: "follow" (the answer window after a question) or "wake" (asleep, waits for a voice). */
    @JavascriptInterface
    fun listenMode(lang: String, mode: String) = activity.runOnUiThread { activity.startListening(lang, mode) }

    @JavascriptInterface
    fun stopListening() = activity.runOnUiThread { activity.stopListening() }

    @JavascriptInterface
    fun adjustVolume(direction: Int) = activity.runOnUiThread { activity.adjustVolume(direction) }

    @JavascriptInterface
    fun setVolume(level: Int) = activity.runOnUiThread { activity.setVolume(level) }

    // ---- music in the TV's YouTube app (MusicRemote)

    @JavascriptInterface
    fun playMusic(videoId: String) = activity.runOnUiThread {
        if (!activity.music.open(videoId)) activity.emit("music.failed", JSONObject().put("id", videoId))
    }

    /** "play" or "pause". */
    @JavascriptInterface
    fun musicKey(name: String) = activity.runOnUiThread { activity.music.key(name) }

    @JavascriptInterface
    fun musicActive(): Boolean = activity.music.active()

    /** "dance" or "listen", over YouTube; the overlay goes away when the music ends. */
    @JavascriptInterface
    fun dance(mode: String, festive: Boolean) = activity.runOnUiThread { activity.music.dance(mode, festive) }

    /** The song's tempo, and how long ago its last beat was. */
    @JavascriptInterface
    fun danceBeat(bpm: Double, ageMs: Int, calm: Boolean) = activity.runOnUiThread { activity.music.beat(bpm, ageMs, calm) }

    @JavascriptInterface
    fun endMusic(front: Boolean) = activity.runOnUiThread { activity.endMusic(front) }

    /** The alarm clock's backup: tvEpochMs on the TV's own clock (JS numbers arrive as Double). */
    @JavascriptInterface
    fun scheduleAlarm(tvEpochMs: Double, trustedAt: Double) = activity.runOnUiThread {
        activity.scheduleAlarm(tvEpochMs.toLong(), trustedAt.toLong())
    }

    @JavascriptInterface
    fun cancelAlarm() = activity.runOnUiThread { activity.cancelAlarm() }

    /** The alarm (trusted epoch ms) that started or raised the app, as a string ("0" when none); taken once. */
    @JavascriptInterface
    fun takePendingAlarm(): String = activity.takePendingAlarm().toString()

    @JavascriptInterface
    fun changeSpeechRate(delta: Float) = activity.runOnUiThread { activity.changeSpeechRate(delta) }

    @JavascriptInterface
    fun openSettings() = activity.runOnUiThread { activity.openSettings() }

    // ---- version & self-update (UpdateChecker)

    /** The app's version from the repo's VERSION file, e.g. "1.0.0" (shown as v.1.0.0 in the corner). */
    @JavascriptInterface
    fun appVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun appVersionCode(): Int = BuildConfig.VERSION_CODE

    /** The version this start is the first run of after an update, once; "" otherwise. */
    @JavascriptInterface
    fun takeJustUpdated(): String = activity.updater.takeJustUpdated()

    /** A downloaded, verified update waiting to be installed, as JSON; "" when none. */
    @JavascriptInterface
    fun pendingUpdate(): String = activity.updater.pendingJson()

    /** The page got update.ready and will call installUpdate() at a good moment. */
    @JavascriptInterface
    fun ackUpdate() = activity.runOnUiThread { activity.updater.ack() }

    /** Opens the system installer for the waiting update (the user confirms on screen). */
    @JavascriptInterface
    fun installUpdate() = activity.runOnUiThread { activity.updater.install() }

    @JavascriptInterface
    fun checkAfterWake() = activity.runOnUiThread { activity.updater.onWake() }

    @JavascriptInterface
    fun checkUpdate() = activity.runOnUiThread { activity.updater.checkNow() }

    /** May the app install updates (the TV's «Невідомі джерела» switch for Жужик)? */
    @JavascriptInterface
    fun canInstallUpdates(): Boolean = activity.packageManager.canRequestPackageInstalls()

    @JavascriptInterface
    fun log(level: String, msg: String) {
        when (level.lowercase()) {
            "error" -> Log.e(TAG, msg)
            "warn" -> Log.w(TAG, msg)
            "debug" -> Log.d(TAG, msg)
            else -> Log.i(TAG, msg)
        }
    }

    private companion object {
        const val TAG = "ZHUZHYK-JS"
    }
}
