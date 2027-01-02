package com.zhuzhyk.tv

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.widget.Toast
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * After startup, on resume, every four hours and on request the TV asks the PC
 * (GET /api/update, the newest GitHub release), downloads a newer APK over HTTPS into the app cache,
 * checks its SHA-256 and package, and tells the page (`update.ready`). The page lets Жужик announce it and
 * calls installUpdate(); the system installer then asks the user to confirm (Android 9 cannot install silently).
 *
 * Events to the page: update.ready {version, notes}, update.permission {version} (the user must allow
 * "install unknown apps" for this app first), update.denied {version} (back from that screen without it),
 * update.error {message}.
 */
class UpdateChecker(
    private val activity: MainActivity,
    private val prefs: Prefs,
    private val emit: (String, JSONObject) -> Unit,
) {
    data class Ready(val version: String, val versionCode: Int, val file: File, val notes: String)

    private val ui = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val dir = File(activity.cacheDir, "updates")
    @Volatile private var ready: Ready? = null
    private var busy = false
    private var stopped = false
    private var manual = false
    private var acknowledged = 0
    private val schedule = UpdateSchedule()
    private var awaitingPermission = false
    private var installOnResume = false
    @Volatile private var justUpdated: String = ""

    private val autoCheck = Runnable {
        if (activity.isPausedNow || awaitingPermission || installOnResume) {
            scheduleCheck(UpdateSchedule.PERIOD)
        } else checkNow(false)
    }

    private fun scheduleCheck(delay: Long) {
        ui.removeCallbacks(autoCheck)
        ui.postDelayed(autoCheck, delay)
    }

    fun start() {
        justUpdated = detectJustUpdated()
        prefs.lastVersionCode = BuildConfig.VERSION_CODE
        worker.execute { cleanup() }
        scheduleCheck(UpdateSchedule.FIRST)
    }

    fun stop() {
        stopped = true
        ui.removeCallbacksAndMessages(null)
        worker.shutdownNow()
    }

    /** The version this start is the first run of (after an update), once; "" otherwise. */
    fun takeJustUpdated(): String = justUpdated.also { justUpdated = "" }

    /** A downloaded, verified update waiting for the user, as JSON; "" when none. */
    fun pendingJson(): String = ready?.takeIf { it.file.isFile }?.let { readyJson(it).toString() } ?: ""

    private fun status(code: String, version: String = "") {
        if (!manual || stopped) return
        emit("update.status", JSONObject().put("code", code).put("version", version))
    }

    private class Failure(val reason: String) : Exception()

    /** UI thread. A manual request during an automatic check joins its result. */
    fun checkNow(explicit: Boolean = true) {
        if (stopped) return
        if (busy) {
            if (explicit) { manual = true; status("busy") }
            return
        }
        manual = explicit
        if (!prefs.isConfigured) {
            status("configuration")
            scheduleCheck(UpdateSchedule.PERIOD)
            return
        }
        busy = true
        schedule.checked(SystemClock.elapsedRealtime())
        scheduleCheck(UpdateSchedule.PERIOD)
        status("checking")
        worker.execute {
            var result = "current"
            val update = try {
                check(explicit)
            } catch (e: Exception) {
                result = when (e) {
                    is Failure -> e.reason
                    is SecurityException -> "invalid"
                    else -> "network"
                }
                Log.w(TAG, "update check failed: $result (${e.javaClass.simpleName})")
                null
            }
            ui.post {
                if (stopped) return@post
                busy = false
                if (update != null) {
                    ready = update
                    if (manual || acknowledged != update.versionCode) {
                        emit("update.ready", readyJson(update).put("manual", manual))
                    }
                } else {
                    if (result in setOf("disabled", "current", "invalid", "unauthorized")) ready = null
                    status(result, BuildConfig.VERSION_NAME)
                }
                manual = false
            }
        }
    }

    /** Only a user action on the page may open the system installer. */
    fun install() {
        val r = ready ?: run {
            emit("update.error", JSONObject().put("message", "missing"))
            return
        }
        if (activity.isPausedNow) { installOnResume = true; return }
        val pm = activity.packageManager
        if (!pm.canRequestPackageInstalls()) {
            // first time: the user allows "install unknown apps" for Жужик, then we come back in onResume
            val settings = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}"))
            try {
                activity.startActivity(settings)
                awaitingPermission = true
                emit("update.permission", JSONObject().put("version", r.version))
                Log.i(TAG, "asking for the install-unknown-apps permission")
                permissionHint()
                return
            } catch (e: SecurityException) {
                emit("update.error", JSONObject().put("message", "permission"))
                return
            } catch (e: ActivityNotFoundException) {
                Log.w(TAG, "no unknown-apps settings screen on this TV: the installer will ask itself")
            }
        }
        launchInstaller(r)
    }

    /** Do not nag about the same download after «Пізніше». Manual checks can still show it. */
    fun ack() { acknowledged = ready?.versionCode ?: 0 }

    fun onWake() {
        if (!busy && !activity.isPausedNow && schedule.dueAfterWake(SystemClock.elapsedRealtime())) {
            scheduleCheck(UpdateSchedule.WAKE_DELAY)
        }
    }

    fun onResume() {
        val wake = schedule.onResume(SystemClock.elapsedRealtime())
        if (awaitingPermission) {
            awaitingPermission = false
            if (activity.packageManager.canRequestPackageInstalls()) ready?.let { launchInstaller(it) }
            else {
                Log.i(TAG, "install-unknown-apps not allowed: the page asks again")
                ready?.let { emit("update.denied", JSONObject().put("version", it.version)) }
            }
        } else if (installOnResume) {
            installOnResume = false
            ui.postDelayed({ install() }, 3_000L)
        } else if (wake && !busy) scheduleCheck(UpdateSchedule.WAKE_DELAY)
    }

    /** The settings screen hides the page: say what to do over it (a toast lasts 3.5 s, so twice). */
    private fun permissionHint() {
        val show = Runnable {
            if (awaitingPermission) Toast.makeText(activity.applicationContext, PERMISSION_HINT, Toast.LENGTH_LONG).show()
        }
        ui.postDelayed(show, 700L)
        ui.postDelayed(show, 4_500L)
    }

    private fun launchInstaller(r: Ready) {
        if (!r.file.isFile) { ready = null; emit("update.error", JSONObject().put("message", "missing")); return }
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.updates", r.file)
        markInstalling(activity)
        @Suppress("DEPRECATION")
        val install = Intent(Intent.ACTION_INSTALL_PACKAGE)
            .setDataAndType(uri, APK_MIME)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            .putExtra(Intent.EXTRA_INSTALLER_PACKAGE_NAME, activity.packageName)
        try {
            activity.startActivity(install)
            Log.i(TAG, "installer started for ${r.version}")
        } catch (e: SecurityException) {
            emit("update.error", JSONObject().put("message", "installer"))
        } catch (e: ActivityNotFoundException) {
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, APK_MIME)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
            } catch (e2: RuntimeException) {
                Log.w(TAG, "no package installer on this TV")
                emit("update.error", JSONObject().put("message", "no installer"))
            }
        }
    }

    // ---- worker thread

    @Suppress("DEPRECATION")
    private fun check(explicit: Boolean): Ready? {
        val info = fetchLatest(explicit)
        if (!info.optBoolean("enabled", true)) throw Failure("disabled")
        when (info.optString("status", "ok")) {
            "ok" -> Unit
            "rate_limited" -> throw Failure("rate_limited")
            else -> throw Failure("unavailable")
        }
        val code = info.optInt("versionCode", 0)
        val version = str(info, "version")
        if (code <= 0 || !VERSION_RE.matches(version)) throw Failure("invalid")
        if (code <= BuildConfig.VERSION_CODE) return null
        val url = str(info, "apk_url")
        val sha = str(info, "sha256").lowercase()
        if (!url.startsWith("https://") || !SHA_RE.matches(sha)) throw Failure("invalid")
        dir.mkdirs()
        val file = File(dir, "zhuzhyk-$version.apk")
        if (!(file.isFile && sha256(file) == sha)) {
            ui.post { status("downloading", version) }
            try { download(url, file, sha) }
            catch (e: java.io.IOException) { throw Failure("download") }
        }
        val pm = activity.packageManager
        val flags = PackageManager.GET_SIGNING_CERTIFICATES
        val pkg = pm.getPackageArchiveInfo(file.path, flags)
        val ours = pm.getPackageInfo(activity.packageName, flags).signingInfo?.apkContentsSigners
        val theirs = pkg?.signingInfo?.apkContentsSigners
        if (pkg == null || pkg.packageName != activity.packageName || pkg.longVersionCode != code.toLong() ||
            pkg.versionName != version || ours.isNullOrEmpty() || theirs.isNullOrEmpty() ||
            ours.toSet() != theirs.toSet()) {
            file.delete()
            throw Failure("invalid")
        }
        return Ready(version, code, file, str(info, "notes").take(2000))
    }

    private fun fetchLatest(explicit: Boolean): JSONObject {
        val query = if (explicit) "?refresh=true" else ""
        val c = URL("${prefs.httpUrl}/api/update$query").openConnection() as HttpURLConnection
        try {
            c.instanceFollowRedirects = false // never forward the server token
            c.connectTimeout = 8_000
            c.readTimeout = 25_000
            c.setRequestProperty("Authorization", "Bearer ${prefs.token}")
            c.setRequestProperty("Accept", "application/json")
            when (c.responseCode) {
                200 -> Unit
                401, 403 -> throw Failure("unauthorized")
                else -> throw Failure("network")
            }
            return JSONObject(c.inputStream.bufferedReader().use { it.readText() })
        } finally {
            c.disconnect()
        }
    }

    private fun download(url: String, file: File, sha: String) {
        val part = File(file.path + ".part")
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 15_000
            c.readTimeout = 30_000
            c.instanceFollowRedirects = true      // GitHub redirects to its asset CDN (https -> https)
            c.setRequestProperty("Accept", "application/octet-stream")
            if (c.responseCode != 200) throw Failure("download")
            if (c.url.protocol != "https") throw Failure("invalid")
            val md = MessageDigest.getInstance("SHA-256")
            var total = 0L
            c.inputStream.use { input ->
                part.outputStream().use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > MAX_APK_BYTES) throw Failure("invalid")
                        md.update(buf, 0, n)
                        out.write(buf, 0, n)
                    }
                }
            }
            val got = md.digest().toHex()
            if (got != sha) throw SecurityException("SHA-256 mismatch")
            if (!part.renameTo(file)) throw Failure("download")
        } finally {
            c.disconnect()
            part.delete()
        }
    }

    /** Old downloads (this version or older, half-finished ones) are deleted at start. */
    private fun cleanup() {
        dir.listFiles()?.forEach { f ->
            val v = Regex("""zhuzhyk-(\d+)\.(\d+)\.(\d+)\.apk""").matchEntire(f.name)?.destructured
                ?.let { (a, b, c) -> a.toInt() * 10000 + b.toInt() * 100 + c.toInt() } ?: 0
            if (v <= BuildConfig.VERSION_CODE) f.delete()
        }
    }

    private fun detectJustUpdated(): String {
        val last = prefs.lastVersionCode
        val now = BuildConfig.VERSION_CODE
        val updated = when {
            last in 1 until now -> true
            last == 0 -> try {       // the first version that stores this: an update, not a fresh install?
                val p = activity.packageManager.getPackageInfo(activity.packageName, 0)
                p.lastUpdateTime - p.firstInstallTime > 60_000L
            } catch (e: Exception) { false }
            else -> false
        }
        if (updated) Log.i(TAG, "first start after an update to ${BuildConfig.VERSION_NAME}")
        return if (updated) BuildConfig.VERSION_NAME else ""
    }

    private fun readyJson(r: Ready) = JSONObject()
        .put("version", r.version)
        .put("versionCode", r.versionCode)
        .put("current", BuildConfig.VERSION_NAME)
        .put("notes", r.notes)

    private fun str(o: JSONObject, key: String): String = if (o.isNull(key)) "" else o.optString(key, "")

    private fun sha256(f: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        f.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().toHex()
    }

    private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }

    companion object {
        private const val TAG = "ZHUZHYK-UPDATE"
        private const val APK_MIME = "application/vnd.android.package-archive"
        private const val PERMISSION_HINT = "Жужик: натисни OK на «Жужик» один раз (перемикач увімкнеться), потім «Назад»"
        private const val MAX_APK_BYTES = 200L * 1024 * 1024
        private const val MARK_PREFS = "zhuzhyk_update"
        private const val MARK_KEY = "installing_at"
        private val SHA_RE = Regex("^[0-9a-f]{64}$")
        private val VERSION_RE = Regex("""^\d+\.\d+\.\d+$""")

        private fun markInstalling(context: Context) =
            context.getSharedPreferences(MARK_PREFS, Context.MODE_PRIVATE).edit()
                .putLong(MARK_KEY, System.currentTimeMillis()).commit()

        /** The update was started by us (not adb or another store) less than an hour ago; taken once. */
        fun takeInstallMark(context: Context): Boolean {
            val sp = context.getSharedPreferences(MARK_PREFS, Context.MODE_PRIVATE)
            val at = sp.getLong(MARK_KEY, 0L)
            sp.edit().remove(MARK_KEY).apply()
            return at > 0 && System.currentTimeMillis() - at < 60 * 60_000L
        }
    }
}
