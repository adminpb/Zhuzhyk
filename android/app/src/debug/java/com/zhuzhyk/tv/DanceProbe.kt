package com.zhuzhyk.tv

import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PixelFormat
import android.os.IBinder
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin

/** A trial: a picture of Жужик hops over whatever is on the screen, and logs how smoothly.
 *  adb shell am startservice -n <package>/com.zhuzhyk.tv.DanceProbe --ez on true --ef bpm 105 */
class DanceProbe : Service() {
    private var view: Dancer? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val wm = getSystemService(WindowManager::class.java)
        view?.let { wm.removeView(it); view = null }
        if (intent?.getBooleanExtra("on", false) != true) { stopSelf(); return START_NOT_STICKY }
        Log.i(TAG, "may draw over: ${Settings.canDrawOverlays(this)}")
        val v = Dancer(this, intent.getFloatExtra("bpm", 105f))
        val p = WindowManager.LayoutParams(SIZE, SIZE + HOP, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                or WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED, PixelFormat.TRANSLUCENT)
        p.gravity = Gravity.BOTTOM or Gravity.END
        p.x = 40; p.y = 30
        runCatching { wm.addView(v, p); view = v }.onFailure { Log.w(TAG, "refused: $it") }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        view?.let { getSystemService(WindowManager::class.java).removeView(it) }
        super.onDestroy()
    }

    private class Dancer(c: Context, private val bpm: Float) : View(c) {
        private val pic = BitmapFactory.decodeResource(resources, R.drawable.zhuzhyk_icon)
            .let { Bitmap.createScaledBitmap(it, SIZE * 7 / 10, SIZE * 7 / 10, true) }
        private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
        private val t0 = SystemClock.uptimeMillis()
        private var last = 0L
        private var since = 0L
        private var frames = 0
        private var worst = 0L

        override fun onDraw(g: Canvas) {
            val now = SystemClock.uptimeMillis()
            if (last > 0) worst = maxOf(worst, now - last)
            last = now
            if (since == 0L) since = now
            if (++frames > 1 && now - since >= 5000) {
                Log.i(TAG, "fps %.1f, longest gap %d ms".format(frames * 1000f / (now - since), worst))
                frames = 0; worst = 0; since = now
            }
            val beat = (now - t0) / 60000.0 * bpm
            val hop = abs(sin(beat * PI)).toFloat()
            g.save()
            g.translate(width / 2f + (sin(beat * PI / 2) * SIZE * 0.08).toFloat(), height.toFloat() - 6)
            g.rotate((sin(beat * PI / 2) * 9).toFloat())
            g.scale(1.06f - 0.06f * hop, 0.9f + 0.1f * hop)   // squashed on the beat
            g.drawBitmap(pic, -pic.width / 2f, -pic.height - hop * HOP * 0.8f, paint)
            g.restore()
            postInvalidateOnAnimation()
        }
    }

    private companion object {
        const val TAG = "ZHUZHYK-DANCE"
        const val SIZE = 300
        const val HOP = 70
    }
}
