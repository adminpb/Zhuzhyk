package com.zhuzhyk.tv

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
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
 * The TV app updates itself: about a minute after each start it asks the PC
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
    @Volatile private var busy = false
    private var awaitingPermission = false
    private var installOnResume = false
    @Volatile private var justUpdated: String = ""

    /** Once per app start (a minute in, when the page has settled); no periodic checks while it runs. */
    private val firstCheck = Runnable { checkNow() }
    /** An older page never asks to install: after a while the app does it itself (never in the background). */
    private val fallbackInstall = Runnable { install() }

    fun start() {
        justUpdated = detectJustUpdated()
        prefs.lastVersionCode = BuildConfig.VERSION_CODE
        worker.execute { cleanup() }
        ui.postDelayed(firstCheck, FIRST_CHECK_MS)
    }

    fun stop() {
        ui.removeCallbacksAndMessages(null)
        worker.shutdownNow()
    }

    /** The version this start is the first run of (after an update), once; "" otherwise. */
    fun takeJustUpdated(): String = justUpdated.also { justUpdated = "" }

    /** A downloaded, verified update waiting for the user, as JSON; "" when none. */
    fun pendingJson(): String = ready?.let { readyJson(it).toString() } ?: ""

    fun checkNow() {
        if (!prefs.isConfigured || busy) return
        busy = true
        worker.execute {
            try {
                check()
            } catch (e: Exception) {
                Log.w(TAG, "update check failed: ${e.javaClass.simpleName}: ${e.message}")
            } finally {
                busy = false
            }
        }
    }

    /** UI thread: the page (or the fallback) asks to install the waiting update. */
    fun install() {
        val r = ready ?: return
        ui.removeCallbacks(fallbackInstall)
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
            } catch (e: ActivityNotFoundException) {
                Log.w(TAG, "no unknown-apps settings screen on this TV: the installer will ask itself")
            }
        }
        launchInstaller(r)
    }

    /** The page heard about the update and will install it at a good moment itself: no fallback needed. */
    fun ack() = ui.removeCallbacks(fallbackInstall)

    fun onResume() {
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
        }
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
        if (!r.file.isFile) { ready = null; return }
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
        } catch (e: ActivityNotFoundException) {
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, APK_MIME)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
            } catch (e2: ActivityNotFoundException) {
                Log.w(TAG, "no package installer on this TV")
                emit("update.error", JSONObject().put("message", "no installer"))
            }
        }
    }

    // ---- worker thread

    private fun check() {
        val info = fetchLatest() ?: return
        val code = info.optInt("versionCode", 0)
        if (code <= BuildConfig.VERSION_CODE) return
        val version = str(info, "version")
        val url = str(info, "apk_url")
        val sha = str(info, "sha256").lowercase()
        if (!url.startsWith("https://") || !SHA_RE.matches(sha) || !VERSION_RE.matches(version)) {
            Log.w(TAG, "update $version offered without a verifiable https APK: skipped")
            return
        }
        ready?.let { if (it.versionCode == code && it.file.isFile) { announce(it); return } }
        dir.mkdirs()
        val file = File(dir, "zhuzhyk-$version.apk")
        if (!(file.isFile && sha256(file) == sha)) {
            Log.i(TAG, "downloading update $version")
            download(url, file, sha)
        }
        val pkg = activity.packageManager.getPackageArchiveInfo(file.path, 0)
        if (pkg == null || pkg.packageName != activity.packageName || pkg.longVersionCode != code.toLong()) {
            Log.w(TAG, "downloaded APK is not Жужик $version (${pkg?.packageName} ${pkg?.longVersionCode}): deleted")
            file.delete()
            return
        }
        val r = Ready(version, code, file, str(info, "notes").take(2000))
        ready = r
        Log.i(TAG, "update $version downloaded and verified")
        announce(r)
    }

    private fun announce(r: Ready) = ui.post {
        emit("update.ready", readyJson(r))
        ui.removeCallbacks(fallbackInstall)
        ui.postDelayed(fallbackInstall, FALLBACK_INSTALL_MS)
    }

    private fun fetchLatest(): JSONObject? {
        val c = URL("${prefs.httpUrl}/api/update").openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 8_000
            c.readTimeout = 15_000
            c.setRequestProperty("Authorization", "Bearer ${prefs.token}")
            c.setRequestProperty("Accept", "application/json")
            if (c.responseCode != 200) {
                Log.w(TAG, "update check: HTTP ${c.responseCode}")
                return null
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
            if (c.responseCode != 200) throw IllegalStateException("HTTP ${c.responseCode}")
            if (c.url.protocol != "https") throw IllegalStateException("not https: ${c.url.host}")
            val md = MessageDigest.getInstance("SHA-256")
            var total = 0L
            c.inputStream.use { input ->
                part.outputStream().use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > MAX_APK_BYTES) throw IllegalStateException("APK too large")
                        md.update(buf, 0, n)
                        out.write(buf, 0, n)
                    }
                }
            }
            val got = md.digest().toHex()
            if (got != sha) throw SecurityException("SHA-256 mismatch")
            if (!part.renameTo(file)) throw IllegalStateException("cannot move the download")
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
        private const val FIRST_CHECK_MS = 60_000L
        private const val FALLBACK_INSTALL_MS = 20 * 60_000L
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
