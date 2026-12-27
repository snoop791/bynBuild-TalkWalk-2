package com.talkiwalki.hybrid.ui

import android.os.Build
import android.webkit.JavascriptInterface
import com.talkiwalki.hybrid.AppContainer
import com.talkiwalki.hybrid.BuildConfig
import com.talkiwalki.hybrid.core.EventSink
import com.talkiwalki.hybrid.radio.RadioAdapter
import com.talkiwalki.hybrid.radio.RadioConnectResult
import com.talkiwalki.hybrid.radio.UsbRadioAdapter
import com.talkiwalki.hybrid.security.PermissionCallback
import com.talkiwalki.hybrid.security.PermissionGroup
import com.talkiwalki.hybrid.security.PermissionManager
import com.talkiwalki.hybrid.security.Validation
import com.talkiwalki.hybrid.transport.Transport
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** What the bridge needs from the hosting activity. */
interface BridgeHost {
    fun runOnUi(action: Runnable)
    fun evaluateScript(script: String)
    fun exitApp()
}

/**
 * The ONLY object exposed to JavaScript (as `TalkiNative`). It has a single entry point,
 * [postMessage], which accepts a JSON envelope `{"id": string, "type": string, "payload": object}`.
 *
 * - Input size is limited and the JSON is parsed defensively.
 * - `type` must be in an explicit allow-list (the `when` below); unknown types are rejected.
 * - Every payload field is validated before use.
 * - Responses: `{"kind":"response","id":..,"ok":bool,"data":..|"error":{code,message}}`.
 * - Native events: `{"kind":"event","event":..,"data":..}` delivered to `window.__talkiReceive`.
 */
class NativeBridge(
    private val container: AppContainer,
    private val permissions: PermissionManager,
    private val host: BridgeHost
) : EventSink {

    private class BridgeError(val code: String, message: String) : Exception(message)

    @JavascriptInterface
    fun postMessage(raw: String?) {
        if (raw == null || raw.length > Validation.MAX_MESSAGE_LENGTH) {
            container.diagnostics.warn("Bridge", "Rejected message (size)")
            return
        }
        host.runOnUi(Runnable { dispatch(raw) })
    }

    // ---- native -> JS ----

    override fun emit(event: String, data: JSONObject) {
        val envelope = JSONObject()
        envelope.put("kind", "event")
        envelope.put("event", event)
        envelope.put("data", data)
        send(envelope)
    }

    private fun send(envelope: JSONObject) {
        val script: String = "window.__talkiReceive && window.__talkiReceive(" + JSONObject.quote(envelope.toString()) + ")"
        host.runOnUi(Runnable { host.evaluateScript(script) })
    }

    private fun respondOk(id: String?, data: Any?) {
        if (id == null) return
        val envelope = JSONObject()
        envelope.put("kind", "response")
        envelope.put("id", id)
        envelope.put("ok", true)
        envelope.put("data", data ?: JSONObject.NULL)
        send(envelope)
    }

    private fun respondError(id: String?, code: String, message: String) {
        if (id == null) return
        val error = JSONObject()
        error.put("code", code)
        error.put("message", message)
        val envelope = JSONObject()
        envelope.put("kind", "response")
        envelope.put("id", id)
        envelope.put("ok", false)
        envelope.put("error", error)
        send(envelope)
    }

    // ---- JS -> native ----

    private fun dispatch(raw: String) {
        val message: JSONObject
        try {
            message = JSONObject(raw)
        } catch (_: JSONException) {
            container.diagnostics.warn("Bridge", "Rejected message (invalid JSON)")
            return
        }
        val id: String? = message.optString("id", "").takeIf { it.isNotEmpty() && it.length <= 64 }
        val type: String = message.optString("type", "")
        val payload: JSONObject = message.optJSONObject("payload") ?: JSONObject()
        try {
            when (type) {
                "app.getState" -> respondOk(id, buildState())
                "app.exit" -> {
                    respondOk(id, null)
                    host.exitApp()
                }
                "diagnostics.get" -> respondOk(id, container.diagnostics.toJson())
                "perm.request" -> requestPermission(id, payload)
                "settings.set" -> {
                    val key: String = str(payload, "key", 32)
                    val value: String = str(payload, "value", 256)
                    val err: String? = container.settings.set(key, value)
                    if (err != null) throw BridgeError(err, "Setting rejected")
                    respondOk(id, container.settings.toJson())
                }
                "session.save" -> {
                    if (!container.sessions.save(str(payload, "value", Validation.MAX_SESSION_LENGTH))) {
                        throw BridgeError("STORAGE_FAILED", "Could not store session")
                    }
                    respondOk(id, null)
                }
                "session.load" -> respondOk(id, container.sessions.load() ?: JSONObject.NULL)
                "session.clear" -> {
                    container.sessions.clear()
                    respondOk(id, null)
                }
                "transport.listen" -> {
                    val t: Transport = transport(payload)
                    respondOk(id, t.startListening())
                }
                "transport.stopListen" -> {
                    transport(payload).stopListening()
                    respondOk(id, null)
                }
                "transport.scan" -> {
                    val t: Transport = transport(payload)
                    respondOk(id, t.startDiscovery())
                }
                "transport.stopScan" -> {
                    transport(payload).stopDiscovery()
                    respondOk(id, null)
                }
                "transport.devices" -> {
                    val t: Transport = transport(payload)
                    val array = JSONArray()
                    for (d in t.knownDevices()) {
                        val o = JSONObject()
                        o.put("transport", t.id)
                        o.put("id", d.id)
                        o.put("name", d.name)
                        o.put("paired", d.paired)
                        array.put(o)
                    }
                    respondOk(id, array)
                }
                "transport.connect" -> {
                    val t: Transport = transport(payload)
                    val deviceId: String = str(payload, "deviceId", 64)
                    if (t.id == "bluetooth" && !Validation.isValidBluetoothAddress(deviceId)) {
                        throw BridgeError("INVALID_ARGUMENT", "Invalid device address")
                    }
                    val name: String = payload.optString("name", deviceId).take(64)
                    container.connections.rememberDevice(t.id, deviceId, name)
                    respondOk(id, t.connect(deviceId))
                }
                "transport.disconnect" -> {
                    transport(payload).disconnect()
                    respondOk(id, null)
                }
                "transport.last" -> {
                    val t: Transport = transport(payload)
                    respondOk(id, container.connectionRepository.last(t.id) ?: JSONObject.NULL)
                }
                "ptt.down" -> respondOk(id, container.ptt.press())
                "ptt.up" -> {
                    container.ptt.release("user")
                    respondOk(id, null)
                }
                "radio.scan" -> respondOk(id, container.radio.scanAll())
                "radio.profiles" -> respondOk(id, container.radio.profilesJson())
                "radio.connect" -> {
                    val result: RadioConnectResult = radioAdapter(payload).connect(str(payload, "deviceId", 128))
                    respondOk(id, result.toJson())
                }
                "radio.disconnect" -> {
                    radioAdapter(payload).disconnect()
                    respondOk(id, null)
                }
                "radio.diagnose" -> {
                    val lines: List<String> = radioAdapter(payload).diagnose(str(payload, "deviceId", 128))
                    respondOk(id, JSONArray(lines))
                }
                "radio.usbPermission" -> {
                    val ok: Boolean = container.radio.usb.requestPermission(str(payload, "deviceId", 128))
                    respondOk(id, ok)
                }
                "online.checkBackend" -> checkBackend(id)
                "online.session" -> {
                    val active: Boolean = payload.optBoolean("active", false)
                    val text: String? = payload.optString("text", "").takeIf { it.isNotEmpty() }?.take(80)
                    container.setOnlineSession(active, text)
                    respondOk(id, null)
                }
                else -> throw BridgeError("UNKNOWN_TYPE", "Unknown message type")
            }
        } catch (e: BridgeError) {
            respondError(id, e.code, e.message ?: "")
        } catch (e: Exception) {
            container.diagnostics.error("Bridge", "Handler failed for $type", e)
            respondError(id, "INTERNAL_ERROR", "Internal error")
        }
    }

    private fun str(payload: JSONObject, key: String, maxLength: Int): String {
        val v: Any? = payload.opt(key)
        if (v !is String) throw BridgeError("INVALID_ARGUMENT", "Missing or invalid field: $key")
        if (v.length > maxLength) throw BridgeError("INVALID_ARGUMENT", "Field too long: $key")
        return v
    }

    private fun transport(payload: JSONObject): Transport {
        val tid: String = str(payload, "transport", 16)
        if (!Validation.isValidTransportId(tid)) throw BridgeError("INVALID_ARGUMENT", "Invalid transport")
        return container.connections.transport(tid) ?: throw BridgeError("UNKNOWN_TRANSPORT", "Unknown transport")
    }

    private fun radioAdapter(payload: JSONObject): RadioAdapter =
        container.radio.adapter(str(payload, "link", 16)) ?: throw BridgeError("INVALID_ARGUMENT", "Unknown link type")

    private fun requestPermission(id: String?, payload: JSONObject) {
        val group: PermissionGroup = PermissionGroup.fromKey(str(payload, "group", 16))
            ?: throw BridgeError("INVALID_ARGUMENT", "Unknown permission group")
        permissions.request(group, PermissionCallback { g: PermissionGroup, granted: Boolean ->
            val o = JSONObject()
            o.put("group", g.key)
            o.put("granted", granted)
            respondOk(id, o)
            emit("permissions", permissionState())
        })
    }

    private fun checkBackend(id: String?) {
        val url: String = container.settings.serverUrl
        if (url.isEmpty()) throw BridgeError("NO_SERVER", "No server URL configured")
        Thread({
            val result: JSONObject = container.online.checkBackend(url)
            host.runOnUi(Runnable { respondOk(id, result) })
        }, "tw-backend-check").start()
    }

    private fun permissionState(): JSONObject {
        val o = JSONObject()
        for (g in PermissionGroup.values()) o.put(g.key, permissions.isGranted(g))
        return o
    }

    private fun buildState(): JSONObject {
        val o = JSONObject()
        o.put("platform", "android")
        o.put("sdk", Build.VERSION.SDK_INT)
        o.put("appVersion", BuildConfig.VERSION_NAME)
        o.put("debug", BuildConfig.DEBUG)
        o.put("permissions", permissionState())
        o.put("network", container.online.networkStatus())
        o.put("transports", container.connections.snapshot())
        o.put("settings", container.settings.toJson())
        o.put("audioRoute", container.audio.describeRoute())
        o.put("audioState", container.audio.state.name)
        o.put("usbHost", container.radio.usb.isHostSupported())
        return o
    }

    @Suppress("unused")
    private fun usbAdapter(): UsbRadioAdapter = container.radio.usb
}
