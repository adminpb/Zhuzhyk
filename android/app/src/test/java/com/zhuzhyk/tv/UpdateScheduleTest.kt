package com.zhuzhyk.tv

import org.junit.Assert.*
import org.junit.Test

class UpdateScheduleTest {
    @Test fun launchAndResume() {
        val schedule = UpdateSchedule()
        assertFalse(schedule.onResume(0))
        assertEquals(60_000L, UpdateSchedule.FIRST)
        assertEquals(14_400_000L, UpdateSchedule.PERIOD)
        assertTrue(schedule.onResume(30_000)) // slept before startup check
        schedule.checked(35_000)
        assertFalse(schedule.onResume(40_000))
        assertTrue(schedule.onResume(125_000))
        schedule.checked(130_000)
        assertTrue(schedule.onResume(130_000 + UpdateSchedule.PERIOD))
    }
}
