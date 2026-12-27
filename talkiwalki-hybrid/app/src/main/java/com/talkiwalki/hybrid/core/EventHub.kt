package com.talkiwalki.hybrid.core

import org.json.JSONObject

/** Receives structured events from native components (implemented by the WebView bridge). */
fun interface EventSink {
    fun emit(event: String, data: JSONObject)
}

/**
 * Decouples native components from the UI. Components emit events here; whichever UI is
 * currently attached (if any) receives them. No UI attached means events are dropped,
 * which is correct while the app runs headless inside the foreground service.
 */
class EventHub {
    @Volatile
    private var sink: EventSink? = null

    fun attach(newSink: EventSink?) {
        sink = newSink
    }

    fun emit(event: String, data: JSONObject = JSONObject()) {
        val target: EventSink? = sink
        if (target != null) {
            try {
                target.emit(event, data)
            } catch (_: Exception) {
                // UI errors must never break native audio/transport threads.
            }
        }
    }
}
