package com.talkiwalki.hybrid.security

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultCallback
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import com.talkiwalki.hybrid.core.Diagnostics

enum class PermissionGroup(val key: String) {
    AUDIO("audio"),
    NOTIFICATIONS("notifications"),
    BLUETOOTH("bluetooth"),
    WIFI_DIRECT("wifi");

    companion object {
        fun fromKey(key: String): PermissionGroup? = values().firstOrNull { it.key == key }
    }
}

fun interface PermissionCallback {
    fun onResult(group: PermissionGroup, granted: Boolean)
}

/**
 * Central place for runtime permissions. Permissions are requested per feature group and only when
 * the user opens the feature (never all at app start), so the purpose is always clear.
 * Must be constructed in Activity.onCreate (the result launcher has to be registered early).
 */
class PermissionManager(
    private val activity: ComponentActivity,
    private val diagnostics: Diagnostics
) {
    private class Request(val group: PermissionGroup, val callback: PermissionCallback)

    private val queue: ArrayDeque<Request> = ArrayDeque()
    private var inFlight: Request? = null

    private val resultCallback: ActivityResultCallback<Map<String, Boolean>> =
        ActivityResultCallback<Map<String, Boolean>> { _: Map<String, Boolean> ->
            val current: Request? = inFlight
            inFlight = null
            if (current != null) {
                val granted: Boolean = isGranted(current.group)
                diagnostics.info("Permissions", "${current.group.key}: ${if (granted) "granted" else "denied"}")
                current.callback.onResult(current.group, granted)
            }
            processQueue()
        }

    private val launcher: ActivityResultLauncher<Array<String>> =
        activity.registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions(), resultCallback)

    fun permissionsFor(group: PermissionGroup): List<String> = when (group) {
        PermissionGroup.AUDIO -> listOf(Manifest.permission.RECORD_AUDIO)
        PermissionGroup.NOTIFICATIONS ->
            if (Build.VERSION.SDK_INT >= 33) listOf(Manifest.permission.POST_NOTIFICATIONS) else emptyList()
        PermissionGroup.BLUETOOTH ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                listOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN)
            } else {
                listOf(Manifest.permission.ACCESS_FINE_LOCATION)
            }
        PermissionGroup.WIFI_DIRECT ->
            if (Build.VERSION.SDK_INT >= 33) {
                listOf(Manifest.permission.NEARBY_WIFI_DEVICES)
            } else {
                listOf(Manifest.permission.ACCESS_FINE_LOCATION)
            }
    }

    fun isGranted(group: PermissionGroup): Boolean =
        permissionsFor(group).all {
            ContextCompat.checkSelfPermission(activity, it) == PackageManager.PERMISSION_GRANTED
        }

    fun request(group: PermissionGroup, callback: PermissionCallback) {
        if (isGranted(group)) {
            callback.onResult(group, true)
            return
        }
        queue.addLast(Request(group, callback))
        processQueue()
    }

    private fun processQueue() {
        if (inFlight != null) return
        val next: Request = queue.removeFirstOrNull() ?: return
        inFlight = next
        launcher.launch(permissionsFor(next.group).toTypedArray())
    }
}
