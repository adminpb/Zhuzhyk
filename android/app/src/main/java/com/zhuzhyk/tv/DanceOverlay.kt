package com.zhuzhyk.tv

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import kotlin.concurrent.thread
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Жужик in the corner over YouTube, dancing to the song: frames drawn beforehand from his 3D model (tools/dance), so
 * that this TV can keep up. The hops and the tempo are made here, 60 times a second. All methods: UI thread.
 */
class DanceOverlay(private val context: Context) {
    private val wm = context.getSystemService(WindowManager::class.java)
    private var view: Dancer? = null

    fun show(listening: Boolean, festive: Boolean) {
        view?.let { it.listening = listening; return }
        if (!Settings.canDrawOverlays(context)) {
            Log.i(TAG, "no dancing: not allowed to draw over other apps")
            return
        }
        val m = context.resources.displayMetrics
        val h = (m.heightPixels * 0.36f).roundToInt()          // his cell; the window is taller by the hop
        val v = Dancer(context, h).also { it.listening = listening }
        val p = WindowManager.LayoutParams(h * CELL_W / CELL_H, (h * (1 + HOP)).roundToInt(),
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                or WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED, PixelFormat.TRANSLUCENT)
        p.gravity = Gravity.BOTTOM or Gravity.END
        p.x = m.widthPixels / 40; p.y = m.heightPixels / 40
        runCatching { wm.addView(v, p) }.onFailure { Log.w(TAG, "no dancing: $it"); return }
        view = v
        thread(name = "dance-frames") {     // a tenth of a second or two on this TV: not on the UI thread
            val o = BitmapFactory.Options().apply { inPreferredConfig = Bitmap.Config.HARDWARE; inScaled = false }
            val res = if (festive) R.drawable.dance_festive else R.drawable.dance_plain
            val sheet = runCatching { BitmapFactory.decodeResource(context.resources, res, o) }.getOrNull()
            v.post { if (view === v) v.sheet = sheet else sheet?.recycle() }
        }
    }

    fun beat(bpm: Double, ageMs: Int, calm: Boolean) { view?.beat(bpm, ageMs, calm) }

    fun hide() {
        val v = view ?: return
        view = null
        runCatching { wm.removeViewImmediate(v) }
        v.sheet?.recycle()
        v.sheet = null
    }

    private class Dancer(context: Context, private val cell: Int) : View(context) {
        var sheet: Bitmap? = null
            set(b) { field = b; invalidate() }
        var listening = false
            set(on) { field = on; invalidate() }
        private var bpm = 84.0       // before the ears know the song: a slow sway
        private var calm = true
        private var beats = 0.0      // his own clock, in beats; a whole number = both feet on the ground
        private var late = 0.0       // how far it is from the song, corrected little by little
        private var last = SystemClock.uptimeMillis()
        private var move = SWAY
        private var bar = -1
        private var bounce = 0f
        private var frames = 0
        private var worst = 0L
        private var logged = last
        private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
        private val from = Rect()
        private val to = RectF()

        fun beat(newBpm: Double, ageMs: Int, isCalm: Boolean) {
            if (newBpm !in 40.0..220.0) return
            bpm = newBpm; calm = isCalm
            val now = beats + (SystemClock.uptimeMillis() - last) / 60000.0 * bpm
            val song = ageMs / 60000.0 * bpm      // how far past the beat the song is
            val d = song - now
            late = d - Math.round(d)              // the nearest beat: -0.5..0.5
        }

        override fun onDraw(g: Canvas) {
            val now = SystemClock.uptimeMillis()
            val dt = (now - last).coerceAtMost(250)
            last = now
            measure(now, dt)
            val bitmap = sheet ?: return          // its arrival draws again
            val step = late * (dt / 400.0).coerceAtMost(1.0)
            late -= step
            beats += dt / 60000.0 * bpm + step
            val thisBar = floor(beats / 2).toInt()    // two beats: one lap of a move
            if (thisBar != bar) { bar = thisBar; move = nextMove() }

            val lap = beats / 2 - floor(beats / 2)
            val n = if (listening) LISTEN else move * LAP + (lap * LAP).toInt().coerceIn(0, LAP - 1)
            from.set(n % COLS * CELL_W, n / COLS * CELL_H, (n % COLS + 1) * CELL_W, (n / COLS + 1) * CELL_H)
            val want = if (listening) 0f else if (calm) 0.3f else 1f
            bounce += (want - bounce) * (dt / 300f).coerceAtMost(1f)
            val hop = abs(sin(beats * PI)).toFloat() * bounce
            val squash = 0.07f * (bounce - hop)       // lands on the beat, a little flatter
            g.save()
            g.translate(width / 2f, height - hop * cell * HOP)
            g.scale(1 + squash, 1 - squash)
            to.set(-width / 2f, -cell.toFloat(), width / 2f, 0f)
            g.drawBitmap(bitmap, from, to, paint)
            g.restore()
            postInvalidateOnAnimation()
        }

        /** Calm songs: only sways. Others: hands up, now and then a sway or a turn, never two turns in a row. */
        private fun nextMove(): Int = when {
            calm -> SWAY
            bar % 8 == 7 -> SPIN
            bar % 8 < 2 -> SWAY
            else -> PARTY
        }

        private fun measure(now: Long, dt: Long) {
            frames++; worst = maxOf(worst, dt)
            if (now - logged < 30000) return
            Log.i(TAG, "%.0f fps, longest gap %d ms, %.0f beats a minute%s".format(frames * 1000f / (now - logged), worst, bpm,
                if (calm) ", calm" else ""))
            frames = 0; worst = 0; logged = now
        }
    }

    private companion object {
        const val TAG = "ZHUZHYK-DANCE"
        const val HOP = 0.14f        // the highest hop, of his height
        // the sheet, as tools/dance/frames.js draws it: three laps of 16 frames, then one picture of him listening
        const val CELL_W = 256
        const val CELL_H = 320
        const val COLS = 8
        const val LAP = 16
        const val SWAY = 0
        const val PARTY = 1
        const val SPIN = 2
        const val LISTEN = 3 * LAP
    }
}
