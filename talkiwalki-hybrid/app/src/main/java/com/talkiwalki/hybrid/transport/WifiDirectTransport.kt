package com.talkiwalki.hybrid.transport

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.wifi.WpsInfo
import android.net.wifi.p2p.WifiP2pConfig
import android.net.wifi.p2p.WifiP2pDevice
import android.net.wifi.p2p.WifiP2pDeviceList
import android.net.wifi.p2p.WifiP2pInfo
import android.net.wifi.p2p.WifiP2pManager
import android.os.Build
import android.os.Looper
import androidx.core.content.ContextCompat
import com.talkiwalki.hybrid.core.Diagnostics
import java.io.IOException
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket

/**
 * Wi-Fi Direct transport: peer discovery and group formation through WifiP2pManager, then a TCP
 * socket between group owner (server) and client carrying the same framed audio protocol as the
 * Bluetooth transport. Works without any internet connection.
 *
 * Status: implemented, NOT yet verified on two physical devices (see docs/FEATURE_STATUS.md).
 */
@SuppressLint("MissingPermission")
class WifiDirectTransport(
    private val context: Context,
    diagnostics: Diagnostics
) : FramedTransportBase(ID, diagnostics) {

    private val manager: WifiP2pManager? = context.getSystemService(Context.WIFI_P2P_SERVICE) as WifiP2pManager?
    private var channel: WifiP2pManager.Channel? = null
    private var receiver: BroadcastReceiver? = null
    private var serverSocket: ServerSocket? = null
    private var linkThread: Thread? = null

    @Volatile
    private var linkStarting: Boolean = false

    @Volatile
    private var wifiP2pEnabled: Boolean = true
    private val peers: MutableMap<String, TransportDevice> = LinkedHashMap()

    override fun isSupported(): Boolean =
        manager != null && context.packageManager.hasSystemFeature(PackageManager.FEATURE_WIFI_DIRECT)

    override fun hasPermissions(): Boolean {
        val needed: String = if (Build.VERSION.SDK_INT >= 33) {
            Manifest.permission.NEARBY_WIFI_DEVICES
        } else {
            Manifest.permission.ACCESS_FINE_LOCATION
        }
        return ContextCompat.checkSelfPermission(context, needed) == PackageManager.PERMISSION_GRANTED
    }

    private fun ensureChannel(): WifiP2pManager.Channel? {
        val m: WifiP2pManager = manager ?: return null
        var c: WifiP2pManager.Channel? = channel
        if (c == null) {
            c = m.initialize(context, Looper.getMainLooper(), null)
            channel = c
        }
        if (receiver == null) {
            val r: BroadcastReceiver = object : BroadcastReceiver() {
                override fun onReceive(ctx: Context?, intent: Intent?) {
                    handleBroadcast(intent)
                }
            }
            val filter = IntentFilter()
            filter.addAction(WifiP2pManager.WIFI_P2P_STATE_CHANGED_ACTION)
            filter.addAction(WifiP2pManager.WIFI_P2P_PEERS_CHANGED_ACTION)
            filter.addAction(WifiP2pManager.WIFI_P2P_CONNECTION_CHANGED_ACTION)
            ContextCompat.registerReceiver(context, r, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
            receiver = r
        }
        return c
    }

    private fun ready(): Boolean {
        if (!isSupported()) {
            notifyError("UNSUPPORTED", "Wi-Fi Direct is not available on this device")
            return false
        }
        if (!hasPermissions()) {
            notifyError("PERMISSION_DENIED", "Wi-Fi Direct permissions missing")
            return false
        }
        if (ensureChannel() == null) {
            notifyError("UNSUPPORTED", "Wi-Fi Direct channel could not be created")
            return false
        }
        if (!wifiP2pEnabled) {
            notifyError("WIFI_OFF", "Wi-Fi is switched off")
            return false
        }
        return true
    }

    private fun handleBroadcast(intent: Intent?) {
        val m: WifiP2pManager = manager ?: return
        val c: WifiP2pManager.Channel = channel ?: return
        when (intent?.action) {
            WifiP2pManager.WIFI_P2P_STATE_CHANGED_ACTION -> {
                val s: Int = intent.getIntExtra(WifiP2pManager.EXTRA_WIFI_STATE, -1)
                wifiP2pEnabled = s == WifiP2pManager.WIFI_P2P_STATE_ENABLED
            }
            WifiP2pManager.WIFI_P2P_PEERS_CHANGED_ACTION -> {
                if (hasPermissions()) {
                    m.requestPeers(c, object : WifiP2pManager.PeerListListener {
                        override fun onPeersAvailable(list: WifiP2pDeviceList?) {
                            if (list == null) return
                            for (d: WifiP2pDevice in list.deviceList) {
                                val entry = TransportDevice(
                                    d.deviceAddress,
                                    if (d.deviceName.isNullOrEmpty()) d.deviceAddress else d.deviceName,
                                    d.status == WifiP2pDevice.CONNECTED,
                                    statusName(d.status)
                                )
                                peers[entry.id] = entry
                                notifyDevice(entry)
                            }
                        }
                    })
                }
            }
            WifiP2pManager.WIFI_P2P_CONNECTION_CHANGED_ACTION -> {
                m.requestConnectionInfo(c, object : WifiP2pManager.ConnectionInfoListener {
                    override fun onConnectionInfoAvailable(info: WifiP2pInfo?) {
                        onConnectionInfo(info)
                    }
                })
            }
        }
    }

    private fun statusName(status: Int): String = when (status) {
        WifiP2pDevice.CONNECTED -> "connected"
        WifiP2pDevice.INVITED -> "invited"
        WifiP2pDevice.FAILED -> "failed"
        WifiP2pDevice.AVAILABLE -> "available"
        else -> "unavailable"
    }

    private fun onConnectionInfo(info: WifiP2pInfo?) {
        if (info == null) return
        if (!info.groupFormed) {
            if (isLinkReady()) closeConnection("group dissolved")
            return
        }
        if (isLinkReady() || linkStarting) return
        linkStarting = true
        if (info.isGroupOwner) {
            reconnectTarget = null
            val thread = Thread({ serveAsGroupOwner() }, "tw-wd-server")
            linkThread = thread
            thread.start()
        } else {
            val host: String = info.groupOwnerAddress?.hostAddress ?: run {
                linkStarting = false
                return
            }
            val thread = Thread({ connectToOwner(host) }, "tw-wd-client")
            linkThread = thread
            thread.start()
        }
    }

    private fun serveAsGroupOwner() {
        try {
            val server = ServerSocket(PORT)
            serverSocket = server
            server.soTimeout = ACCEPT_TIMEOUT_MS
            val socket: Socket = server.accept()
            socket.tcpNoDelay = true
            adopt(socket)
        } catch (e: IOException) {
            diagnostics.warn(id, "group owner accept failed: ${e.message}")
            notifyError("LINK_FAILED", "No peer connected to the group")
        } finally {
            try {
                serverSocket?.close()
            } catch (_: IOException) {
            }
            serverSocket = null
            linkStarting = false
        }
    }

    private fun connectToOwner(host: String) {
        var lastError: String? = null
        var attempt = 0
        while (attempt < 5) {
            attempt++
            try {
                val socket = Socket()
                socket.tcpNoDelay = true
                socket.connect(InetSocketAddress(host, PORT), 3000)
                adopt(socket)
                linkStarting = false
                return
            } catch (e: IOException) {
                lastError = e.message
                try {
                    Thread.sleep(1000)
                } catch (_: InterruptedException) {
                    break
                }
            }
        }
        linkStarting = false
        onConnectAttemptFailed("Could not open socket to group owner: $lastError")
    }

    private fun adopt(socket: Socket) {
        attach(FramedConnection(socket.getInputStream(), socket.getOutputStream(), socket, this, diagnostics))
    }

    override fun onClosed(reason: String?) {
        linkStarting = false
        super.onClosed(reason)
    }

    // ---- Transport API ----

    override fun startListening(): Boolean {
        // Wi-Fi Direct peers become reachable through discovery; the group owner socket is
        // opened automatically once a group has been formed.
        if (!ready()) return false
        if (state == TransportState.IDLE) updateState(TransportState.LISTENING, null)
        return true
    }

    override fun stopListening() {
        if (state == TransportState.LISTENING) updateState(TransportState.IDLE, null)
    }

    override fun startDiscovery(): Boolean {
        if (!ready()) return false
        val m: WifiP2pManager = manager ?: return false
        val c: WifiP2pManager.Channel = channel ?: return false
        peers.clear()
        m.discoverPeers(c, object : WifiP2pManager.ActionListener {
            override fun onSuccess() {
                if (!isLinkReady()) updateState(TransportState.DISCOVERING, null)
            }

            override fun onFailure(reason: Int) {
                notifyError("DISCOVERY_FAILED", "Wi-Fi Direct discovery failed (code $reason)")
            }
        })
        return true
    }

    override fun stopDiscovery() {
        val m: WifiP2pManager = manager ?: return
        val c: WifiP2pManager.Channel = channel ?: return
        m.stopPeerDiscovery(c, null)
        if (state == TransportState.DISCOVERING) updateState(TransportState.IDLE, null)
        notifyDiscoveryFinished()
    }

    override fun knownDevices(): List<TransportDevice> = peers.values.toList()

    override fun doConnect(deviceId: String): Boolean {
        if (!ready()) return false
        val m: WifiP2pManager = manager ?: return false
        val c: WifiP2pManager.Channel = channel ?: return false
        val config = WifiP2pConfig()
        config.deviceAddress = deviceId
        config.wps.setup = WpsInfo.PBC
        updateState(TransportState.CONNECTING, deviceId)
        m.connect(c, config, object : WifiP2pManager.ActionListener {
            override fun onSuccess() {
                diagnostics.info(id, "Connection request sent")
            }

            override fun onFailure(reason: Int) {
                onConnectAttemptFailed("Wi-Fi Direct connect failed (code $reason)")
            }
        })
        return true
    }

    override fun disconnect() {
        userRequestedDisconnect = true
        reconnectTarget = null
        mainHandler.removeCallbacksAndMessages(null)
        closeConnection("user disconnect")
        val m: WifiP2pManager? = manager
        val c: WifiP2pManager.Channel? = channel
        if (m != null && c != null && hasPermissions()) {
            m.removeGroup(c, null)
        }
        updateState(TransportState.IDLE, null)
    }

    override fun release() {
        disconnect()
        val r: BroadcastReceiver? = receiver
        receiver = null
        if (r != null) {
            try {
                context.unregisterReceiver(r)
            } catch (_: IllegalArgumentException) {
            }
        }
        if (Build.VERSION.SDK_INT >= 27) {
            channel?.close()
        }
        channel = null
    }

    companion object {
        const val ID: String = "wifidirect"
        const val PORT: Int = 8988
        const val ACCEPT_TIMEOUT_MS: Int = 60000
    }
}
