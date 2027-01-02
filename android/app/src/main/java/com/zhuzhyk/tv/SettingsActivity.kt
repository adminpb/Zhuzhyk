package com.zhuzhyk.tv

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.os.Bundle
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.net.HttpURLConnection
import java.net.URL

/** TV-friendly settings screen: everything reachable with the D-pad, values cycle on OK. */
class SettingsActivity : Activity() {
    private lateinit var prefs: Prefs

    private lateinit var hostEdit: EditText
    private lateinit var portEdit: EditText
    private lateinit var tokenEdit: EditText
    private lateinit var statusView: TextView

    private var language = "uk"
    private var quality = "auto"
    private var micMode = "pc_stt"
    private var subtitles = true
    private var debug = false
    private var uiFromPc = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        language = prefs.language
        quality = prefs.quality
        micMode = prefs.micMode
        subtitles = prefs.subtitles
        debug = prefs.debug
        uiFromPc = prefs.uiFromPc

        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(64), dp(32), dp(64), dp(32))
        }
        column.addView(TextView(this).apply {
            text = "Жужик · Налаштування"
            setTextColor(CYAN)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 28f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, 0, 0, dp(16))
        })

        hostEdit = edit(prefs.host, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI).apply {
            hint = "напр. 192.168.1.50 (IP вашого ПК)"
        }
        portEdit = edit(prefs.port.toString(), InputType.TYPE_CLASS_NUMBER)
        tokenEdit = edit(prefs.token, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)

        column.addView(row("Ім'я або IP сервера", hostEdit))
        column.addView(row("Порт", portEdit))
        column.addView(row("Токен TV (zd_ → HTTPS) або спільний", tokenEdit))
        column.addView(row("Мова", cycler(Prefs.LANGUAGES, { language }, { language = it }, LANG_NAMES)))
        column.addView(row("Якість графіки", cycler(Prefs.QUALITIES, { quality }, { quality = it }, QUALITY_NAMES)))
        column.addView(row("Мікрофон", cycler(Prefs.MIC_MODES, { micMode }, { micMode = it }, MIC_NAMES)))
        column.addView(row("Субтитри", toggle({ subtitles }, { subtitles = it })))
        column.addView(row("Режим налагодження", toggle({ debug }, { debug = it })))
        column.addView(row("Завантажувати UI з ПК (розробка)", toggle({ uiFromPc }, { uiFromPc = it })))

        val buttons = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(20), 0, dp(8))
        }
        val check = button("Перевірити з'єднання") { checkConnection() }
        val save = button("Зберегти") { save() }
        val cancel = button("Скасувати") { finish() }
        buttons.addView(check)
        buttons.addView(save, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginStart = dp(16) })
        buttons.addView(cancel, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginStart = dp(16) })
        column.addView(buttons)

        statusView = TextView(this).apply {
            setTextColor(MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            text = "Пульт: ↑↓ — пункти, OK — змінити/ввести, BACK — вийти без збереження"
        }
        column.addView(statusView)
        column.addView(row("Жужик " + BuildConfig.VERSION_NAME, button("Перевірити оновлення") {
            if (!prefs.isConfigured || hostEdit.text.toString().trim() != prefs.host ||
                portEdit.text.toString().toIntOrNull() != prefs.port || tokenEdit.text.toString().trim() != prefs.token ||
                language != prefs.language || quality != prefs.quality || micMode != prefs.micMode ||
                subtitles != prefs.subtitles || debug != prefs.debug || uiFromPc != prefs.uiFromPc) {
                statusView.setTextColor(ERROR)
                statusView.text = "Спершу збережіть налаштування підключення та зміни."
            } else {
                setResult(RESULT_OK)
                finish()
            }
        }))

        setContentView(ScrollView(this).apply {
            setBackgroundColor(BG)
            addView(column)
        })
        (if (prefs.token.isBlank()) tokenEdit else hostEdit).requestFocus()
    }

    private fun save() {
        prefs.host = hostEdit.text.toString().ifBlank { Prefs.DEFAULT_HOST }
        prefs.port = portEdit.text.toString().toIntOrNull()?.takeIf { it in 1..65535 } ?: Prefs.DEFAULT_PORT
        prefs.token = tokenEdit.text.toString()
        prefs.language = language
        prefs.quality = quality
        prefs.micMode = micMode
        prefs.subtitles = subtitles
        prefs.debug = debug
        prefs.uiFromPc = uiFromPc
        finish()
    }

    private fun checkConnection() {
        val host = hostEdit.text.toString().trim()
        val port = portEdit.text.toString().trim()
        val scheme = if (tokenEdit.text.toString().trim().startsWith("zd_")) "https" else "http"
        val url = "$scheme://$host:$port/health"
        statusView.setTextColor(MUTED)
        statusView.text = "Перевіряю $url …"
        Thread {
            val result = try {
                val c = URL(url).openConnection() as HttpURLConnection
                c.connectTimeout = 3000
                c.readTimeout = 3000
                val code = c.responseCode
                val body = c.inputStream.bufferedReader().use { it.readText() }.take(200)
                c.disconnect()
                if (code == 200) true to "✓ Сервер Жужика відповідає: $body" else false to "✗ HTTP $code"
            } catch (e: Exception) {
                false to "✗ Немає з'єднання: ${e.javaClass.simpleName} ${e.message ?: ""}"
            }
            runOnUiThread {
                statusView.setTextColor(if (result.first) CYAN else ERROR)
                statusView.text = result.second
            }
        }.start()
    }

    // --- tiny view helpers -------------------------------------------------------------

    private fun row(label: String, control: View): View = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(0, dp(6), 0, dp(6))
        addView(TextView(context).apply {
            text = label
            setTextColor(TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
        }, LinearLayout.LayoutParams(dp(420), WRAP_CONTENT))
        addView(control, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
    }

    private fun edit(value: String, type: Int) = EditText(this).apply {
        setText(value)
        inputType = type
        setSingleLine()
        setTextColor(TEXT)
        setHintTextColor(MUTED)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
        background = focusBackground()
        setPadding(dp(16), dp(10), dp(16), dp(10))
    }

    private fun cycler(values: List<String>, get: () -> String, set: (String) -> Unit, names: Map<String, String>) =
        button("") {}.apply {
            fun render() { text = "‹  ${names[get()] ?: get()}  ›" }
            render()
            setOnClickListener {
                val i = values.indexOf(get())
                set(values[(i + 1).mod(values.size)])
                render()
            }
        }

    private fun toggle(get: () -> Boolean, set: (Boolean) -> Unit) = button("") {}.apply {
        fun render() { text = if (get()) "Увімкнено" else "Вимкнено" }
        render()
        setOnClickListener { set(!get()); render() }
    }

    private fun button(label: String, onClick: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        setTextColor(TEXT)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
        background = focusBackground()
        setPadding(dp(20), dp(10), dp(20), dp(10))
        isFocusable = true
        setOnClickListener { onClick() }
    }

    private fun focusBackground(): StateListDrawable {
        fun shape(fill: Int, stroke: Int, width: Int) = GradientDrawable().apply {
            cornerRadius = dp(10).toFloat()
            setColor(fill)
            setStroke(width, stroke)
        }
        return StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), shape(Color.parseColor("#17365A"), CYAN, dp(3)))
            addState(intArrayOf(), shape(PANEL, Color.parseColor("#2A4A6A"), dp(1)))
        }
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private companion object {
        val BG = Color.parseColor("#0B1426")
        val PANEL = Color.parseColor("#12213A")
        val CYAN = Color.parseColor("#48DDF5")
        val TEXT = Color.parseColor("#EAF7FF")
        val MUTED = Color.parseColor("#8AA9C0")
        val ERROR = Color.parseColor("#FF6B81")
        val LANG_NAMES = mapOf("uk" to "Українська", "en" to "English", "de" to "Deutsch", "pl" to "Polski")
        val QUALITY_NAMES = mapOf("auto" to "Авто", "low" to "Низька", "medium" to "Середня", "high" to "Висока")
        val MIC_NAMES = mapOf("pc_stt" to "ПК: Whisper + голоси", "android_stt" to "Розпізнавання Google", "off" to "Вимкнено")
    }
}
