package com.talkiwalki.hybrid.transport

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothServerSocket
import android.bluetooth.BluetoothSocket
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.talkiwalki.hybrid.core.Diagnostics
import java.io.IOException
import java.util.UUID

/**
 * Bluetooth Classic (RFCOMM) transport between two phones running TalkiWalki.
 *
 * One device listens (RFCOMM server socket with the app UUID), the other connects to it.
 * Both roles can be active at the same time; the first established link wins.
 * Audio is raw PCM16 16 kHz mono (~256 kbit/s) and therefore needs a reasonably good link.
 */
@SuppressLint("MissingPermission")
class BluetoothTransport(
    private val context: Context,
    diagnostics: Diagnostics
) : FramedTransportBase(ID, diagnostics) {

    private val adapter: BluetoothAdapter? =
        (context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager?)?.adapter

    private var serverSocket: BluetoothServerSocket? = null
    private var acceptThread: Thread? = null

    @Volatile
    private var listening: Boolean = false
    private var discoveryReceiver: BroadcastReceiver? = null
    private val discovered: MutableMap<String, TransportDevice> = LinkedHashMap()

    override fun isSupported(): Boolean = adapter != null

    override fun hasPermissions(): Boolean {
        val needed: List<String> = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            listOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN)
        } else {
            listOf(Manifest.permission.ACCESS_FINE_LOCATION)
        }
        return needed.all { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED }
    }

    private fun ready(): Boolean {
        val a: BluetoothAdapter? = adapter
        if (a == null) {
            notifyError("UNSUPPORTED", "Bluetooth is not available on this device")
            return false
        }
        if (!hasPermissions()) {
            notifyError("PERMISSION_DENIED", "Bluetooth permissions missing")
            return false
        }
        if (!a.isEnabled) {
            notifyError("BLUETOOTH_OFF", "Bluetooth is switched off")
            return false
        }
        return true
    }

    // ---- listening (server role) ----

    override fun startListening(): Boolean {
        if (!ready()) return false
        if (listening) return true
        val a: BluetoothAdapter = adapter ?: return false
        return try {
            val server: BluetoothServerSocket = a.listenUsingRfcommWithServiceRecord("TalkiWalki", APP_UUID)
            serverSocket = server
            listening = true
            val thread = Thread({ acceptLoop(server) }, "tw-bt-accept")
            acceptThread = thread
            thread.start()
            if (state == TransportState.IDLE) updateState(TransportState.LISTENING, null)
            true
        } catch (e: IOException) {
            diagnostics.error(id, "listen failed", e)
            notifyError("LISTEN_FAILED", "Could not open Bluetooth server socket")
            false
        }
    }

    private fun acceptLoop(server: BluetoothServerSocket) {
        while (listening) {
            val socket: BluetoothSocket = try {
                server.accept()
            } catch (e: IOException) {
                if (listening) diagnostics.warn(id, "accept ended: ${e.message}")
                return
            }
            if (isLinkReady()) {
                try {
                    socket.close()
                } catch (_: IOException) {
                }
                continue
            }
            diagnostics.info(id, "Incoming connection accepted")
            reconnectTarget = null
            adoptSocket(socket)
        }
    }

    override fun stopListening() {
        listening = false
        try {
            serverSocket?.close()
        } catch (_: IOException) {
        }
        serverSocket = null
        acceptThread = null
        if (state == TransportState.LISTENING) updateState(TransportState.IDLE, null)
    }

    // ---- discovery ----

    override fun startDiscovery(): Boolean {
        if (!ready()) return false
        val a: BluetoothAdapter = adapter ?: return false
        stopDiscovery()
        discovered.clear()
        for (device: TransportDevice in knownDevices()) {
            discovered[device.id] = device
            notifyDevice(device)
        }
        val receiver: BroadcastReceiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                if (intent == null) return
                when (intent.action) {
                    BluetoothDevice.ACTION_FOUND -> {
                        val device: BluetoothDevice? = if (Build.VERSION.SDK_INT >= 33) {
                            intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
                        } else {
                            @Suppress("DEPRECATION")
                            intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
                        }
                        if (device != null) {
                            val entry: TransportDevice = toTransportDevice(device)
                            discovered[entry.id] = entry
                            notifyDevice(entry)
                        }
                    }
                    BluetoothAdapter.ACTION_DISCOVERY_FINISHED -> {
                        unregisterDiscoveryReceiver()
                        if (state == TransportState.DISCOVERING) {
                            updateState(if (listening) TransportState.LISTENING else TransportState.IDLE, null)
                        }
                        notifyDiscoveryFinished()
                    }
                }
            }
        }
        val filter = IntentFilter()
        filter.addAction(BluetoothDevice.ACTION_FOUND)
        filter.addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED)
        discoveryReceiver = receiver
        ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        val started: Boolean = a.startDiscovery()
        if (!started) {
            unregisterDiscoveryReceiver()
            notifyError("DISCOVERY_FAILED", "Bluetooth discovery could not be started")
            return false
        }
        if (!isLinkReady()) updateState(TransportState.DISCOVERING, null)
        return true
    }

    override fun stopDiscovery() {
        try {
            if (adapter?.isDiscovering == true && hasPermissions()) adapter.cancelDiscovery()
        } catch (_: SecurityException) {
        }
        unregisterDiscoveryReceiver()
        if (state == TransportState.DISCOVERING) {
            updateState(if (listening) TransportState.LISTENING else TransportState.IDLE, null)
        }
    }

    private fun unregisterDiscoveryReceiver() {
        val r: BroadcastReceiver? = discoveryReceiver
        discoveryReceiver = null
        if (r != null) {
            try {
                context.unregisterReceiver(r)
            } catch (_: IllegalArgumentException) {
            }
        }
    }

    override fun knownDevices(): List<TransportDevice> {
        val a: BluetoothAdapter = adapter ?: return emptyList()
        if (!hasPermissions()) return emptyList()
        return try {
            a.bondedDevices.map { toTransportDevice(it) }
        } catch (_: SecurityException) {
            emptyList()
        }
    }

    private fun toTransportDevice(device: BluetoothDevice): TransportDevice {
        val name: String = try {
            device.name ?: device.address
        } catch (_: SecurityException) {
            device.address
        }
        return TransportDevice(device.address, name, device.bondState == BluetoothDevice.BOND_BONDED, device.address)
    }

    // ---- connecting (client role) ----

    override fun doConnect(deviceId: String): Boolean {
        if (!ready()) return false
        val a: BluetoothAdapter = adapter ?: return false
        if (!BluetoothAdapter.checkBluetoothAddress(deviceId)) {
            notifyError("INVALID_ADDRESS", "Invalid Bluetooth address")
            return false
        }
        val remote: BluetoothDevice = a.getRemoteDevice(deviceId)
        stopDiscovery()
        updateState(TransportState.CONNECTING, deviceId)
        val thread = Thread({
            try {
                val socket: BluetoothSocket = remote.createRfcommSocketToServiceRecord(APP_UUID)
                try {
                    socket.connect()
                } catch (e: IOException) {
                    try {
                        socket.close()
                    } catch (_: IOException) {
                    }
                    throw e
                }
                adoptSocket(socket)
            } catch (e: IOException) {
                diagnostics.warn(id, "connect failed: ${e.message}")
                onConnectAttemptFailed("Could not connect: ${e.message}")
            } catch (e: SecurityException) {
                onConnectAttemptFailed("Bluetooth permission missing")
            }
        }, "tw-bt-connect")
        thread.start()
        return true
    }

    private fun adoptSocket(socket: BluetoothSocket) {
        val connection = FramedConnection(socket.inputStream, socket.outputStream, socket, this, diagnostics)
        attach(connection)
    }

    override fun disconnect() {
        userRequestedDisconnect = true
        reconnectTarget = null
        mainHandler.removeCallbacksAndMessages(null)
        closeConnection("user disconnect")
        updateState(if (listening) TransportState.LISTENING else TransportState.IDLE, null)
    }

    override fun release() {
        stopDiscovery()
        stopListening()
        disconnect()
        updateState(TransportState.IDLE, null)
    }

    companion object {
        const val ID: String = "bluetooth"
        val APP_UUID: UUID = UUID.fromString("7b0f4c52-3c1d-4f6a-9e0b-5a2d1c7e8f10")
    }
}
