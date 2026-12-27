package com.talkiwalki.hybrid.transport

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import com.talkiwalki.hybrid.core.Diagnostics
import com.talkiwalki.hybrid.core.EventHub
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Native side of the online mode.
 *
 * The real-time audio of the online mode is carried by WebRTC inside the WebView (see
 * assets/js/online.js) and the signalling backend (see /backend). This class provides what only
 * native code can: reliable network state (Wi-Fi / cellular / offline) and a genuine backend
 * reachability check. It does NOT move audio itself.
 */
class OnlineTransport(
    private val context: Context,
    private val diagnostics: Diagnostics,
    private val hub: EventHub
) {
    private val connectivity: ConnectivityManager =
        context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

    private var registered: Boolean = false

    private val callback: ConnectivityManager.NetworkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            hub.emit("network", networkStatus())
        }

        override fun onLost(network: Network) {
            hub.emit("network", networkStatus())
        }

        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
            hub.emit("network", networkStatus())
        }
    }

    fun start() {
        if (registered) return
        try {
            connectivity.registerDefaultNetworkCallback(callback)
            registered = true
        } catch (e: Exception) {
            diagnostics.error("Online", "Network callback registration failed", e)
        }
    }

    fun stop() {
        if (!registered) return
        try {
            connectivity.unregisterNetworkCallback(callback)
        } catch (_: IllegalArgumentException) {
        }
        registered = false
    }

    fun networkStatus(): JSONObject {
        val result = JSONObject()
        val network: Network? = connectivity.activeNetwork
        val caps: NetworkCapabilities? = if (network != null) connectivity.getNetworkCapabilities(network) else null
        val online: Boolean = caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        val validated: Boolean = caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        val type: String = when {
            caps == null -> "none"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
            else -> "other"
        }
        result.put("online", online)
        result.put("validated", validated)
        result.put("type", type)
        return result
    }

    /** Blocking HTTP request to {serverUrl}/api/health. Must be called off the main thread. */
    fun checkBackend(serverUrl: String): JSONObject {
        val result = JSONObject()
        val started: Long = System.currentTimeMillis()
        try {
            val connection: HttpURLConnection = URL(serverUrl.trimEnd('/') + "/api/health").openConnection() as HttpURLConnection
            connection.connectTimeout = 5000
            connection.readTimeout = 5000
            connection.requestMethod = "GET"
            val code: Int = connection.responseCode
            connection.disconnect()
            result.put("ok", code in 200..299)
            result.put("status", code)
        } catch (e: Exception) {
            diagnostics.warn("Online", "Backend check failed: ${e.javaClass.simpleName}")
            result.put("ok", false)
            result.put("error", e.javaClass.simpleName)
        }
        result.put("latencyMs", System.currentTimeMillis() - started)
        return result
    }
}
