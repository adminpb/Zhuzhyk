package com.shushyk.tv

import android.content.Context
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * Native TextToSpeech (Google TTS on the TV) with word-boundary events for lip-sync.
 * Temporary voice until the PC-side TTS of Stage 4.
 */
class TtsController(context: Context, private val emit: (String, JSONObject) -> Unit, private val rate: () -> Float = { 1f }) {
    private var ready = false
    private val voiceFor = HashMap<String, Voice?>()   // the voice list is a slow IPC: pick once per language
    val isSpeaking: Boolean get() = ready && tts.isSpeaking
    private val pending = ArrayList<Triple<String, String, String>>()
    private val tts: TextToSpeech = TextToSpeech(context.applicationContext) { status -> onInit(status) }

    private fun onInit(status: Int) {
        if (status != TextToSpeech.SUCCESS) {
            Log.w(TAG, "TTS init failed: $status")
            emit("tts.error", JSONObject().put("id", "").put("code", "init_failed").put("message", "TTS init status $status"))
            return
        }
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String) {
                emit("tts.start", JSONObject().put("id", utteranceId))
            }

            override fun onDone(utteranceId: String) {
                emit("tts.done", JSONObject().put("id", utteranceId))
            }

            override fun onStop(utteranceId: String, interrupted: Boolean) {
                emit("tts.done", JSONObject().put("id", utteranceId).put("interrupted", true))
            }

            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String) {
                emit("tts.error", JSONObject().put("id", utteranceId).put("code", "synth_error").put("message", "TTS error"))
            }

            override fun onError(utteranceId: String, errorCode: Int) {
                emit("tts.error", JSONObject().put("id", utteranceId).put("code", "synth_error").put("message", "TTS error $errorCode"))
            }

            override fun onRangeStart(utteranceId: String, start: Int, end: Int, frame: Int) {
                emit("tts.word", JSONObject().put("id", utteranceId).put("start", start).put("end", end))
            }
        })
        ready = true
        try {
            tts.voices?.filter { it.locale.language in Prefs.LANGUAGES }?.sortedBy { it.name }?.forEach {
                Log.i(TAG, "voice ${it.name} q=${it.quality} lat=${it.latency} net=${it.isNetworkConnectionRequired} f=${it.features}")
            }
        } catch (e: Exception) {
            Log.w(TAG, "voice list failed", e)
        }
        val langs = JSONArray()
        Prefs.LANGUAGES.forEach { if (isAvailable(it)) langs.put(it) }
        Log.i(TAG, "TTS ready, languages=$langs")
        emit("tts.ready", JSONObject().put("langs", langs))
        pending.forEach { (t, l, id) -> speak(t, l, id) }
        pending.clear()
    }

    private fun isAvailable(lang: String): Boolean =
        tts.isLanguageAvailable(Locale.forLanguageTag(lang)) >= TextToSpeech.LANG_AVAILABLE

    fun speak(text: String, lang: String, id: String) {
        if (!ready) {
            pending.add(Triple(text, lang, id))
            return
        }
        val locale = Locale.forLanguageTag(lang.ifBlank { "uk" })
        val result = tts.setLanguage(locale)
        if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
            // a foreign voice reading Ukrainian sounds broken: stay silent, the page shows subtitles and moves the mouth
            emit(
                "tts.error",
                JSONObject().put("id", id).put("code", "lang_missing").put("lang", lang)
                    .put("message", "TTS voice for '$lang' is not installed")
            )
            return
        } else {
            val v = voiceFor.getOrPut(locale.language) { bestVoice(locale.language) }
            v?.let { if (tts.voice?.name != it.name) tts.voice = it }
        }
        // a touch higher and livelier than the stock voice: SHUSHYK is small and cheerful
        tts.setPitch(PITCH)
        tts.setSpeechRate(RATE * rate())
        val params = Bundle()
        tts.speak(text.take(TextToSpeech.getMaxSpeechInputLength() - 1), TextToSpeech.QUEUE_FLUSH, params, id)
    }

    /** The most natural installed voice for the language: highest quality, network (neural) voices first. */
    private fun bestVoice(lang: String): Voice? = try {
        tts.voices
            ?.filter { it.locale.language == lang && TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features }
            ?.maxWithOrNull(compareBy<Voice>({ it.quality }, { it.isNetworkConnectionRequired }))
            ?.also { Log.i(TAG, "voice for $lang: ${it.name}") }
    } catch (e: Exception) {
        null
    }

    fun stop() {
        pending.clear()
        if (ready) tts.stop()
    }

    fun shutdown() {
        tts.stop()
        tts.shutdown()
    }

    private companion object {
        const val TAG = "SHUSHYK-TTS"
        const val PITCH = 1.15f
        const val RATE = 1.0f
    }
}
