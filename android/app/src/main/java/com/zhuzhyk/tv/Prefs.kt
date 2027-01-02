package com.zhuzhyk.tv

import android.content.Context
import org.json.JSONObject

/** Local settings of the TV client (readme §12.4). */
class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("zhuzhyk", Context.MODE_PRIVATE)

    var host: String
        get() = sp.getString(KEY_HOST, DEFAULT_HOST) ?: DEFAULT_HOST
        set(v) = sp.edit().putString(KEY_HOST, v.trim()).apply()
    var port: Int
        get() = sp.getInt(KEY_PORT, DEFAULT_PORT)
        set(v) = sp.edit().putInt(KEY_PORT, v).apply()
    var token: String
        get() = sp.getString(KEY_TOKEN, "") ?: ""
        set(v) = sp.edit().putString(KEY_TOKEN, v.trim()).apply()
    var language: String
        get() = sp.getString(KEY_LANGUAGE, "uk") ?: "uk"
        set(v) = sp.edit().putString(KEY_LANGUAGE, v).apply()
    var quality: String
        get() = sp.getString(KEY_QUALITY, "auto") ?: "auto"
        set(v) = sp.edit().putString(KEY_QUALITY, v).apply()
    var subtitles: Boolean
        get() = sp.getBoolean(KEY_SUBTITLES, true)
        set(v) = sp.edit().putBoolean(KEY_SUBTITLES, v).apply()
    var debug: Boolean
        get() = sp.getBoolean(KEY_DEBUG, false)
        set(v) = sp.edit().putBoolean(KEY_DEBUG, v).apply()
    var uiFromPc: Boolean
        get() = sp.getBoolean(KEY_UI_FROM_PC, false)
        set(v) = sp.edit().putBoolean(KEY_UI_FROM_PC, v).apply()
    var micMode: String
        get() = sp.getString(KEY_MIC_MODE, "pc_stt") ?: "pc_stt"
        set(v) = sp.edit().putString(KEY_MIC_MODE, v).apply()

    /** ZHUZHYK talks slower or faster when asked (0.7-1.4). */
    var speechRate: Float
        get() = sp.getFloat(KEY_SPEECH_RATE, 1.0f)
        set(v) = sp.edit().putFloat(KEY_SPEECH_RATE, v.coerceIn(0.7f, 1.4f)).apply()

    /** The versionCode the app ran with last time: a bigger one now means "just updated". 0 = never stored. */
    var lastVersionCode: Int
        get() = sp.getInt(KEY_LAST_VERSION_CODE, 0)
        set(v) = sp.edit().putInt(KEY_LAST_VERSION_CODE, v).apply()

    val httpUrl: String get() = if (token.startsWith("zd_")) "https://$host:$port" else "http://$host:$port"
    val wsUrl: String get() = if (token.startsWith("zd_")) "wss://$host:$port/ws" else "ws://$host:$port/ws"
    val isConfigured: Boolean get() = token.isNotBlank() && host.isNotBlank()

    fun toJson(): String = JSONObject()
        .put("httpUrl", httpUrl)
        .put("wsUrl", wsUrl)
        .put("token", token)
        .put("language", language)
        .put("quality", quality)
        .put("subtitles", subtitles)
        .put("debug", debug)
        .put("micMode", micMode)
        .toString()

    companion object {
        /** No built-in address: every home has its own; the PC's LAN IP is entered in Settings on first start. */
        const val DEFAULT_HOST = ""
        const val DEFAULT_PORT = 8000
        private const val KEY_HOST = "host"
        private const val KEY_PORT = "port"
        private const val KEY_TOKEN = "token"
        private const val KEY_LANGUAGE = "language"
        private const val KEY_QUALITY = "quality"
        private const val KEY_SUBTITLES = "subtitles"
        private const val KEY_DEBUG = "debug"
        private const val KEY_UI_FROM_PC = "ui_from_pc"
        private const val KEY_MIC_MODE = "mic_mode"
        private const val KEY_SPEECH_RATE = "speech_rate"
        private const val KEY_LAST_VERSION_CODE = "last_version_code"

        val LANGUAGES = listOf("uk", "en", "de", "pl")
        val QUALITIES = listOf("auto", "low", "medium", "high")
        val MIC_MODES = listOf("pc_stt", "android_stt", "off")
    }
}
