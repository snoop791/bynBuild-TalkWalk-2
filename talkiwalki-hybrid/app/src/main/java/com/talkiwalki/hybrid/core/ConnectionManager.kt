package com.talkiwalki.hybrid.core

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.talkiwalki.hybrid.data.ConnectionRepository
import com.talkiwalki.hybrid.transport.BluetoothTransport
import com.talkiwalki.hybrid.transport.Transport
import com.talkiwalki.hybrid.transport.TransportDevice
import com.talkiwalki.hybrid.transport.TransportListener
import com.talkiwalki.hybrid.transport.TransportState
import com.talkiwalki.hybrid.transport.WifiDirectTransport
import org.json.JSONObject

/** Outgoing side of a link, used by the PTT controller. */
interface FrameSender {
    fun isLinkReady(): Boolean
    fun sendAudio(frame: ByteArray): Boolean
    fun sendPtt(talking: Boolean): Boolean
}

/** Notified whenever a native link is established or lost (drives the foreground service). */
interface LinkChangeListener {
    fun onLinkChanged(activeTransportId: String?)
}

/**
 * Owns the offline transports (Bluetooth Classic, Wi-Fi Direct), routes received audio to the
 * AudioEngine and exposes a single [FrameSender] for the active link.
 *
 * Initialisation order is explicit: transports are created as properties, the listener is
 * attached in the init block (no mutually dependent property initialisers).
 */
class ConnectionManager(
    private val context: Context,
    private val diagnostics: Diagnostics,
    private val audio: AudioEngine,
    private val hub: EventHub,
    private val repository: ConnectionRepository
) : TransportListener, FrameSender {

    val bluetooth: BluetoothTransport = BluetoothTransport(context, diagnostics)
    val wifiDirect: WifiDirectTransport = WifiDirectTransport(context, diagnostics)
    private val transports: Map<String, Transport> = linkedMapOf(
        BluetoothTransport.ID to bluetooth,
        WifiDirectTransport.ID to wifiDirect
    )
    private val mainHandler: Handler = Handler(Looper.getMainLooper())

    @Volatile
    var linkListener: LinkChangeListener? = null

    @Volatile
    var activeTransportId: String? = null
        private set

    @Volatile
    private var remoteTalking: Boolean = false

    private val rxStopRunnable: Runnable = Runnable { stopReceiving("silence") }

    init {
        bluetooth.setListener(this)
        wifiDirect.setListener(this)
    }

    fun transport(id: String): Transport? = transports[id]

    fun transportIds(): Set<String> = transports.keys

    // ---- FrameSender ----

    override fun isLinkReady(): Boolean {
        val id: String = activeTransportId ?: return false
        return transports[id]?.isLinkReady() == true
    }

    override fun sendAudio(frame: ByteArray): Boolean {
        val id: String = activeTransportId ?: return false
        return transports[id]?.sendAudio(frame) == true
    }

    override fun sendPtt(talking: Boolean): Boolean {
        val id: String = activeTransportId ?: return false
        return transports[id]?.sendPtt(talking) == true
    }

    // ---- state snapshot ----

    fun snapshot(): JSONObject {
        val result = JSONObject()
        for ((id: String, t: Transport) in transports) {
            val o = JSONObject()
            o.put("supported", t.isSupported())
            o.put("permissions", t.hasPermissions())
            o.put("state", t.state.name)
            result.put(id, o)
        }
        result.put("active", activeTransportId ?: JSONObject.NULL)
        return result
    }

    fun shutdown() {
        mainHandler.removeCallbacks(rxStopRunnable)
        stopReceiving("shutdown")
        for (t: Transport in transports.values) t.release()
        activeTransportId = null
    }

    // ---- TransportListener ----

    override fun onStateChanged(transportId: String, state: TransportState, detail: String?) {
        val previousActive: String? = activeTransportId
        if (state == TransportState.CONNECTED) {
            activeTransportId = transportId
        } else if (activeTransportId == transportId) {
            activeTransportId = null
            stopReceiving("link closed")
        }
        val o = JSONObject()
        o.put("transport", transportId)
        o.put("state", state.name)
        o.put("detail", detail ?: JSONObject.NULL)
        hub.emit("transport.state", o)
        if (previousActive != activeTransportId) {
            linkListener?.onLinkChanged(activeTransportId)
        }
    }

    override fun onDeviceFound(transportId: String, device: TransportDevice) {
        val o = JSONObject()
        o.put("transport", transportId)
        o.put("id", device.id)
        o.put("name", device.name)
        o.put("paired", device.paired)
        o.put("detail", device.detail ?: JSONObject.NULL)
        hub.emit("transport.device", o)
    }

    override fun onDiscoveryFinished(transportId: String) {
        val o = JSONObject()
        o.put("transport", transportId)
        hub.emit("transport.discoveryFinished", o)
    }

    override fun onAudioReceived(transportId: String, frame: ByteArray) {
        if (transportId != activeTransportId) return
        if (audio.state == AudioState.CAPTURING) return // half duplex: ignore while transmitting
        if (audio.state != AudioState.RECEIVING) {
            if (!audio.startReceive()) return
            announceReceiving(true)
        }
        audio.play(frame)
        mainHandler.removeCallbacks(rxStopRunnable)
        mainHandler.postDelayed(rxStopRunnable, RX_TIMEOUT_MS)
    }

    override fun onRemotePtt(transportId: String, talking: Boolean) {
        if (transportId != activeTransportId) return
        if (talking) {
            remoteTalking = true
            announceReceiving(true)
            mainHandler.removeCallbacks(rxStopRunnable)
            mainHandler.postDelayed(rxStopRunnable, RX_TIMEOUT_MS * 3)
        } else {
            mainHandler.post { stopReceiving("remote released") }
        }
    }

    override fun onTransportError(transportId: String, code: String, message: String) {
        val o = JSONObject()
        o.put("source", transportId)
        o.put("code", code)
        o.put("message", message)
        hub.emit("error", o)
    }

    private fun stopReceiving(reason: String) {
        mainHandler.removeCallbacks(rxStopRunnable)
        audio.stopReceive()
        if (remoteTalking || reason != "silence") {
            remoteTalking = false
        }
        announceReceiving(false)
    }

    private fun announceReceiving(active: Boolean) {
        val o = JSONObject()
        o.put("active", active)
        o.put("transport", activeTransportId ?: JSONObject.NULL)
        hub.emit("rx", o)
    }

    /** Remembers the last device so the UI can offer a quick reconnect. */
    fun rememberDevice(transportId: String, deviceId: String, name: String) {
        repository.saveLast(transportId, deviceId, name)
    }

    companion object {
        const val RX_TIMEOUT_MS: Long = 800
    }
}
