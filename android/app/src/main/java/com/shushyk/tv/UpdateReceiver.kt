package com.shushyk.tv

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * The app was just replaced by a newer APK that Жужик downloaded himself: bring him back on screen, so he can
 * say he has updated. Android 9 allows this start; newer Android may block it (then the installer's "Open" does it).
 */
class UpdateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (!UpdateChecker.takeInstallMark(context)) return
        try {
            context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: Exception) {
            Log.w("SHUSHYK-UPDATE", "could not restart after the update: ${e.message}")
        }
    }
}
