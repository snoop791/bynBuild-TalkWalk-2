package com.talkiwalki.hybrid.security

import java.net.URI

/** Pure input validation used by the JS bridge and settings (unit-tested, no Android dependencies). */
object Validation {
    private val LANGUAGE = Regex("^[a-z]{2,3}(-[A-Za-z]{2,4})?$")
    private val BT_ADDRESS = Regex("^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$")
    private val TRANSPORT_ID = Regex("^[a-z]{3,16}$")

    const val MAX_NAME_LENGTH: Int = 32
    const val MAX_MESSAGE_LENGTH: Int = 8192
    const val MAX_SESSION_LENGTH: Int = 4096

    fun isValidLanguage(value: String): Boolean = value == "auto" || LANGUAGE.matches(value)

    fun isValidBluetoothAddress(value: String): Boolean = BT_ADDRESS.matches(value)

    fun isValidTransportId(value: String): Boolean = TRANSPORT_ID.matches(value)

    /** Removes control characters, trims and limits the length of a display name. */
    fun sanitizeDisplayName(value: String): String {
        val cleaned: String = value.filter { !it.isISOControl() }.trim()
        return if (cleaned.length > MAX_NAME_LENGTH) cleaned.substring(0, MAX_NAME_LENGTH) else cleaned
    }

    /**
     * Accepts only absolute https URLs without credentials, query or fragment. Plain http is only
     * accepted when [allowCleartextLocal] is true (debug builds) and the host is a local one.
     * Returns the normalised URL without trailing slash, or null if invalid. An empty string is valid
     * and means "not configured".
     */
    fun normalizeServerUrl(input: String, allowCleartextLocal: Boolean): String? {
        val trimmed: String = input.trim()
        if (trimmed.isEmpty()) return ""
        if (trimmed.length > 200) return null
        val uri: URI = try {
            URI(trimmed)
        } catch (_: Exception) {
            return null
        }
        val scheme: String = uri.scheme?.lowercase() ?: return null
        val host: String = uri.host ?: return null
        if (uri.userInfo != null || uri.query != null || uri.fragment != null) return null
        val local: Boolean = host == "localhost" || host == "10.0.2.2"
        val ok: Boolean = scheme == "https" || (scheme == "http" && allowCleartextLocal && local)
        if (!ok) return null
        return trimmed.trimEnd('/')
    }
}
