package com.shushyk.tv

import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.SystemClock
import android.util.Log
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.sqrt

/**
 * "PC" speech input: records one utterance from the TV mic (energy VAD), posts it as WAV to the PC
 * (`/api/stt`), where Whisper transcribes it and the voice print says who spoke.
 * Emits the same stt.* events as [SpeechController], plus `stt.processing` while the PC works.
 */
class VoiceRecorder(
    private val prefs: Prefs,
    private val emit: (String, JSONObject) -> Unit,
    private val onPcUnavailable: () -> Unit,
) {
    /** PUSH: the button (7 s to start talking). FOLLOW: the answer window right after SHUSHYK asked something.
     *  WAKE: SHUSHYK sleeps, the mic waits as long as it takes for a voice (no level events, stricter start). */
    enum class Mode {
        PUSH, FOLLOW, WAKE;
        companion object { fun of(s: String?) = entries.firstOrNull { it.name.equals(s, true) } ?: PUSH }
    }

    @Volatile private var worker: Thread? = null
    @Volatile private var stopRequested = false
    @Volatile private var cancelled = false
    @Volatile private var mode = Mode.PUSH
    @Volatile private var clockReset = false
    @Volatile private var conn: HttpURLConnection? = null
    /** Room noise measured last time: a new measurement taken while someone already talks is capped by it. */
    @Volatile private var ambient = 0.0

    val isActive: Boolean get() = worker != null

    fun listen(lang: String, mode: Mode = Mode.PUSH) {
        if (worker != null) {
            if (!cancelled && mode != this.mode && this.mode != Mode.PUSH) {
                // the mic is already open hands-free: same recording, the new mode's rules (button, answer window)
                Log.i(TAG, "listening ${this.mode} -> $mode")
                this.mode = mode
                stopRequested = false
                clockReset = true
                emit("stt.ready", JSONObject().put("mode", mode.name.lowercase()))
            } else Log.i(TAG, "already recording (${this.mode}), request ignored")
            return
        }
        this.mode = mode
        stopRequested = false
        cancelled = false
        worker = Thread({ run(lang) }, "shushyk-recorder").also { it.start() }
    }

    /** Push-to-talk end: if speech has begun, send what we have; otherwise cancel quietly. */
    fun stop() {
        if (worker != null) stopRequested = true
    }

    /** SHUSHYK starts talking: a hands-free mic closes (he must not hear himself; this TV also stalls capture
     *  while it plays sound). A button recording is left alone. */
    fun cancelHandsFree() {
        if (worker != null && mode != Mode.PUSH) {
            Log.i(TAG, "hands-free listening closed: SHUSHYK speaks")
            cancel()
            emit("stt.end", JSONObject().put("mode", mode.name.lowercase()).put("closed", true))
        }
    }

    /** Drop the recording, never send it (the app goes to the background). */
    fun cancel() {
        cancelled = true
        stopRequested = true
        conn?.disconnect()
    }

    fun release() {
        cancel()
        worker = null   // the thread ends by itself: never block the UI thread waiting for it
    }

    // ---------------------------------------------------------------- recording thread
    private fun run(lang: String) {
        try {
            val pcm = record() ?: return
            if (cancelled) return
            emit("stt.processing", JSONObject())
            upload(pcm, lang)
        } catch (e: Exception) {
            if (!cancelled) {
                Log.w(TAG, "recorder failed", e)
                error(-2, e.message ?: "recorder failed")
            }
        } finally {
            if (!cancelled) emit("stt.end", JSONObject().put("mode", mode.name.lowercase()))
            if (worker === Thread.currentThread()) worker = null
        }
    }

    private class Mic(val rec: AudioRecord, val decimate: Int)

    private fun openMic(): Mic? {
        for ((rate, dec) in listOf(SR to 1, 48000 to 3)) {
            val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            if (min <= 0) continue
            val rec = try {
                AudioRecord(
                    MediaRecorder.AudioSource.VOICE_RECOGNITION, rate, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, max(min, rate / 2),   // >= 250 ms of buffer
                )
            } catch (e: Exception) {
                Log.w(TAG, "AudioRecord $rate Hz failed", e)
                null
            } ?: continue
            if (rec.state == AudioRecord.STATE_INITIALIZED) return Mic(rec, dec)
            rec.release()
        }
        return null
    }

    /** Returns 16 kHz PCM16 of the utterance (with pre-roll), or null when there is nothing to send. */
    private fun record(): ShortArray? {
        val mic = openMic() ?: run {
            error(3, "microphone unavailable")
            return null
        }
        val rec = mic.rec
        val raw = ShortArray(FRAME * mic.decimate)
        val frame = ShortArray(FRAME)
        val preRoll = ArrayDeque<ShortArray>()
        val speech = ArrayList<ShortArray>()
        var noise = 0.0
        val calibRms = DoubleArray(CALIB_FRAMES)
        var calib = 0
        var loudRun = 0
        var quietRun = 0
        var voiced = 0
        var started = false
        var frames = 0
        var t0 = SystemClock.elapsedRealtime()
        var tSpeech = 0L
        try {
            rec.startRecording()
            emit("stt.ready", JSONObject().put("mode", mode.name.lowercase()))
            Log.i(TAG, "recording ${mode.name.lowercase()} (${if (mic.decimate == 1) "16 kHz" else "48 kHz / 3"})")
            while (!cancelled) {
                if (clockReset) { clockReset = false; t0 = SystemClock.elapsedRealtime() }
                val wake = mode == Mode.WAKE
                if (!readFully(rec, raw)) {
                    error(3, "audio read failed")
                    return null
                }
                downsample(raw, frame, mic.decimate)
                val rms = rms(frame)
                frames++
                if (!wake && frames % 4 == 0) emit("stt.level", JSONObject().put("rms", level(rms)))

                if (calib < CALIB_FRAMES) {   // noise floor
                    calibRms[calib++] = rms
                    if (calib == CALIB_FRAMES) {
                        // the quiet frames, not the mean: people often start talking right after the button
                        calibRms.sort()
                        noise = calibRms[CALIB_FRAMES / 5]
                        if (ambient > 0) noise = minOf(noise, ambient * 2)
                        Log.i(TAG, "noise floor rms=%.0f (last %.0f)".format(noise, ambient))
                    }
                    pushPreRoll(preRoll, frame)
                    continue
                }
                val threshold = if (wake) max(noise * 2.5, MIN_SPEECH_RMS) else max(noise * 3.0, MIN_TALK_RMS)
                if (!started) {
                    if (rms > threshold) loudRun++ else {
                        loudRun = 0
                        noise = noise * 0.98 + rms * 0.02   // follow slow background changes
                    }
                    pushPreRoll(preRoll, frame)
                    if (loudRun >= (if (wake) WAKE_START_FRAMES else START_FRAMES)) {
                        ambient = noise
                        started = true
                        tSpeech = SystemClock.elapsedRealtime()
                        speech.addAll(preRoll)
                        preRoll.clear()
                        voiced = loudRun
                        emit("stt.begin", JSONObject())
                        Log.i(TAG, "speech begins after ${tSpeech - t0} ms (rms=%.0f thr=%.0f)".format(rms, threshold))
                    } else if (stopRequested) {
                        Log.i(TAG, "stopped before speech")
                        return null
                    } else if (!wake && SystemClock.elapsedRealtime() - t0 > (if (mode == Mode.FOLLOW) FOLLOW_MS else NO_SPEECH_MS)) {
                        ambient = noise
                        error(6, "no speech heard")
                        return null
                    }
                    continue
                }
                speech.add(frame.copyOf())
                // the end of a phrase is softer than its start (Ukrainian endings fade): a lower bar to stay "in speech"
                if (rms > threshold * 0.6) {
                    if (rms > threshold * 0.8) voiced++
                    quietRun = 0
                } else quietRun++
                val spoke = SystemClock.elapsedRealtime() - tSpeech
                if (quietRun >= (if (wake) WAKE_END_SILENCE_FRAMES else END_SILENCE_FRAMES) || stopRequested || spoke > MAX_SPEECH_MS) {
                    if (voiced < (if (wake) WAKE_MIN_VOICED_FRAMES else MIN_VOICED_FRAMES) && !stopRequested) {
                        // just a click or a cough: keep waiting for real speech
                        started = false; voiced = 0; loudRun = 0; quietRun = 0; speech.clear()
                        continue
                    }
                    Log.i(TAG, "speech ends: ${spoke} ms, voiced ${voiced * 20} ms")
                    break
                }
            }
        } finally {
            try { rec.stop() } catch (_: Exception) {}
            rec.release()
        }
        if (cancelled || speech.isEmpty()) return null
        val out = ShortArray(speech.size * FRAME)
        speech.forEachIndexed { i, f -> f.copyInto(out, i * FRAME) }
        return out
    }

    /** Never blocks for good: if the mic delivers nothing for a while (this TV stalls capture during playback),
     *  give up so the AudioRecord is released and the next recording can open the mic again. */
    private fun readFully(rec: AudioRecord, buf: ShortArray): Boolean {
        var off = 0
        val deadline = SystemClock.elapsedRealtime() + READ_STALL_MS
        while (off < buf.size) {
            if (cancelled) return false
            val n = rec.read(buf, off, buf.size - off, AudioRecord.READ_NON_BLOCKING)
            if (n < 0) return false
            if (n == 0) {
                if (SystemClock.elapsedRealtime() > deadline) {
                    Log.w(TAG, "microphone stalled: releasing it")
                    return false
                }
                Thread.sleep(5)
                continue
            }
            off += n
        }
        return true
    }

    private fun downsample(src: ShortArray, dst: ShortArray, k: Int) {
        if (k == 1) { src.copyInto(dst); return }
        for (i in dst.indices) {   // box filter + decimation: good enough for speech recognition
            var s = 0
            for (j in 0 until k) s += src[i * k + j]
            dst[i] = (s / k).toShort()
        }
    }

    private fun pushPreRoll(q: ArrayDeque<ShortArray>, f: ShortArray) {
        q.addLast(f.copyOf())
        while (q.size > PREROLL_FRAMES) q.removeFirst()
    }

    private fun rms(f: ShortArray): Double {
        var sum = 0.0
        for (v in f) sum += v.toDouble() * v
        return sqrt(sum / f.size)
    }

    /** RMS → 0..1 on a dB scale: quiet room ≈ 0, normal speech ≈ 0.4-0.8. */
    private fun level(rms: Double): Double = ((20 * log10(max(rms, 1.0)) - 40) / 35).coerceIn(0.0, 1.0)

    // ---------------------------------------------------------------- upload
    private fun upload(pcm: ShortArray, lang: String) {
        val wav = wav(pcm)
        val t = SystemClock.elapsedRealtime()
        val url = URL("${prefs.httpUrl}/api/stt?lang=${URLEncoder.encode(lang, "UTF-8")}")
        val conn = url.openConnection() as HttpURLConnection
        this.conn = conn
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 4000
            conn.readTimeout = 20000
            conn.doOutput = true
            conn.setFixedLengthStreamingMode(wav.size)
            conn.setRequestProperty("Authorization", "Bearer ${prefs.token}")
            conn.setRequestProperty("Content-Type", "audio/wav")
            conn.outputStream.use { it.write(wav) }
            val code = conn.responseCode
            Log.i(TAG, "upload ${wav.size / 1024} KB → HTTP $code in ${SystemClock.elapsedRealtime() - t} ms")
            when {
                code == 401 -> return error(-401, "unauthorized")
                code == 404 || code == 501 || code >= 500 -> {
                    onPcUnavailable()
                    return error(-503, "pc stt unavailable (HTTP $code)")
                }
                code != 200 -> return error(-500, "pc stt HTTP $code")
            }
            val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            val json = JSONObject(body)
            val text = json.optString("text").trim()
            val sp = json.optJSONObject("speaker")
            val name = sp?.optString("name")?.takeIf { it.isNotBlank() && it != "null" }
            Log.i(TAG, "recognized ${text.length} chars, speaker=${name ?: "-"} score=${sp?.optDouble("score") ?: 0.0}")
            if (text.isEmpty()) return error(7, "nothing recognized")
            emit(
                "stt.result",
                JSONObject().put("text", text)
                    .put("utterance_id", json.optString("utterance_id").takeIf { it.isNotBlank() && it != "null" } ?: JSONObject.NULL)
                    .put("speaker", JSONObject().put("name", name ?: JSONObject.NULL).put("score", sp?.optDouble("score") ?: 0.0)),
            )
        } catch (e: IOException) {
            if (cancelled) return
            Log.w(TAG, "upload failed: ${e.message}")
            onPcUnavailable()
            error(-503, "pc stt unreachable")
        } finally {
            conn.disconnect()
            this.conn = null
        }
    }

    private fun wav(pcm: ShortArray): ByteArray {
        val data = pcm.size * 2
        val bb = ByteBuffer.allocate(44 + data).order(ByteOrder.LITTLE_ENDIAN)
        bb.put("RIFF".toByteArray()).putInt(36 + data).put("WAVE".toByteArray())
        bb.put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(1).putInt(SR).putInt(SR * 2).putShort(2).putShort(16)
        bb.put("data".toByteArray()).putInt(data)
        for (s in pcm) bb.putShort(s)
        return bb.array()
    }

    private fun error(code: Int, message: String) {
        if (cancelled) return
        Log.w(TAG, "error $code $message")
        emit("stt.error", JSONObject().put("code", code).put("message", message))
    }

    private companion object {
        const val TAG = "SHUSHYK-STT"
        const val SR = 16000
        const val FRAME = 320                 // 20 ms at 16 kHz
        const val CALIB_FRAMES = 15           // 300 ms noise floor
        const val PREROLL_FRAMES = 25         // 500 ms kept before speech start: soft first syllables are not cut
        const val START_FRAMES = 3            // 60 ms above threshold = speech
        const val WAKE_START_FRAMES = 6       // asleep: 120 ms, so a knock or a click does not wake him
        const val END_SILENCE_FRAMES = 50     // 1 s of quiet = end of phrase (a pause to think is not the end)
        const val WAKE_END_SILENCE_FRAMES = 35 // asleep: 700 ms
        const val MIN_VOICED_FRAMES = 10      // < 200 ms voiced = a click, keep waiting
        const val WAKE_MIN_VOICED_FRAMES = 20 // asleep: at least 400 ms of voice
        const val FOLLOW_MS = 6000L           // the answer window after a question
        const val READ_STALL_MS = 1500L       // no audio this long = the mic stalled
        const val MIN_SPEECH_RMS = 220.0       // asleep: only clear speech wakes him
        const val MIN_TALK_RMS = 140.0        // awake: a quieter voice still counts
        const val NO_SPEECH_MS = 7000L
        const val MAX_SPEECH_MS = 15000L
    }
}
