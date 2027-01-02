package com.zhuzhyk.tv

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import org.json.JSONObject

class MainActivity : Activity() {
    lateinit var prefs: Prefs
        private set
    lateinit var tts: SpeechOut
        private set
    lateinit var speech: SpeechController
    lateinit var recorder: VoiceRecorder
    /** Self-update from GitHub releases through the PC (UpdateChecker). */
    lateinit var updater: UpdateChecker
        private set
    /** Songs in the TV's YouTube app (MusicRemote). */
    lateinit var music: MusicRemote
        private set
    /** PC speech recognition failed: use Google for a minute, then try the PC again. */
    @Volatile private var pcSttDownUntil = 0L
    private val pcSttDown: Boolean get() = SystemClock.elapsedRealtime() < pcSttDownUntil
    @Volatile var isPausedNow = false
        private set
    @Volatile private var destroyed = false
    private val ui = Handler(Looper.getMainLooper())
    private var pendingListenMode = "push"

    private lateinit var webView: WebView
    private var pendingListenLang: String? = null
    private var returningFromSettings = false
    private var checkAfterSettings = false
    private var loadedFromPc: Boolean? = null
    @Volatile private var currentUiUrl: String = LOCAL_UI
    /** The alarm (trusted epoch ms) that started or raised the app, until the page takes it. */
    @Volatile private var pendingAlarmAt = 0L

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        applyDevExtras(intent)
        takeAlarmExtra(intent)   // the page asks for it once it has loaded (takePendingAlarm)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.setBackgroundDrawableResource(R.color.zhuzhyk_bg)
        hideSystemUi()

        music = MusicRemote(this)
        tts = SpeechOut(this, prefs, ::emit)
        speech = SpeechController(this, ::emit)
        recorder = VoiceRecorder(prefs, ::emit) {
            if (!pcSttDown) Log.w(TAG, "PC speech recognition unavailable: Google for the next minute")
            pcSttDownUntil = SystemClock.elapsedRealtime() + PC_RETRY_MS
        }

        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        webView = object : WebView(this) {
            // Behind his music in YouTube the page must not count as hidden: WebView stops the timers of a hidden page,
            // and then no song goes on after a talk. Nothing is drawn there anyway.
            override fun onWindowVisibilityChanged(visibility: Int) {
                if (visibility == View.VISIBLE || !this@MainActivity::music.isInitialized || !music.on) super.onWindowVisibilityChanged(visibility)
            }
        }.apply {
            setBackgroundColor(Color.parseColor("#0B1426"))
            isFocusable = true
            isFocusableInTouchMode = true
            setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)   // it works on behind YouTube
            // no LAYER_TYPE_HARDWARE: an extra offscreen copy of every frame costs the Mali-470 fill rate
        }
        setContentView(webView)

        // http, not https: the page talks to the PC over ws:// on the LAN, which an https page may not do
        val assetLoader = WebViewAssetLoader.Builder()
            .setHttpAllowed(true)
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        webView.webViewClient = object : WebViewClientCompat() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                assetLoader.shouldInterceptRequest(request.url)

            // the bridge (token, microphone) belongs to ZHUZHYK's own page: no navigating anywhere else
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val ok = request.url.host == Uri.parse(currentUiUrl).host
                if (!ok) Log.w(TAG, "blocked navigation to ${request.url.host}")
                return !ok
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                val line = TOKEN_RE.replace("${m.message()} (${m.sourceId()}:${m.lineNumber()})", "token=***")
                when (m.messageLevel()) {
                    ConsoleMessage.MessageLevel.ERROR -> Log.e(JS_TAG, line)
                    ConsoleMessage.MessageLevel.WARNING -> Log.w(JS_TAG, line)
                    else -> Log.i(JS_TAG, line)
                }
                return true
            }
        }
        updater = UpdateChecker(this, prefs, ::emit).also { it.start() }   // before the page can ask it
        webView.addJavascriptInterface(ZhuzhykBridge(this), "ZhuzhykNative")
        loadUi()

        if (!prefs.isConfigured) openSettings()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (takeAlarmExtra(intent)) emit("alarm.ring", JSONObject().put("at", pendingAlarmAt))
        if (applyDevExtras(intent)) {
            if (loadedFromPc != prefs.uiFromPc) loadUi() else webView.reload()
        }
    }

    /**
     * Debug builds only: configure from adb instead of typing on the remote, e.g.
     * adb shell am start -n com.zhuzhyk.tv/.MainActivity --es token XXX --es host 192.168.1.50 --ei port 8000 --ez uiFromPc true
     */
    private fun applyDevExtras(intent: Intent?): Boolean {
        if (!BuildConfig.DEBUG || intent == null) return false
        var changed = false
        intent.getStringExtra("host")?.let { prefs.host = it; changed = true }
        if (intent.hasExtra("port")) { prefs.port = intent.getIntExtra("port", Prefs.DEFAULT_PORT); changed = true }
        intent.getStringExtra("token")?.let { prefs.token = it; changed = true }
        intent.getStringExtra("language")?.let { prefs.language = it; changed = true }
        intent.getStringExtra("quality")?.let { prefs.quality = it; changed = true }
        if (intent.hasExtra("debug")) { prefs.debug = intent.getBooleanExtra("debug", false); changed = true }
        intent.getStringExtra("mic")?.let { prefs.micMode = it; changed = true }
        if (intent.hasExtra("uiFromPc")) { prefs.uiFromPc = intent.getBooleanExtra("uiFromPc", false); changed = true }
        if (changed) Log.i(TAG, "config updated from intent extras")
        return changed
    }

    private fun loadUi() {
        val fromPc = prefs.uiFromPc
        loadedFromPc = fromPc
        val url = if (fromPc) "${prefs.httpUrl}/index.html?native=1" else LOCAL_UI
        currentUiUrl = url
        Log.i(TAG, "loading UI from $url")
        webView.loadUrl(url)
    }

    @Suppress("DEPRECATION")
    fun openSettings() {
        returningFromSettings = true
        startActivityForResult(Intent(this, SettingsActivity::class.java), REQ_SETTINGS)
    }

    @Deprecated("Activity result callback")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_SETTINGS) checkAfterSettings = resultCode == RESULT_OK
    }

    fun startListening(lang: String, mode: String = "push") {
        if (isPausedNow) return
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            if (mode != "push") return   // never pop a permission dialog while he sleeps
            pendingListenLang = lang
            pendingListenMode = mode
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_AUDIO)
            return
        }
        if (tts.isSpeaking) {
            // cut ZHUZHYK short, and give the TV speaker a moment so the mic does not hear his last word
            tts.stop()
            ui.postDelayed({ listenNow(lang, mode) }, MIC_AFTER_TTS_MS)
        } else listenNow(lang, mode)
    }

    private fun listenNow(lang: String, mode: String) {
        if (isPausedNow) return
        val m = VoiceRecorder.Mode.of(mode)
        when {
            prefs.micMode == "pc_stt" && !pcSttDown -> recorder.listen(lang, m)
            m == VoiceRecorder.Mode.PUSH -> speech.listen(lang)
            // the Google recognizer beeps and times out: no hands-free listening with it
            else -> emit("stt.end", JSONObject().put("mode", mode).put("unsupported", true))
        }
    }

    /** ZHUZHYK was asked to be louder or quieter: the TV's own volume, two steps, with the system volume bar. */
    fun adjustVolume(direction: Int) {
        val am = getSystemService(android.media.AudioManager::class.java) ?: return
        val dir = if (direction > 0) android.media.AudioManager.ADJUST_RAISE else android.media.AudioManager.ADJUST_LOWER
        repeat(2) { am.adjustStreamVolume(android.media.AudioManager.STREAM_MUSIC, dir, if (it == 1) android.media.AudioManager.FLAG_SHOW_UI else 0) }
        Log.i(TAG, "volume ${if (direction > 0) "up" else "down"} -> ${am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC)}")
    }

    /** The alarm rings: the TV volume to an exact level (15 of 100 on this TV), with the system volume bar. */
    fun setVolume(level: Int) {
        val am = getSystemService(android.media.AudioManager::class.java) ?: return
        val stream = android.media.AudioManager.STREAM_MUSIC
        val v = level.coerceIn(0, am.getStreamMaxVolume(stream))
        am.setStreamVolume(stream, v, android.media.AudioManager.FLAG_SHOW_UI)
        Log.i(TAG, "volume set -> ${am.getStreamVolume(stream)} (asked $level)")
    }

    // ---- the alarm clock's backup: if the page is paused or the app is in the background at the time,
    // AlarmManager starts / raises this activity with extra "alarm" and the page rings (alarm.ring).

    private fun alarmIntent(at: Long): PendingIntent {
        val i = Intent(this, MainActivity::class.java)
            .setAction(ACTION_ALARM)
            .putExtra(EXTRA_ALARM, at)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(this, REQ_ALARM, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    /** tvEpochMs: the alarm on the TV's own clock; the extra carries the trusted time it stands for. */
    fun scheduleAlarm(tvEpochMs: Long, trustedAt: Long) {
        val am = getSystemService(AlarmManager::class.java) ?: return
        val pi = alarmIntent(trustedAt)
        val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
        try {
            if (exact) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, tvEpochMs, pi)
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, tvEpochMs, pi)
            Log.i(TAG, "alarm scheduled in ${(tvEpochMs - System.currentTimeMillis()) / 1000} s${if (exact) "" else " (inexact)"}")
        } catch (e: SecurityException) {
            Log.w(TAG, "alarm not scheduled: ${e.message}")
        }
    }

    fun cancelAlarm() {
        val am = getSystemService(AlarmManager::class.java) ?: return
        am.cancel(alarmIntent(0))   // matches by intent (action, component), not by extras
    }

    /** The page loaded (or got alarm.ring): the alarm that raised the app, once; 0 when none. */
    fun takePendingAlarm(): Long { val v = pendingAlarmAt; pendingAlarmAt = 0L; return v }

    private val screenFlagsOff = Runnable { setTurnScreenOn(false); setShowWhenLocked(false) }

    private fun takeAlarmExtra(intent: Intent?): Boolean {
        val at = intent?.getLongExtra(EXTRA_ALARM, 0L) ?: 0L
        if (at <= 0L) return false
        intent?.removeExtra(EXTRA_ALARM)   // a recreated activity must not ring it again
        pendingAlarmAt = at
        Log.i(TAG, "started by the alarm")
        // wake the screen and show over the lock screen (the TV may be dimmed or in standby)
        // (only for a minute: left on, the activity would switch the screen back on whenever the TV tries to sleep)
        setTurnScreenOn(true)
        setShowWhenLocked(true)
        ui.removeCallbacks(screenFlagsOff)
        ui.postDelayed(screenFlagsOff, 60_000L)
        return true
    }

    fun changeSpeechRate(delta: Float) {
        prefs.speechRate = prefs.speechRate + delta
        Log.i(TAG, "speech rate -> ${prefs.speechRate}")
    }

    fun stopListening() {
        recorder.stop()
        speech.stop()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQ_AUDIO) return
        val lang = pendingListenLang
        pendingListenLang = null
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED && lang != null) {
            listenNow(lang, pendingListenMode)
        } else {
            emit("stt.error", JSONObject().put("code", 9).put("message", "no microphone permission"))
            emit("stt.end", JSONObject())
        }
    }

    /** Native → JS event. Safe to call from any thread. */
    fun emit(type: String, payload: JSONObject) {
        val js = "window.zhuzhykNative && window.zhuzhykNative(${JSONObject.quote(type)}, ${payload})"
        runOnUiThread {
            if (!destroyed && ::webView.isInitialized) webView.evaluateJavascript(js, null)
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_MENU || event.keyCode == KeyEvent.KEYCODE_SETTINGS) {
            if (event.action == KeyEvent.ACTION_UP) openSettings()
            return true
        }
        // The remote's microphone/search button: talk to ZHUZHYK instead of opening Google Assistant.
        if (event.keyCode in VOICE_KEYS) {
            Log.i(TAG, "voice key ${event.keyCode} action ${event.action}")
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) emit("remote.voice", JSONObject())
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    override fun onResume() {
        super.onResume()
        isPausedNow = false
        hideSystemUi()
        webView.onResume()
        webView.resumeTimers()
        if (returningFromSettings) {
            returningFromSettings = false
            if (loadedFromPc != prefs.uiFromPc) loadUi() else emit("config.changed", JSONObject())
        }
        if (music.returned()) emit("music.returned", JSONObject())
        emit("lifecycle", JSONObject().put("state", "resume"))
        if (::updater.isInitialized) {
            updater.onResume()
            // Activity results precede onResume. Do not send feedback to a paused WebView.
            if (checkAfterSettings) {
                checkAfterSettings = false
                updater.checkNow()
            }
        }
    }

    override fun onPause() {
        isPausedNow = true
        if (music.on) {   // YouTube took the screen because he opened it: the page goes on listening for his name
            super.onPause()
            return
        }
        fallAsleep()
        super.onPause()
    }

    private fun fallAsleep() {
        emit("lifecycle", JSONObject().put("state", "pause"))
        tts.stop()
        recorder.cancel()   // never upload half a sentence (and answer it) while the TV is in standby
        speech.stop()
        webView.onPause()
    }

    /** The music is over. Without [front] the TV shows something else by now: the page sleeps as after any onPause. */
    fun endMusic(front: Boolean) {
        val was = music.on
        music.end(front)
        if (was && !front && isPausedNow) fallAsleep()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemUi()
    }

    @Suppress("DEPRECATION")
    private fun hideSystemUi() {
        window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_FULLSCREEN
            or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION)
    }

    override fun onDestroy() {
        destroyed = true
        music.end(front = false)
        ui.removeCallbacksAndMessages(null)
        speech.release()
        recorder.release()
        tts.shutdown()
        if (::updater.isInitialized) updater.stop()
        webView.removeJavascriptInterface("ZhuzhykNative")
        (webView.parent as? android.view.ViewGroup)?.removeView(webView)
        webView.destroy()
        super.onDestroy()
    }

    private companion object {
        const val TAG = "ZHUZHYK"
        const val JS_TAG = "ZHUZHYK-JS"
        const val REQ_AUDIO = 501
        const val REQ_ALARM = 502
        const val REQ_SETTINGS = 503
        const val ACTION_ALARM = "com.zhuzhyk.tv.ALARM"
        const val EXTRA_ALARM = "alarm"
        const val PC_RETRY_MS = 60_000L
        const val MIC_AFTER_TTS_MS = 250L
        val TOKEN_RE = Regex("token=[^&\\s\"']+")
        val VOICE_KEYS = setOf(KeyEvent.KEYCODE_SEARCH, KeyEvent.KEYCODE_VOICE_ASSIST, KeyEvent.KEYCODE_ASSIST)
        val LOCAL_UI: String = Uri.parse("http://appassets.androidplatform.net/assets/web/index.html?native=1").toString()
    }
}
