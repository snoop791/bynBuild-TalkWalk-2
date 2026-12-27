package com.talkiwalki.hybrid.transport

import android.os.Handler
import android.os.Looper
import com.talkiwalki.hybrid.core.Diagnostics
import java.util.concurrent.atomic.AtomicInteger

/**
 * Shared behaviour of point-to-point transports that deliver framed audio over a socket:
 * connection ownership, state reporting, frame dispatch and automatic reconnection.
 */
abstract class FramedTransportBase(
    final override val id: String,
    protected val diagnostics: Diagnostics
) : Transport, FramedListener {

    protected val mainHandler: Handler = Handler(Looper.getMainLooper())
    private val connectionLock = Any()
    private var connection: FramedConnection? = null
    private var transportListener: TransportListener? = null
    private val reconnectAttempts = AtomicInteger(0)

    @Volatile
    final override var state: TransportState = TransportState.IDLE
        private set

    /** True when the user asked to disconnect, so a closed link must not be re-established. */
    @Volatile
    protected var userRequestedDisconnect: Boolean = false

    /** Device id we connected to as the initiating side; used for reconnection. */
    @Volatile
    protected var reconnectTarget: String? = null

    override fun setListener(listener: TransportListener?) {
        transportListener = listener
    }

    protected fun updateState(newState: TransportState, detail: String? = null) {
        state = newState
        transportListener?.onStateChanged(id, newState, detail)
    }

    protected fun notifyDevice(device: TransportDevice) {
        transportListener?.onDeviceFound(id, device)
    }

    protected fun notifyDiscoveryFinished() {
        transportListener?.onDiscoveryFinished(id)
    }

    protected fun notifyError(code: String, message: String) {
        diagnostics.warn(id, "$code: $message")
        transportListener?.onTransportError(id, code, message)
    }

    /** Installs a freshly established link and starts reading from it. */
    protected fun attach(newConnection: FramedConnection) {
        val old: FramedConnection?
        synchronized(connectionLock) {
            old = connection
            connection = newConnection
        }
        old?.close("replaced")
        reconnectAttempts.set(0)
        userRequestedDisconnect = false
        newConnection.start()
        updateState(TransportState.CONNECTED, null)
    }

    protected fun closeConnection(reason: String) {
        val current: FramedConnection?
        synchronized(connectionLock) {
            current = connection
            connection = null
        }
        current?.close(reason)
    }

    override fun isLinkReady(): Boolean = synchronized(connectionLock) { connection?.isOpen == true }

    override fun sendAudio(frame: ByteArray): Boolean {
        val c: FramedConnection = synchronized(connectionLock) { connection } ?: return false
        return c.send(FramedConnection.TYPE_AUDIO, frame)
    }

    override fun sendPtt(talking: Boolean): Boolean {
        val c: FramedConnection = synchronized(connectionLock) { connection } ?: return false
        return c.send(FramedConnection.TYPE_PTT, byteArrayOf(if (talking) 1 else 0))
    }

    override fun onFrame(type: Int, payload: ByteArray) {
        val l: TransportListener = transportListener ?: return
        when (type) {
            FramedConnection.TYPE_AUDIO -> l.onAudioReceived(id, payload)
            FramedConnection.TYPE_PTT -> l.onRemotePtt(id, payload.isNotEmpty() && payload[0].toInt() == 1)
        }
    }

    override fun onClosed(reason: String?) {
        synchronized(connectionLock) { connection = null }
        if (userRequestedDisconnect) {
            updateState(TransportState.IDLE, null)
            return
        }
        diagnostics.warn(id, "Link lost: ${reason ?: "unknown"}")
        notifyError("LINK_LOST", reason ?: "Connection lost")
        scheduleReconnect()
    }

    private fun scheduleReconnect() {
        val target: String? = reconnectTarget
        val attempt: Int = reconnectAttempts.incrementAndGet()
        if (target == null || attempt > MAX_RECONNECT_ATTEMPTS) {
            // Passive side (or retries exhausted): fall back to waiting for a new peer.
            reconnectAttempts.set(0)
            updateState(TransportState.IDLE, if (target != null) "reconnect-failed" else null)
            onReconnectGaveUp()
            return
        }
        val delayMs: Long = 1000L * (1L shl (attempt - 1).coerceAtMost(4))
        updateState(TransportState.RECONNECTING, "attempt $attempt/$MAX_RECONNECT_ATTEMPTS")
        mainHandler.postDelayed({
            if (!userRequestedDisconnect && state == TransportState.RECONNECTING) {
                if (!doConnect(target)) scheduleReconnect()
            }
        }, delayMs)
    }

    /** User initiated connect. Resets reconnect bookkeeping and remembers the target. */
    final override fun connect(deviceId: String): Boolean {
        userRequestedDisconnect = false
        reconnectTarget = deviceId
        reconnectAttempts.set(0)
        return doConnect(deviceId)
    }

    /** Starts one outgoing connection attempt (also used by automatic reconnection). */
    protected abstract fun doConnect(deviceId: String): Boolean

    /** Called when the link is gone and no reconnect will be attempted. */
    protected open fun onReconnectGaveUp() {}

    /** Called by subclasses when an outgoing connect attempt failed (not an established link). */
    protected fun onConnectAttemptFailed(message: String) {
        notifyError("CONNECT_FAILED", message)
        if (reconnectTarget != null && !userRequestedDisconnect && reconnectAttempts.get() > 0) {
            scheduleReconnect()
        } else {
            updateState(TransportState.ERROR, message)
        }
    }

    companion object {
        const val MAX_RECONNECT_ATTEMPTS: Int = 5
    }
}
