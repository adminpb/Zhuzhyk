package com.shushyk.tv

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.PlaybackParams
import android.os.SystemClock
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.DataInputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * SHUSHYK's own voice: the PC generates it (ElevenLabs) and streams it here while it is being made
 * (POST /api/speak, frame format in backend/app/tts.py). Playback starts with the first fifth of a second,
 * letter timings go to the page for the lips. When the PC has no voice for us, [fallback] speaks instead.
 */
class CloudVoice(
    private val prefs: Prefs,
    private val emit: (String, JSONObject) -> Unit,
    private val speed: () -> Float,
    private val fallback: (text: String, lang: String, id: String) -> Unit,
) {
    private val gen = AtomicInteger()
    private val lock = Any()
    @Volatile private var track: AudioTrack? = null
    @Volatile private var conn: HttpURLConnection? = null
    @Volatile private var speakingId: String? = null
    @Volatile private var downUntil = 0L     // the PC said "no voice": use the TV's own voice for a while

    val isSpeaking: Boolean get() = speakingId != null

    fun speak(text: String, lang: String, id: String) {
        stop(silent = true)
        if (!prefs.isConfigured || SystemClock.elapsedRealtime() < downUntil) {
            fallback(text, lang, id)
            return
        }
        val my = gen.incrementAndGet()
        speakingId = id
        Thread({ run(my, text, lang, id) }, "shushyk-voice").start()
    }

    /** Cut him short. [silent]: a new phrase replaces this one, so no "done" for the old one. */
    fun stop(silent: Boolean = false) {
        gen.incrementAndGet()
        val id = speakingId
        speakingId = null
        conn?.let { c -> Thread { runCatching { c.disconnect() } }.start() }
        conn = null
        releaseTrack()
        if (id != null && !silent) emit("tts.done", JSONObject().put("id", id).put("interrupted", true))
    }

    private fun alive(my: Int) = my == gen.get()

    /** Network side: reads the stream as fast as it comes. Letter timings go to the page at once,
     *  audio goes to [play] through a queue, so a full speaker buffer never holds up the timings. */
    private fun run(my: Int, text: String, lang: String, id: String) {
        val t0 = SystemClock.elapsedRealtime()
        val queue = LinkedBlockingQueue<ByteArray>()
        var writer: Thread? = null
        var odd: Byte? = null
        try {
            val c = URL("${prefs.httpUrl}/api/speak").openConnection() as HttpURLConnection
            conn = c
            c.requestMethod = "POST"
            c.connectTimeout = 3000
            c.readTimeout = 10000
            c.doOutput = true
            c.setRequestProperty("Authorization", "Bearer ${prefs.token}")
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            val body = JSONObject().put("text", text).put("lang", lang).put("speed", speed().toDouble())
            c.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = c.responseCode
            if (!alive(my)) return
            if (code != 200) {
                Log.i(TAG, "PC voice HTTP $code: TV voice instead")
                if (code == 503 || code == 404) downUntil = SystemClock.elapsedRealtime() + DOWN_MS
                return handOver(my, text, lang, id)
            }
            val pitch = c.getHeaderField("X-Shushyk-Pitch")?.toFloatOrNull()?.coerceIn(0.8f, 1.4f) ?: 1f
            val input = DataInputStream(BufferedInputStream(c.inputStream, 16 * 1024))
            loop@ while (alive(my)) {
                val kind = input.read()
                if (kind < 0) break
                val len = input.readInt()
                if (len < 0 || len > 4_000_000) break
                val payload = ByteArray(len)
                input.readFully(payload)
                if (!alive(my)) return
                when (kind.toChar()) {
                    'F' -> {
                        if (writer != null) continue@loop
                        val rate = JSONObject(String(payload, Charsets.UTF_8)).optInt("rate", 24000)
                        val nt = makeTrack(rate) ?: return handOver(my, text, lang, id)
                        if (pitch != 1f) runCatching {
                            // higher and cuter, same tempo: the letter timings for the lips stay true
                            nt.playbackParams = PlaybackParams().setPitch(pitch).setSpeed(1f)
                        }.onFailure { Log.w(TAG, "pitch not supported: $it") }
                        synchronized(lock) { if (alive(my)) track = nt else { nt.release(); return } }
                        writer = Thread({ play(my, nt, rate, queue, text, lang, id, t0) }, "shushyk-voice-out")
                            .also { it.start() }
                    }
                    'A' -> {
                        if (writer == null) continue@loop
                        var data = payload
                        odd?.let { data = byteArrayOf(it) + data; odd = null }
                        if (data.size % 2 == 1) { odd = data.last(); data = data.copyOf(data.size - 1) }
                        if (data.isNotEmpty()) queue.put(data)
                    }
                    'T' -> {
                        val j = JSONObject(String(payload, Charsets.UTF_8))
                        emit("tts.align", JSONObject().put("id", id).put("c", j.optString("c"))
                            .put("s", j.optJSONArray("s") ?: JSONArray()).put("e", j.optJSONArray("e") ?: JSONArray()))
                    }
                    'Z' -> break@loop
                }
            }
        } catch (e: Exception) {
            if (!alive(my)) return
            Log.w(TAG, "PC voice stream ended early: $e")
        } finally {
            queue.put(EOS)       // the speaker side plays what arrived, or hands over if nothing did
        }
        if (writer == null && alive(my)) handOver(my, text, lang, id)
    }

    /** Speaker side: a fifth of a second in the buffer, then play; waits for the last word to be heard. */
    private fun play(my: Int, t: AudioTrack, rate: Int, queue: LinkedBlockingQueue<ByteArray>,
                     text: String, lang: String, id: String, t0: Long) {
        var frames = 0L
        var played = false
        val pre = java.io.ByteArrayOutputStream()
        try {
            while (alive(my)) {
                val d = queue.poll(200, TimeUnit.MILLISECONDS) ?: continue
                if (d === EOS) break
                if (played) { frames += write(my, t, d) / 2; continue }
                pre.write(d)
                if (pre.size() >= rate * 2 * PREBUFFER_MS / 1000) {
                    frames += write(my, t, pre.toByteArray()) / 2
                    pre.reset()
                    played = start(my, t, id, t0) ?: return
                }
            }
            if (!alive(my)) return
            if (pre.size() > 0) frames += write(my, t, pre.toByteArray()) / 2
            if (!played) {
                if (frames == 0L) return handOver(my, text, lang, id)
                played = start(my, t, id, t0) ?: return
            }
            val deadline = SystemClock.elapsedRealtime() + frames * 1000 / rate + 2500
            while (alive(my) && SystemClock.elapsedRealtime() < deadline) {
                val pos = runCatching { t.playbackHeadPosition.toLong() and 0xffffffffL }.getOrDefault(frames)
                if (pos >= frames) break
                Thread.sleep(30)
            }
        } catch (e: Exception) {
            if (!alive(my)) return
            Log.w(TAG, "speaker side failed: $e")
            if (!played) return handOver(my, text, lang, id)
        }
        if (alive(my)) finish(my, id)
    }

    /** Starts the speaker; null when this phrase was cancelled meanwhile. */
    private fun start(my: Int, t: AudioTrack, id: String, t0: Long): Boolean? {
        if (!alive(my)) return null
        runCatching { t.play() }.onFailure { return null }
        Log.i(TAG, "voice starts after ${SystemClock.elapsedRealtime() - t0} ms")
        emit("tts.start", JSONObject().put("id", id).put("cloud", true))
        return true
    }

    private fun write(my: Int, t: AudioTrack, data: ByteArray): Int {
        var off = 0
        while (off < data.size && alive(my)) {
            val n = try { t.write(data, off, data.size - off) } catch (e: IllegalStateException) { return off }
            if (n <= 0) return off
            off += n
        }
        return off
    }

    private fun finish(my: Int, id: String) {
        synchronized(lock) { if (!alive(my)) return }
        releaseTrack()
        speakingId = null
        emit("tts.done", JSONObject().put("id", id))
    }

    private fun handOver(my: Int, text: String, lang: String, id: String) {
        if (!alive(my)) return
        releaseTrack()
        speakingId = null
        fallback(text, lang, id)
    }

    private fun releaseTrack() {
        val t = synchronized(lock) { track.also { track = null } } ?: return
        runCatching { t.pause(); t.flush() }
        runCatching { t.release() }
    }

    private fun makeTrack(rate: Int): AudioTrack? = try {
        val min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
        AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
            )
            .setAudioFormat(
                AudioFormat.Builder().setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build()
            )
            .setBufferSizeInBytes(maxOf(min, rate * 2 / 2))   // half a second of slack against Wi-Fi hiccups
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()
    } catch (e: Exception) {
        Log.w(TAG, "AudioTrack failed: $e")
        null
    }

    private companion object {
        const val TAG = "SHUSHYK-VOICE"
        const val PREBUFFER_MS = 200
        const val DOWN_MS = 60_000L
        val EOS = ByteArray(0)
    }
}
