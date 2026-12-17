package com.shushyk.tv

import android.content.Context
import android.os.Handler
import android.os.Looper
import org.json.JSONObject

/** How SHUSHYK speaks: his own voice from the PC, or the TV's Google voice when the PC has none. */
class SpeechOut(context: Context, prefs: Prefs, emit: (String, JSONObject) -> Unit) {
    private val ui = Handler(Looper.getMainLooper())
    private val google = TtsController(context, emit) { prefs.speechRate }
    private val cloud = CloudVoice(prefs, emit, { prefs.speechRate }) { text, lang, id ->
        // [laughs]-style audio tags are for his own voice: Google would read them out
        ui.post { google.speak(text.replace(TAGS, " ").replace(SPACES, " ").trim(), lang, id) }
    }

    val isSpeaking: Boolean get() = cloud.isSpeaking || google.isSpeaking

    fun speak(text: String, lang: String, id: String) {
        google.stop()
        cloud.speak(text, lang, id)
    }

    fun stop() {
        cloud.stop()
        google.stop()
    }

    private companion object {
        val TAGS = Regex("\\[[^\\]]{0,40}\\]")
        val SPACES = Regex("\\s{2,}")
    }

    fun shutdown() {
        cloud.stop(silent = true)
        google.shutdown()
    }
}
