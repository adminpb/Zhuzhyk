package com.zhuzhyk.tv

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.util.Log
import android.view.KeyEvent

/**
 * Music in the TV's own YouTube app (the household's account, so its Premium counts): opens a song, presses the
 * media keys, comes back. While it plays Жужик is off the screen but his page stays alive to hear «Жужику, далі».
 * All methods: UI thread.
 */
class MusicRemote(private val activity: MainActivity) {
    /** YouTube is on the screen because we opened it: MainActivity must not put the page to sleep. */
    var on = false
        private set

    private val dancer = DanceOverlay(activity)
    private val audio = activity.getSystemService(AudioManager::class.java)

    fun open(videoId: String): Boolean {
        if (!ID_RE.matches(videoId)) return false
        val i = Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=$videoId"))
            .setPackage(YOUTUBE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val was = on
        on = true   // before startActivity: onPause comes right after it
        return try {
            activity.startActivity(i)
            if (!was) KeepAliveService.start(activity)
            Log.i(TAG, "playing $videoId")
            true
        } catch (e: ActivityNotFoundException) {
            on = was
            Log.w(TAG, "no YouTube on this TV")
            false
        }
    }

    fun key(name: String) {
        val code = when (name) {
            "play" -> KeyEvent.KEYCODE_MEDIA_PLAY
            "pause" -> KeyEvent.KEYCODE_MEDIA_PAUSE
            else -> return
        }
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
        Log.i(TAG, "key $name")
    }

    fun dance(mode: String, festive: Boolean) { if (on) dancer.show(mode == "listen", festive) }

    fun beat(bpm: Double, ageMs: Int, calm: Boolean) { if (on) dancer.beat(bpm, ageMs, calm) }

    fun active(): Boolean = audio.isMusicActive

    /** The music is over. [front]: Жужик comes back on the screen (otherwise the TV stays with what it shows). */
    fun end(front: Boolean) {
        if (!on) return
        on = false
        dancer.hide()
        KeepAliveService.stop(activity)
        if (front && activity.isPausedNow) {
            activity.startActivity(Intent(activity, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
        }
    }

    /** Somebody opened Жужик with the remote: YouTube is off the screen and silent. True when that ended the music. */
    fun returned(): Boolean {
        if (!on) return false
        end(front = false)
        return true
    }

    private companion object {
        const val TAG = "ZHUZHYK-MUSIC"
        const val YOUTUBE = "com.google.android.youtube.tv"
        val ID_RE = Regex("^[A-Za-z0-9_-]{11}$")
    }
}

/** Keeps the app in memory behind YouTube (this TV has 1.4 GB): nothing else happens here. */
class KeepAliveService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Музика", NotificationManager.IMPORTANCE_LOW))
        val n = Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle(getString(R.string.app_name)).setContentText("Слухаю крізь музику").build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        else startForeground(1, n)
        return START_NOT_STICKY
    }

    companion object {
        private const val CHANNEL = "music"
        fun start(c: Context) {
            runCatching { c.startForegroundService(Intent(c, KeepAliveService::class.java)) }
                .onFailure { Log.w("ZHUZHYK-MUSIC", "keep-alive refused: $it") }
        }
        fun stop(c: Context) { c.stopService(Intent(c, KeepAliveService::class.java)) }
    }
}
