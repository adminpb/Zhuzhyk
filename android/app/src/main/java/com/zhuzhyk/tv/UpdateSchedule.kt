package com.zhuzhyk.tv

/** All times are monotonic (elapsedRealtime includes standby). Run only in foreground. */
internal class UpdateSchedule {
    private var lastCheck: Long? = null
    private var resumed = false

    fun checked(now: Long) { lastCheck = now }

    fun onResume(now: Long): Boolean {
        if (!resumed) {
            resumed = true
            return false // the initial one-minute timer owns cold start
        }
        return dueAfterWake(now)
    }

    fun dueAfterWake(now: Long): Boolean {
        val last = lastCheck
        return last == null || now - last >= WAKE_GAP
    }

    companion object {
        const val FIRST = 60_000L
        const val PERIOD = 4 * 60 * 60_000L
        const val WAKE_DELAY = 5_000L
        const val WAKE_GAP = 90_000L
    }
}
