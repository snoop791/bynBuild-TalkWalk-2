package com.talkiwalki.hybrid.radio

import android.content.Context
import org.json.JSONObject

enum class RadioLink { BLUETOOTH, USB }

enum class Compatibility { SUPPORTED, NOT_SUPPORTED }

/** Raw, hardware-reported information about a candidate device. */
data class RadioDeviceInfo(
    val id: String,
    val name: String,
    val link: RadioLink,
    val vendorId: Int?,
    val productId: Int?,
    val details: Map<String, String>
)

/** A candidate device together with the result of the compatibility check. */
data class RadioDevice(
    val info: RadioDeviceInfo,
    val compatibility: Compatibility,
    val profileId: String?,
    val reason: String
) {
    fun toJson(): JSONObject {
        val o = JSONObject()
        o.put("id", info.id)
        o.put("name", info.name)
        o.put("link", info.link.name.lowercase())
        o.put("vendorId", info.vendorId ?: JSONObject.NULL)
        o.put("productId", info.productId ?: JSONObject.NULL)
        o.put("compatibility", compatibility.name)
        o.put("profileId", profileId ?: JSONObject.NULL)
        o.put("reason", reason)
        val d = JSONObject()
        for ((k: String, v: String) in info.details) d.put(k, v)
        o.put("details", d)
        return o
    }
}

fun interface RadioAudioListener {
    fun onAudio(frame: ByteArray)
}

/** An open connection to a supported radio, created by a [RadioProfile]. */
interface RadioSession {
    fun setAudioListener(listener: RadioAudioListener?)
    fun sendAudio(frame: ByteArray): Boolean
    fun close()
}

/**
 * Driver description for ONE documented radio model (or family). A profile may only be added if
 * the manufacturer documents the interface (protocol or official SDK) and the device may be used
 * legally. Matching is done on hard identifiers (USB VID/PID, Bluetooth name prefix/UUID) -
 * never on "looks like a radio".
 */
interface RadioProfile {
    val id: String
    val displayName: String
    val link: RadioLink
    val documentation: String

    fun matches(info: RadioDeviceInfo): Boolean

    fun open(context: Context, info: RadioDeviceInfo): RadioSession?
}

/**
 * Registry of supported radios. It is intentionally EMPTY in this release: no radio model has
 * been implemented and verified against a documented interface yet. See docs/RADIO_PROFILES.md.
 */
object RadioProfiles {
    val all: List<RadioProfile> = emptyList()

    fun find(info: RadioDeviceInfo): RadioProfile? = all.firstOrNull { it.link == info.link && it.matches(info) }
}

data class RadioConnectResult(val ok: Boolean, val code: String, val message: String) {
    fun toJson(): JSONObject {
        val o = JSONObject()
        o.put("ok", ok)
        o.put("code", code)
        o.put("message", message)
        return o
    }
}

interface RadioAdapter {
    val link: RadioLink
    fun scan(): List<RadioDevice>
    fun connect(deviceId: String): RadioConnectResult
    fun disconnect()
    fun connectedDeviceId(): String?
    fun diagnose(deviceId: String): List<String>
}

internal fun classify(info: RadioDeviceInfo): RadioDevice {
    val profile: RadioProfile? = RadioProfiles.find(info)
    return if (profile != null) {
        RadioDevice(info, Compatibility.SUPPORTED, profile.id, "Supported by profile: ${profile.displayName}")
    } else {
        RadioDevice(
            info,
            Compatibility.NOT_SUPPORTED,
            null,
            "No documented protocol/SDK profile exists for this device"
        )
    }
}
