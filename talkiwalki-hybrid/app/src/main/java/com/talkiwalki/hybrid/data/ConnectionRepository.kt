package com.talkiwalki.hybrid.data

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject

/** Remembers the last device per transport for quick reconnection. Contains no secrets. */
class ConnectionRepository(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("connections", Context.MODE_PRIVATE)

    fun saveLast(transportId: String, deviceId: String, name: String) {
        prefs.edit()
            .putString("$transportId.id", deviceId)
            .putString("$transportId.name", name.take(64))
            .apply()
    }

    fun last(transportId: String): JSONObject? {
        val id: String = prefs.getString("$transportId.id", null) ?: return null
        val o = JSONObject()
        o.put("id", id)
        o.put("name", prefs.getString("$transportId.name", id))
        return o
    }

    fun clear() {
        prefs.edit().clear().apply()
    }
}
