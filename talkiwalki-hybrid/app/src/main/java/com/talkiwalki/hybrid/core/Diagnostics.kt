package com.talkiwalki.hybrid.core

import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

enum class LogLevel { DEBUG, INFO, WARN, ERROR }

data class LogEntry(
    val timestamp: Long,
    val level: LogLevel,
    val tag: String,
    val message: String
)

/**
 * Thread-safe in-memory ring buffer for diagnostic messages.
 *
 * Privacy rules: messages are truncated, only exception class names and messages are stored
 * (no stack traces) and callers must never pass tokens, passwords or audio content.
 */
class Diagnostics(private val capacity: Int = 300) {
    private val lock = Any()
    private val entries: ArrayDeque<LogEntry> = ArrayDeque()

    fun log(level: LogLevel, tag: String, message: String) {
        val safe: String = if (message.length > MAX_MESSAGE) message.substring(0, MAX_MESSAGE) else message
        val entry = LogEntry(System.currentTimeMillis(), level, tag, safe)
        synchronized(lock) {
            if (entries.size >= capacity) entries.removeFirst()
            entries.addLast(entry)
        }
        when (level) {
            LogLevel.DEBUG -> Log.d("TalkiWalki/$tag", safe)
            LogLevel.INFO -> Log.i("TalkiWalki/$tag", safe)
            LogLevel.WARN -> Log.w("TalkiWalki/$tag", safe)
            LogLevel.ERROR -> Log.e("TalkiWalki/$tag", safe)
        }
    }

    fun info(tag: String, message: String) = log(LogLevel.INFO, tag, message)

    fun warn(tag: String, message: String) = log(LogLevel.WARN, tag, message)

    fun error(tag: String, message: String, throwable: Throwable? = null) {
        val suffix: String = if (throwable != null) " (${throwable.javaClass.simpleName}: ${throwable.message})" else ""
        log(LogLevel.ERROR, tag, message + suffix)
    }

    fun snapshot(): List<LogEntry> = synchronized(lock) { entries.toList() }

    fun toJson(): JSONArray {
        val array = JSONArray()
        for (entry in snapshot()) {
            val o = JSONObject()
            o.put("t", entry.timestamp)
            o.put("level", entry.level.name)
            o.put("tag", entry.tag)
            o.put("msg", entry.message)
            array.put(o)
        }
        return array
    }

    companion object {
        private const val MAX_MESSAGE = 300
    }
}
