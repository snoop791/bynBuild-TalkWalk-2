package com.talkiwalki.hybrid.security

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.talkiwalki.hybrid.core.Diagnostics
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** AES-256-GCM encryption with a non-exportable key held in the Android Keystore. */
class SecureStore(private val alias: String) {
    private fun key(): SecretKey {
        val keyStore: KeyStore = KeyStore.getInstance("AndroidKeyStore")
        keyStore.load(null)
        val existing: KeyStore.Entry? = keyStore.getEntry(alias, null)
        if (existing is KeyStore.SecretKeyEntry) return existing.secretKey
        val generator: KeyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return generator.generateKey()
    }

    fun encrypt(plain: String): String {
        val cipher: Cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val iv: ByteArray = cipher.iv
        val data: ByteArray = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(iv + data, Base64.NO_WRAP)
    }

    fun decrypt(encoded: String): String {
        val all: ByteArray = Base64.decode(encoded, Base64.NO_WRAP)
        val iv: ByteArray = all.copyOfRange(0, 12)
        val data: ByteArray = all.copyOfRange(12, all.size)
        val cipher: Cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
        return String(cipher.doFinal(data), Charsets.UTF_8)
    }
}

/**
 * Persists the login session (opaque server token) encrypted with the Keystore.
 * The token is never written to logs. If decryption fails (e.g. key invalidated) the session is dropped.
 */
class SessionManager(
    context: Context,
    private val diagnostics: Diagnostics
) {
    private val prefs: SharedPreferences = context.getSharedPreferences("session", Context.MODE_PRIVATE)
    private val store = SecureStore("talkiwalki_session_key")

    fun save(value: String): Boolean {
        if (value.length > Validation.MAX_SESSION_LENGTH) return false
        return try {
            prefs.edit().putString("blob", store.encrypt(value)).apply()
            true
        } catch (e: Exception) {
            diagnostics.error("Session", "Could not store session securely", e)
            false
        }
    }

    fun load(): String? {
        val blob: String = prefs.getString("blob", null) ?: return null
        return try {
            store.decrypt(blob)
        } catch (e: Exception) {
            diagnostics.warn("Session", "Stored session unreadable, clearing")
            clear()
            null
        }
    }

    fun clear() {
        prefs.edit().remove("blob").apply()
    }
}
