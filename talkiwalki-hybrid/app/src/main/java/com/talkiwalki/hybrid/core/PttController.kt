package com.talkiwalki.hybrid.core

import android.os.Handler
import android.os.Looper
import org.json.JSONObject

/**
 * Push-to-talk state machine for native (offline) transports.
 *
 * - press() starts capture only if a link exists and the audio engine is free (half duplex).
 * - release() always stops capture and tells the peer.
 * - A safety timer ends transmissions after [MAX_TX_MS] so a stuck button or lost touch-up
 *   event can never transmit forever.
 * - Link loss, audio interruptions and read errors end the transmission immediately.
 */
class PttController(
    private val audio: AudioEngine,
    private val diagnostics: Diagnostics,
    private val sender: FrameSender,
    private val hub: EventHub
) : AudioEngineListener, CaptureSink {

    private val mainHandler: Handler = Handler(Looper.getMainLooper())

    @Volatile
    var transmitting: Boolean = false
        private set

    private val timeoutRunnable: Runnable = Runnable { release("max-duration") }

    fun press(): Boolean {
        if (transmitting) return true
        if (!sender.isLinkReady()) {
            emitError("NOT_CONNECTED", "No active connection")
            return false
        }
        if (!audio.startCapture(this)) {
            return false // the engine already reported the reason (permission, busy, device)
        }
        transmitting = true
        sender.sendPtt(true)
        mainHandler.removeCallbacks(timeoutRunnable)
        mainHandler.postDelayed(timeoutRunnable, MAX_TX_MS)
        emitState("tx", null)
        return true
    }

    fun release(reason: String) {
        if (!transmitting) return
        transmitting = false
        mainHandler.removeCallbacks(timeoutRunnable)
        audio.stopCapture()
        sender.sendPtt(false)
        emitState("idle", reason)
    }

    // ---- CaptureSink (capture thread) ----

    override fun onFrame(frame: ByteArray) {
        if (!transmitting) return
        if (!sender.sendAudio(frame)) {
            mainHandler.post { release("link-lost") }
        }
    }

    // ---- AudioEngineListener ----

    override fun onAudioStateChanged(state: AudioState) {
        val o = JSONObject()
        o.put("state", state.name)
        hub.emit("audio.state", o)
    }

    override fun onAudioLevel(direction: AudioDirection, level: Float) {
        val o = JSONObject()
        o.put("dir", direction.name.lowercase())
        o.put("level", level.toDouble())
        hub.emit("level", o)
    }

    override fun onAudioError(code: AudioErrorCode, message: String) {
        val o = JSONObject()
        o.put("source", "audio")
        o.put("code", code.name)
        o.put("message", message)
        hub.emit("error", o)
        if (transmitting && (code == AudioErrorCode.INTERRUPTED || code == AudioErrorCode.IO_ERROR)) {
            mainHandler.post { release(code.name) }
        }
    }

    override fun onAudioRouteChanged(description: String) {
        val o = JSONObject()
        o.put("route", description)
        hub.emit("audio.route", o)
    }

    private fun emitState(state: String, reason: String?) {
        val o = JSONObject()
        o.put("state", state)
        o.put("reason", reason ?: JSONObject.NULL)
        hub.emit("ptt", o)
    }

    private fun emitError(code: String, message: String) {
        diagnostics.warn("PTT", "$code: $message")
        val o = JSONObject()
        o.put("source", "ptt")
        o.put("code", code)
        o.put("message", message)
        hub.emit("error", o)
    }

    companion object {
        const val MAX_TX_MS: Long = 60_000
    }
}
