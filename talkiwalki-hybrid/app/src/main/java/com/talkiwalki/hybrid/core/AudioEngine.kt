package com.talkiwalki.hybrid.core

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.math.min
import kotlin.math.sqrt

/** Audio parameters shared by every transport. PCM 16-bit little endian, mono. */
object AudioConfig {
    const val SAMPLE_RATE: Int = 16000
    const val FRAME_MS: Int = 20
    const val FRAME_BYTES: Int = SAMPLE_RATE / 1000 * FRAME_MS * 2 // 640 bytes
    const val MAX_PLAYBACK_QUEUE_FRAMES: Int = 50 // 1 second of audio, then oldest frames are dropped
    const val LEVEL_INTERVAL_MS: Long = 80
}

enum class AudioState { UNINITIALIZED, IDLE, CAPTURING, RECEIVING, RELEASED }

enum class AudioDirection { TX, RX }

enum class AudioErrorCode { PERMISSION_DENIED, BUSY, DEVICE_UNAVAILABLE, INTERRUPTED, IO_ERROR, NOT_INITIALIZED }

/** Consumer of captured PCM frames (FRAME_BYTES each). Called on the capture thread. */
fun interface CaptureSink {
    fun onFrame(frame: ByteArray)
}

interface AudioEngineListener {
    fun onAudioStateChanged(state: AudioState)
    fun onAudioLevel(direction: AudioDirection, level: Float)
    fun onAudioError(code: AudioErrorCode, message: String)
    fun onAudioRouteChanged(description: String)
}

/**
 * Standalone audio engine (independent from Bluetooth, WebRTC and radios).
 *
 * Lifecycle: initialize() -> startCapture()/stopCapture() or startReceive()/play()/stopReceive() -> release().
 * The engine is half-duplex: capture and playback are mutually exclusive, so uncontrolled
 * parallel recordings or playbacks cannot happen. All resources are released on stop,
 * errors, audio focus loss and release().
 */
class AudioEngine(
    private val context: Context,
    private val diagnostics: Diagnostics
) {
    private val lock = Any()
    private val audioManager: AudioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val mainHandler: Handler = Handler(Looper.getMainLooper())

    @Volatile
    var listener: AudioEngineListener? = null

    @Volatile
    var state: AudioState = AudioState.UNINITIALIZED
        private set

    // capture resources
    private var audioRecord: AudioRecord? = null
    private var captureThread: Thread? = null
    @Volatile
    private var captureRunning: Boolean = false

    // playback resources
    private var audioTrack: AudioTrack? = null
    private var playbackThread: Thread? = null
    @Volatile
    private var playbackRunning: Boolean = false
    private val playbackQueue: LinkedBlockingQueue<ByteArray> = LinkedBlockingQueue()

    private var focusRequest: AudioFocusRequest? = null
    private var previousMode: Int = AudioManager.MODE_NORMAL

    @Volatile
    var droppedFrames: Long = 0
        private set

    private val focusListener: AudioManager.OnAudioFocusChangeListener =
        AudioManager.OnAudioFocusChangeListener { change: Int ->
            if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                diagnostics.warn("Audio", "Audio focus lost ($change)")
                handleInterruption()
            }
        }

    private val deviceCallback: AudioDeviceCallback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
            notifyRoute()
        }

        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
            notifyRoute()
        }
    }

    fun initialize(): Boolean {
        synchronized(lock) {
            if (state != AudioState.UNINITIALIZED && state != AudioState.RELEASED) return true
            audioManager.registerAudioDeviceCallback(deviceCallback, mainHandler)
            setState(AudioState.IDLE)
        }
        diagnostics.info("Audio", "Engine initialized (${AudioConfig.SAMPLE_RATE} Hz mono PCM16)")
        return true
    }

    fun hasMicPermission(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    /** Starts microphone capture. Returns false (and reports an error) if capture cannot start. */
    @SuppressLint("MissingPermission")
    fun startCapture(sink: CaptureSink): Boolean {
        synchronized(lock) {
            if (state == AudioState.UNINITIALIZED || state == AudioState.RELEASED) {
                reportError(AudioErrorCode.NOT_INITIALIZED, "Audio engine not initialized")
                return false
            }
            if (state != AudioState.IDLE) {
                reportError(AudioErrorCode.BUSY, "Audio engine busy: $state")
                return false
            }
            if (!hasMicPermission()) {
                reportError(AudioErrorCode.PERMISSION_DENIED, "Microphone permission not granted")
                return false
            }
            val minBuffer: Int = AudioRecord.getMinBufferSize(
                AudioConfig.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT
            )
            if (minBuffer <= 0) {
                reportError(AudioErrorCode.DEVICE_UNAVAILABLE, "AudioRecord parameters unsupported")
                return false
            }
            val recorder: AudioRecord = try {
                AudioRecord(
                    MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                    AudioConfig.SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    maxOf(minBuffer, AudioConfig.FRAME_BYTES * 4)
                )
            } catch (e: Exception) {
                diagnostics.error("Audio", "AudioRecord creation failed", e)
                reportError(AudioErrorCode.DEVICE_UNAVAILABLE, "Microphone unavailable")
                return false
            }
            if (recorder.state != AudioRecord.STATE_INITIALIZED) {
                recorder.release()
                reportError(AudioErrorCode.DEVICE_UNAVAILABLE, "Microphone could not be initialized")
                return false
            }
            requestFocus()
            enterCommunicationMode()
            try {
                recorder.startRecording()
            } catch (e: IllegalStateException) {
                recorder.release()
                leaveCommunicationMode()
                abandonFocus()
                reportError(AudioErrorCode.DEVICE_UNAVAILABLE, "Microphone is in use by another app")
                return false
            }
            audioRecord = recorder
            captureRunning = true
            val thread = Thread({ captureLoop(recorder, sink) }, "tw-audio-capture")
            captureThread = thread
            setState(AudioState.CAPTURING)
            thread.start()
        }
        return true
    }

    private fun captureLoop(recorder: AudioRecord, sink: CaptureSink) {
        val buffer = ByteArray(AudioConfig.FRAME_BYTES)
        var lastLevelAt = 0L
        while (captureRunning) {
            var offset = 0
            while (offset < buffer.size && captureRunning) {
                val read: Int = recorder.read(buffer, offset, buffer.size - offset)
                if (read < 0) {
                    diagnostics.warn("Audio", "AudioRecord.read failed: $read")
                    if (captureRunning) {
                        reportError(AudioErrorCode.IO_ERROR, "Microphone read error")
                        mainHandler.post { stopCapture() }
                    }
                    return
                }
                offset += read
            }
            if (!captureRunning) return
            val frame: ByteArray = buffer.copyOf()
            val now: Long = System.currentTimeMillis()
            if (now - lastLevelAt >= AudioConfig.LEVEL_INTERVAL_MS) {
                lastLevelAt = now
                listener?.onAudioLevel(AudioDirection.TX, computeLevel(frame))
            }
            try {
                sink.onFrame(frame)
            } catch (e: Exception) {
                diagnostics.error("Audio", "Capture sink failed", e)
            }
        }
    }

    fun stopCapture() {
        var threadToJoin: Thread? = null
        synchronized(lock) {
            if (state != AudioState.CAPTURING) return
            captureRunning = false
            threadToJoin = captureThread
            captureThread = null
            val recorder: AudioRecord? = audioRecord
            audioRecord = null
            if (recorder != null) {
                try {
                    recorder.stop()
                } catch (_: IllegalStateException) {
                }
            }
            threadToJoin?.let { t ->
                if (t !== Thread.currentThread()) {
                    try {
                        t.join(500)
                    } catch (_: InterruptedException) {
                    }
                }
            }
            recorder?.release()
            leaveCommunicationMode()
            abandonFocus()
            setState(AudioState.IDLE)
        }
        listener?.onAudioLevel(AudioDirection.TX, 0f)
    }

    /** Prepares playback. Returns false if the engine is busy (e.g. currently transmitting). */
    fun startReceive(): Boolean {
        synchronized(lock) {
            if (state == AudioState.RECEIVING) return true
            if (state != AudioState.IDLE) {
                reportError(AudioErrorCode.BUSY, "Cannot receive while $state")
                return false
            }
            val minBuffer: Int = AudioTrack.getMinBufferSize(
                AudioConfig.SAMPLE_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT
            )
            if (minBuffer <= 0) {
                reportError(AudioErrorCode.DEVICE_UNAVAILABLE, "AudioTrack parameters unsupported")
                return false
            }
            val track: AudioTrack = try {
                AudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(AudioConfig.SAMPLE_RATE)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .build()
                    )
                    .setTransferMode(AudioTrack.MODE_STREAM)
                    .setBufferSizeInBytes(maxOf(minBuffer, AudioConfig.FRAME_BYTES * 4))
                    .build()
            } catch (e: Exception) {
                diagnostics.error("Audio", "AudioTrack creation failed", e)
                reportError(AudioErrorCode.DEVICE_UNAVAILABLE, "Audio output unavailable")
                return false
            }
            if (track.state != AudioTrack.STATE_INITIALIZED) {
                track.release()
                reportError(AudioErrorCode.DEVICE_UNAVAILABLE, "Audio output could not be initialized")
                return false
            }
            requestFocus()
            enterCommunicationMode()
            playbackQueue.clear()
            audioTrack = track
            playbackRunning = true
            track.play()
            val thread = Thread({ playbackLoop(track) }, "tw-audio-playback")
            playbackThread = thread
            setState(AudioState.RECEIVING)
            thread.start()
        }
        return true
    }

    /** Queues one PCM frame for playback. Oldest frames are dropped on overflow. */
    fun play(frame: ByteArray) {
        if (state != AudioState.RECEIVING) return
        while (playbackQueue.size >= AudioConfig.MAX_PLAYBACK_QUEUE_FRAMES) {
            playbackQueue.poll()
            droppedFrames++
        }
        playbackQueue.offer(frame)
    }

    private fun playbackLoop(track: AudioTrack) {
        var lastLevelAt = 0L
        while (playbackRunning) {
            val polled: ByteArray? = try {
                playbackQueue.poll(100, TimeUnit.MILLISECONDS)
            } catch (_: InterruptedException) {
                return
            }
            if (polled == null) continue
            val frame: ByteArray = polled
            val written: Int = try {
                track.write(frame, 0, frame.size)
            } catch (e: Exception) {
                diagnostics.error("Audio", "AudioTrack.write failed", e)
                -1
            }
            if (written < 0) {
                if (playbackRunning) {
                    reportError(AudioErrorCode.IO_ERROR, "Audio output error")
                    mainHandler.post { stopReceive() }
                }
                return
            }
            val now: Long = System.currentTimeMillis()
            if (now - lastLevelAt >= AudioConfig.LEVEL_INTERVAL_MS) {
                lastLevelAt = now
                listener?.onAudioLevel(AudioDirection.RX, computeLevel(frame))
            }
        }
    }

    fun stopReceive() {
        synchronized(lock) {
            if (state != AudioState.RECEIVING) return
            playbackRunning = false
            val thread: Thread? = playbackThread
            playbackThread = null
            val track: AudioTrack? = audioTrack
            audioTrack = null
            playbackQueue.clear()
            if (thread != null && thread !== Thread.currentThread()) {
                try {
                    thread.join(500)
                } catch (_: InterruptedException) {
                }
            }
            if (track != null) {
                try {
                    track.pause()
                    track.flush()
                    track.stop()
                } catch (_: IllegalStateException) {
                }
                track.release()
            }
            leaveCommunicationMode()
            abandonFocus()
            setState(AudioState.IDLE)
        }
        listener?.onAudioLevel(AudioDirection.RX, 0f)
    }

    /** Releases all audio resources. The engine can be initialized again afterwards. */
    fun release() {
        stopCapture()
        stopReceive()
        synchronized(lock) {
            if (state == AudioState.UNINITIALIZED || state == AudioState.RELEASED) return
            try {
                audioManager.unregisterAudioDeviceCallback(deviceCallback)
            } catch (_: Exception) {
            }
            setState(AudioState.RELEASED)
        }
        diagnostics.info("Audio", "Engine released")
    }

    /** Human readable list of currently connected output devices (for diagnostics and the UI). */
    fun describeRoute(): String {
        val devices: Array<AudioDeviceInfo> = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        val names: List<String> = devices.map { routeTypeName(it.type) }.distinct()
        return names.joinToString(", ")
    }

    private fun routeTypeName(type: Int): String = when (type) {
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "earpiece"
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
        AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "wired-headset"
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "bluetooth-sco"
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> "bluetooth-a2dp"
        AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET -> "usb"
        else -> "type-$type"
    }

    private fun notifyRoute() {
        listener?.onAudioRouteChanged(describeRoute())
    }

    private fun handleInterruption() {
        val current: AudioState = state
        if (current == AudioState.CAPTURING) {
            reportError(AudioErrorCode.INTERRUPTED, "Recording interrupted by another app")
            mainHandler.post { stopCapture() }
        }
    }

    private fun requestFocus() {
        val request: AudioFocusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
            )
            .setOnAudioFocusChangeListener(focusListener, mainHandler)
            .build()
        focusRequest = request
        audioManager.requestAudioFocus(request)
    }

    private fun abandonFocus() {
        val request: AudioFocusRequest? = focusRequest
        if (request != null) {
            audioManager.abandonAudioFocusRequest(request)
            focusRequest = null
        }
    }

    private fun enterCommunicationMode() {
        previousMode = audioManager.mode
        audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
    }

    private fun leaveCommunicationMode() {
        audioManager.mode = previousMode
    }

    private fun setState(newState: AudioState) {
        if (state == newState) return
        state = newState
        listener?.onAudioStateChanged(newState)
    }

    private fun reportError(code: AudioErrorCode, message: String) {
        diagnostics.warn("Audio", "$code: $message")
        listener?.onAudioError(code, message)
    }

    companion object {
        /** RMS level of a PCM16LE frame, normalized to 0..1 (lightly boosted for display). */
        fun computeLevel(frame: ByteArray): Float {
            var sum = 0.0
            var count = 0
            var i = 0
            while (i + 1 < frame.size) {
                val sample: Int = (frame[i].toInt() and 0xFF) or (frame[i + 1].toInt() shl 8)
                sum += sample.toDouble() * sample.toDouble()
                count++
                i += 2
            }
            if (count == 0) return 0f
            val rms: Double = sqrt(sum / count) / 32768.0
            return min(1.0, rms * 4.0).toFloat()
        }
    }
}
