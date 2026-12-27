package com.talkiwalki.hybrid

import com.talkiwalki.hybrid.security.Validation
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ValidationTest {
    @Test
    fun serverUrlRequiresHttps() {
        assertEquals("https://talki.example.org", Validation.normalizeServerUrl("https://talki.example.org/", false))
        assertNull(Validation.normalizeServerUrl("http://talki.example.org", false))
        assertNull(Validation.normalizeServerUrl("ftp://talki.example.org", false))
        assertNull(Validation.normalizeServerUrl("https://user:pw@talki.example.org", false))
        assertNull(Validation.normalizeServerUrl("javascript:alert(1)", false))
        assertEquals("", Validation.normalizeServerUrl("   ", false))
    }

    @Test
    fun cleartextOnlyForLocalDebugHosts() {
        assertEquals("http://10.0.2.2:3000", Validation.normalizeServerUrl("http://10.0.2.2:3000", true))
        assertNull(Validation.normalizeServerUrl("http://talki.example.org", true))
    }

    @Test
    fun bluetoothAddress() {
        assertTrue(Validation.isValidBluetoothAddress("AA:BB:CC:00:11:22"))
        assertFalse(Validation.isValidBluetoothAddress("AA:BB:CC:00:11"))
        assertFalse(Validation.isValidBluetoothAddress("../etc/passwd"))
    }

    @Test
    fun languageCodes() {
        assertTrue(Validation.isValidLanguage("de"))
        assertTrue(Validation.isValidLanguage("ar"))
        assertTrue(Validation.isValidLanguage("pt-BR"))
        assertTrue(Validation.isValidLanguage("auto"))
        assertFalse(Validation.isValidLanguage("../de"))
        assertFalse(Validation.isValidLanguage("<script>"))
    }

    @Test
    fun displayNameIsSanitized() {
        assertEquals("Anna", Validation.sanitizeDisplayName("  Anna\u0000\n "))
        assertEquals(32, Validation.sanitizeDisplayName("x".repeat(100)).length)
    }
}
