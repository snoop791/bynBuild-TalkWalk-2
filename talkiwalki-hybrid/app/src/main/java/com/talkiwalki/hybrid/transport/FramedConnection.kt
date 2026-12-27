package com.talkiwalki.hybrid.transport

import com.talkiwalki.hybrid.core.Diagnostics
import java.io.Closeable
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.util.concurrent.atomic.AtomicBoolean

/** Callbacks for a framed byte-stream connection. */
interface FramedListener {
    fun onFrame(type: Int, payload: ByteArray)
    fun onClosed(reason: String?)
}

/**
 * Wire protocol shared by Bluetooth RFCOMM and Wi-Fi Direct sockets:
 *
 *   [1 byte type][2 bytes payload length, big endian][payload]
 *
 * Types: AUDIO (PCM16 frame), PTT (1 byte: 1 = start talking, 0 = stop), PING (keep-alive).
 * Invalid types or lengths close the connection (protection against malformed data).
 * A heartbeat detects silent link loss.
 */
class FramedConnection(
    private val input: InputStream,
    private val output: OutputStream,
    private val resource: Closeable,
    private val listener: FramedListener,
    private val diagnostics: Diagnostics
) {
    private val closed = AtomicBoolean(false)
    private val writeLock = Any()

    @Volatile
    private var lastRxAt: Long = System.currentTimeMillis()
    private var readThread: Thread? = null
    private var heartbeatThread: Thread? = null

    val isOpen: Boolean get() = !closed.get()

    fun start() {
        val reader = Thread({ readLoop() }, "tw-link-read")
        readThread = reader
        reader.start()
        val beat = Thread({ heartbeatLoop() }, "tw-link-heartbeat")
        heartbeatThread = beat
        beat.start()
    }

    fun send(type: Int, payload: ByteArray): Boolean {
        if (closed.get()) return false
        if (payload.size > MAX_PAYLOAD) return false
        return try {
            synchronized(writeLock) {
                val header = ByteArray(3)
                header[0] = type.toByte()
                header[1] = ((payload.size shr 8) and 0xFF).toByte()
                header[2] = (payload.size and 0xFF).toByte()
                output.write(header)
                output.write(payload)
                output.flush()
            }
            true
        } catch (e: IOException) {
            close("write failed: ${e.message}")
            false
        }
    }

    fun close(reason: String?) {
        if (!closed.compareAndSet(false, true)) return
        try {
            resource.close()
        } catch (_: IOException) {
        }
        try {
            input.close()
        } catch (_: IOException) {
        }
        try {
            output.close()
        } catch (_: IOException) {
        }
        readThread?.interrupt()
        heartbeatThread?.interrupt()
        listener.onClosed(reason)
    }

    private fun readLoop() {
        val header = ByteArray(3)
        try {
            while (!closed.get()) {
                readFully(header, 3)
                val type: Int = header[0].toInt() and 0xFF
                val length: Int = ((header[1].toInt() and 0xFF) shl 8) or (header[2].toInt() and 0xFF)
                if (length > MAX_PAYLOAD || type !in TYPE_AUDIO..TYPE_PING) {
                    diagnostics.warn("Link", "Invalid frame (type=$type, len=$length), closing")
                    close("protocol error")
                    return
                }
                val payload = ByteArray(length)
                if (length > 0) readFully(payload, length)
                lastRxAt = System.currentTimeMillis()
                if (type != TYPE_PING) listener.onFrame(type, payload)
            }
        } catch (e: IOException) {
            close(if (closed.get()) null else "read failed: ${e.message}")
        }
    }

    private fun readFully(buffer: ByteArray, length: Int) {
        var offset = 0
        while (offset < length) {
            val n: Int = input.read(buffer, offset, length - offset)
            if (n < 0) throw EOFException("end of stream")
            offset += n
        }
    }

    private fun heartbeatLoop() {
        try {
            while (!closed.get()) {
                Thread.sleep(PING_INTERVAL_MS)
                if (closed.get()) return
                if (System.currentTimeMillis() - lastRxAt > TIMEOUT_MS) {
                    close("heartbeat timeout")
                    return
                }
                send(TYPE_PING, ByteArray(0))
            }
        } catch (_: InterruptedException) {
        }
    }

    companion object {
        const val TYPE_AUDIO: Int = 1
        const val TYPE_PTT: Int = 2
        const val TYPE_PING: Int = 3
        const val MAX_PAYLOAD: Int = 2048
        const val PING_INTERVAL_MS: Long = 3000
        const val TIMEOUT_MS: Long = 10000
    }
}
