package com.talkiwalki.hybrid.transport

enum class TransportState { IDLE, LISTENING, DISCOVERING, CONNECTING, CONNECTED, RECONNECTING, ERROR }

data class TransportDevice(
    val id: String,
    val name: String,
    val paired: Boolean,
    val detail: String?
)

/** Callbacks of a transport. Explicit interface (no lambdas) to avoid recursive type inference. */
interface TransportListener {
    fun onStateChanged(transportId: String, state: TransportState, detail: String?)
    fun onDeviceFound(transportId: String, device: TransportDevice)
    fun onDiscoveryFinished(transportId: String)
    fun onAudioReceived(transportId: String, frame: ByteArray)
    fun onRemotePtt(transportId: String, talking: Boolean)
    fun onTransportError(transportId: String, code: String, message: String)
}

/**
 * Point-to-point audio transport between two nearby devices (Bluetooth Classic, Wi-Fi Direct).
 * Audio is raw PCM16 mono 16 kHz in frames of AudioConfig.FRAME_BYTES.
 */
interface Transport {
    val id: String
    val state: TransportState

    fun setListener(listener: TransportListener?)

    /** Whether the hardware/radio needed by this transport exists on this device. */
    fun isSupported(): Boolean

    /** Whether all runtime permissions required by this transport are granted. */
    fun hasPermissions(): Boolean

    /** Accept incoming connections from peers. */
    fun startListening(): Boolean

    fun stopListening()

    fun startDiscovery(): Boolean

    fun stopDiscovery()

    fun knownDevices(): List<TransportDevice>

    fun connect(deviceId: String): Boolean

    fun disconnect()

    fun isLinkReady(): Boolean

    fun sendAudio(frame: ByteArray): Boolean

    fun sendPtt(talking: Boolean): Boolean

    fun release()
}
