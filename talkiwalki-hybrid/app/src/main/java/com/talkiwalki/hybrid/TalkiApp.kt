package com.talkiwalki.hybrid

import android.app.Application
import android.content.Context
import com.talkiwalki.hybrid.core.AudioEngine
import com.talkiwalki.hybrid.core.ConnectionManager
import com.talkiwalki.hybrid.core.Diagnostics
import com.talkiwalki.hybrid.core.EventHub
import com.talkiwalki.hybrid.core.LinkChangeListener
import com.talkiwalki.hybrid.core.PttController
import com.talkiwalki.hybrid.data.ConnectionRepository
import com.talkiwalki.hybrid.data.SettingsRepository
import com.talkiwalki.hybrid.radio.RadioManager
import com.talkiwalki.hybrid.security.SessionManager
import com.talkiwalki.hybrid.service.ForegroundAudioService
import com.talkiwalki.hybrid.transport.OnlineTransport

class TalkiApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(applicationContext)
    }
}

/**
 * Explicit, acyclic wiring of all long-lived components. Construction order:
 * diagnostics/hub -> repositories -> audio -> connections -> ptt -> radio/online.
 * Back-references (listeners) are attached afterwards in [init].
 */
class AppContainer(private val context: Context) : LinkChangeListener {
    val diagnostics: Diagnostics = Diagnostics()
    val hub: EventHub = EventHub()
    val settings: SettingsRepository = SettingsRepository(context)
    val connectionRepository: ConnectionRepository = ConnectionRepository(context)
    val sessions: SessionManager = SessionManager(context, diagnostics)
    val audio: AudioEngine = AudioEngine(context, diagnostics)
    val connections: ConnectionManager = ConnectionManager(context, diagnostics, audio, hub, connectionRepository)
    val ptt: PttController = PttController(audio, diagnostics, connections, hub)
    val radio: RadioManager = RadioManager(context, diagnostics, hub)
    val online: OnlineTransport = OnlineTransport(context, diagnostics, hub)

    @Volatile
    var onlineSessionActive: Boolean = false
    private var onlineText: String? = null

    init {
        audio.listener = ptt
        audio.initialize()
        connections.linkListener = this
    }

    override fun onLinkChanged(activeTransportId: String?) {
        refreshService()
    }

    fun setOnlineSession(active: Boolean, text: String?) {
        onlineSessionActive = active
        onlineText = text
        refreshService()
    }

    /** Starts the foreground service only while a session is active; stops it otherwise. */
    fun refreshService() {
        val nativeLink: String? = connections.activeTransportId
        if (nativeLink != null || onlineSessionActive) {
            ForegroundAudioService.start(context, onlineText.takeIf { nativeLink == null })
        } else {
            ForegroundAudioService.stop(context)
        }
    }

    /** Ends every active session (notification action, app exit). */
    fun endAllSessions() {
        ptt.release("session-ended")
        connections.transport("bluetooth")?.disconnect()
        connections.transport("wifidirect")?.disconnect()
        radio.shutdown()
        onlineSessionActive = false
        hub.emit("session.ended")
    }

    fun shutdown() {
        ptt.release("shutdown")
        connections.shutdown()
        radio.shutdown()
        online.stop()
        audio.release()
        onlineSessionActive = false
        ForegroundAudioService.stop(context)
    }
}
