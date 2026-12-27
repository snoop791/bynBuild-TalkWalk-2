package com.talkiwalki.hybrid.radio

import android.content.Context
import com.talkiwalki.hybrid.core.Diagnostics
import com.talkiwalki.hybrid.core.EventHub
import org.json.JSONArray
import org.json.JSONObject

/** Entry point for external radios (Bluetooth and USB). Only devices with a profile can connect. */
class RadioManager(
    context: Context,
    private val diagnostics: Diagnostics,
    hub: EventHub
) {
    val bluetooth: BluetoothRadioAdapter = BluetoothRadioAdapter(context, diagnostics)
    val usb: UsbRadioAdapter = UsbRadioAdapter(context, diagnostics, hub)

    fun adapter(link: String): RadioAdapter? = when (link) {
        "bluetooth" -> bluetooth
        "usb" -> usb
        else -> null
    }

    fun scanAll(): JSONArray {
        val array = JSONArray()
        for (d: RadioDevice in bluetooth.scan() + usb.scan()) array.put(d.toJson())
        diagnostics.info("Radio", "Scan finished: ${array.length()} candidate device(s)")
        return array
    }

    fun profilesJson(): JSONArray {
        val array = JSONArray()
        for (p: RadioProfile in RadioProfiles.all) {
            val o = JSONObject()
            o.put("id", p.id)
            o.put("name", p.displayName)
            o.put("link", p.link.name.lowercase())
            o.put("documentation", p.documentation)
            array.put(o)
        }
        return array
    }

    fun shutdown() {
        bluetooth.disconnect()
        usb.disconnect()
    }
}
