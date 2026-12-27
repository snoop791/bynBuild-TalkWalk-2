package com.talkiwalki.hybrid.data

import android.content.Context
import android.content.SharedPreferences
import com.talkiwalki.hybrid.BuildConfig
import com.talkiwalki.hybrid.security.Validation
import org.json.JSONObject

/** Non-sensitive user settings. Every write is validated; secrets live in SessionManager. */
class SettingsRepository(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    var language: String
        get() = prefs.getString("language", "auto") ?: "auto"
        private set(value) {
            prefs.edit().putString("language", value).apply()
        }

    var serverUrl: String
        get() = prefs.getString("serverUrl", "") ?: ""
        private set(value) {
            prefs.edit().putString("serverUrl", value).apply()
        }

    var displayName: String
        get() = prefs.getString("displayName", "") ?: ""
        private set(value) {
            prefs.edit().putString("displayName", value).apply()
        }

    /** Returns null on success or an error code. */
    fun set(key: String, value: String): String? {
        when (key) {
            "language" -> {
                if (!Validation.isValidLanguage(value)) return "INVALID_LANGUAGE"
                language = value
            }
            "serverUrl" -> {
                val normalized: String = Validation.normalizeServerUrl(value, BuildConfig.DEBUG)
                    ?: return "INVALID_SERVER_URL"
                serverUrl = normalized
            }
            "displayName" -> displayName = Validation.sanitizeDisplayName(value)
            else -> return "UNKNOWN_SETTING"
        }
        return null
    }

    fun toJson(): JSONObject {
        val o = JSONObject()
        o.put("language", language)
        o.put("serverUrl", serverUrl)
        o.put("displayName", displayName)
        return o
    }
}
