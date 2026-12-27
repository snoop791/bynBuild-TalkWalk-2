package com.talkiwalki.hybrid

import com.talkiwalki.hybrid.core.AudioConfig
import com.talkiwalki.hybrid.core.AudioEngine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AudioLevelTest {
    @Test
    fun frameSizeMatches20msAt16kHz() {
        assertEquals(640, AudioConfig.FRAME_BYTES)
    }

    @Test
    fun silenceHasZeroLevel() {
        assertEquals(0f, AudioEngine.computeLevel(ByteArray(AudioConfig.FRAME_BYTES)), 0f)
    }

    @Test
    fun loudSignalHasHighLevel() {
        val frame = ByteArray(AudioConfig.FRAME_BYTES)
        var i = 0
        while (i < frame.size) {
            val sample = if ((i / 2) % 2 == 0) 20000 else -20000
            frame[i] = (sample and 0xFF).toByte()
            frame[i + 1] = ((sample shr 8) and 0xFF).toByte()
            i += 2
        }
        assertTrue(AudioEngine.computeLevel(frame) > 0.9f)
    }
}
