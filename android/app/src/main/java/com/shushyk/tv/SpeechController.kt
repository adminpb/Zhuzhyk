package com.shushyk.tv

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Log
import org.json.JSONObject

/**
 * Scenario A from readme §7.3: Android SpeechRecognizer (Google Katniss on this TV).
 * Must be used on the main thread.
 *
 * One recognizer is kept for the activity's lifetime: creating a new one per request means a fresh
 * service bind each time, and a cancel() that lands before the bind completes silently kills the
 * request ("not connected to the recognition service").
 */
class SpeechController(private val context: Context, private val emit: (String, JSONObject) -> Unit) {
    private var recognizer: SpeechRecognizer? = null
    private var active = false

    fun isAvailable(): Boolean = SpeechRecognizer.isRecognitionAvailable(context)

    private val listener = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
            Log.i(TAG, "ready for speech")
            emit("stt.ready", JSONObject())
        }

        override fun onBeginningOfSpeech() {
            Log.i(TAG, "speech begins")
            emit("stt.begin", JSONObject())
        }

        override fun onRmsChanged(rmsdB: Float) {
            // Typical range is about -2..10 dB; map to 0..1 for the face.
            val level = ((rmsdB + 2f) / 12f).coerceIn(0f, 1f)
            emit("stt.level", JSONObject().put("rms", level.toDouble()))
        }

        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {
            Log.i(TAG, "speech ended")
        }

        override fun onError(error: Int) {
            Log.w(TAG, "error $error ${errorText(error)}")
            active = false
            // A broken binding is rebuilt on the next request.
            if (error == SpeechRecognizer.ERROR_CLIENT || error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY ||
                error == SpeechRecognizer.ERROR_SERVER
            ) release()
            emit("stt.error", JSONObject().put("code", error).put("message", errorText(error)))
            emit("stt.end", JSONObject())
        }

        override fun onResults(results: Bundle?) {
            val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
            Log.i(TAG, "result (${text.length} chars)")
            active = false
            emit("stt.result", JSONObject().put("text", text))
            emit("stt.end", JSONObject())
        }

        override fun onPartialResults(partialResults: Bundle?) {
            val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
            if (text.isNotBlank()) emit("stt.partial", JSONObject().put("text", text))
        }

        override fun onEvent(eventType: Int, params: Bundle?) {}
    }

    fun listen(lang: String) {
        if (!isAvailable()) {
            emit("stt.error", JSONObject().put("code", -1).put("message", "No speech recognition service on this device"))
            emit("stt.end", JSONObject())
            return
        }
        if (active) {
            Log.i(TAG, "already listening, request ignored")
            return
        }
        val r = recognizer ?: SpeechRecognizer.createSpeechRecognizer(context).also {
            it.setRecognitionListener(listener)
            recognizer = it
        }
        val tag = languageTag(lang)
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, tag)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, tag)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
        }
        try {
            Log.i(TAG, "listen $tag")
            active = true
            r.startListening(intent)
        } catch (e: Exception) {
            Log.w(TAG, "startListening failed", e)
            active = false
            release()
            emit("stt.error", JSONObject().put("code", -2).put("message", e.message ?: "startListening failed"))
            emit("stt.end", JSONObject())
        }
    }

    /** Stops an ongoing request; the recognizer (and its service binding) is kept. */
    fun stop() {
        if (!active) return
        Log.i(TAG, "stop requested")
        active = false
        try {
            recognizer?.cancel()
        } catch (_: Exception) {
        }
        emit("stt.end", JSONObject())
    }

    /** Frees the recognizer; call from onDestroy. */
    fun release() {
        active = false
        try {
            recognizer?.destroy()
        } catch (_: Exception) {
        }
        recognizer = null
    }

    private fun languageTag(lang: String): String = when (lang.lowercase()) {
        "uk" -> "uk-UA"
        "en" -> "en-US"
        "de" -> "de-DE"
        "pl" -> "pl-PL"
        else -> lang
    }

    private fun errorText(code: Int): String = when (code) {
        SpeechRecognizer.ERROR_AUDIO -> "audio recording error"
        SpeechRecognizer.ERROR_CLIENT -> "client error"
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "no microphone permission"
        SpeechRecognizer.ERROR_NETWORK -> "network error"
        SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "network timeout"
        SpeechRecognizer.ERROR_NO_MATCH -> "nothing recognized"
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "recognizer busy"
        SpeechRecognizer.ERROR_SERVER -> "server error"
        SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no speech heard"
        else -> "error $code"
    }

    private companion object {
        const val TAG = "SHUSHYK-STT"
    }
}
