package com.talkiwalki.hybrid.radio

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.talkiwalki.hybrid.core.Diagnostics
import com.talkiwalki.hybrid.core.EventHub
import org.json.JSONObject

/** Enumerates USB (OTG) devices and checks them against the radio profile registry. */
class UsbRadioAdapter(
    private val context: Context,
    private val diagnostics: Diagnostics,
    private val hub: EventHub
) : RadioAdapter {
    override val link: RadioLink = RadioLink.USB

    private val usb: UsbManager? = context.getSystemService(Context.USB_SERVICE) as UsbManager?
    private var session: RadioSession? = null
    private var connectedId: String? = null

    fun isHostSupported(): Boolean = context.packageManager.hasSystemFeature(PackageManager.FEATURE_USB_HOST)

    private fun infoOf(device: UsbDevice): RadioDeviceInfo {
        val details = LinkedHashMap<String, String>()
        details["deviceName"] = device.deviceName
        details["vid"] = String.format("0x%04X", device.vendorId)
        details["pid"] = String.format("0x%04X", device.productId)
        details["deviceClass"] = device.deviceClass.toString()
        details["interfaces"] = (0 until device.interfaceCount)
            .joinToString(",") { usbClassName(device.getInterface(it).interfaceClass) }
        details["permissionGranted"] = (usb?.hasPermission(device) == true).toString()
        var label: String = "USB ${details["vid"]}:${details["pid"]}"
        try {
            if (usb?.hasPermission(device) == true) {
                device.manufacturerName?.let { details["manufacturer"] = it }
                device.productName?.let {
                    details["product"] = it
                    label = it
                }
            }
        } catch (_: SecurityException) {
        }
        return RadioDeviceInfo(device.deviceName, label, RadioLink.USB, device.vendorId, device.productId, details)
    }

    private fun usbClassName(c: Int): String = when (c) {
        UsbConstants.USB_CLASS_AUDIO -> "audio"
        UsbConstants.USB_CLASS_COMM -> "cdc-comm"
        UsbConstants.USB_CLASS_CDC_DATA -> "cdc-data"
        UsbConstants.USB_CLASS_HID -> "hid"
        UsbConstants.USB_CLASS_VENDOR_SPEC -> "vendor"
        UsbConstants.USB_CLASS_MASS_STORAGE -> "storage"
        else -> "class-$c"
    }

    override fun scan(): List<RadioDevice> {
        val manager: UsbManager = usb ?: return emptyList()
        return manager.deviceList.values.map { classify(infoOf(it)) }
    }

    /** Asks Android for permission to talk to the device. Result arrives as event "radio.usbPermission". */
    fun requestPermission(deviceId: String): Boolean {
        val manager: UsbManager = usb ?: return false
        val device: UsbDevice = manager.deviceList[deviceId] ?: return false
        val action = "com.talkiwalki.hybrid.USB_PERMISSION"
        val receiver: BroadcastReceiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                try {
                    context.unregisterReceiver(this)
                } catch (_: IllegalArgumentException) {
                }
                val o = JSONObject()
                o.put("id", deviceId)
                o.put("granted", intent?.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false) == true)
                hub.emit("radio.usbPermission", o)
            }
        }
        ContextCompat.registerReceiver(context, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
        // USB permission PendingIntents must be mutable on Android 12+ (system fills in extras).
        val flags: Int = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
        val intent: Intent = Intent(action).setPackage(context.packageName)
        manager.requestPermission(device, PendingIntent.getBroadcast(context, 0, intent, flags))
        return true
    }

    override fun connect(deviceId: String): RadioConnectResult {
        val manager: UsbManager = usb ?: return RadioConnectResult(false, "UNSUPPORTED", "USB host mode not available")
        val raw: UsbDevice = manager.deviceList[deviceId]
            ?: return RadioConnectResult(false, "DEVICE_NOT_FOUND", "USB device not attached")
        val device: RadioDevice = classify(infoOf(raw))
        if (device.compatibility != Compatibility.SUPPORTED) {
            return RadioConnectResult(false, "NOT_SUPPORTED", device.reason)
        }
        if (!manager.hasPermission(raw)) {
            return RadioConnectResult(false, "PERMISSION_REQUIRED", "USB permission has not been granted")
        }
        val profile: RadioProfile = RadioProfiles.find(device.info)
            ?: return RadioConnectResult(false, "NOT_SUPPORTED", device.reason)
        val opened: RadioSession? = try {
            profile.open(context, device.info)
        } catch (e: Exception) {
            diagnostics.error("Radio", "USB profile open failed", e)
            null
        }
        if (opened == null) return RadioConnectResult(false, "OPEN_FAILED", "Profile could not open the device")
        session = opened
        connectedId = deviceId
        return RadioConnectResult(true, "CONNECTED", "Connected")
    }

    override fun disconnect() {
        session?.close()
        session = null
        connectedId = null
    }

    override fun connectedDeviceId(): String? = connectedId

    override fun diagnose(deviceId: String): List<String> {
        val lines = ArrayList<String>()
        if (!isHostSupported()) lines.add("This device does not support USB host (OTG) mode")
        val device: RadioDevice? = scan().firstOrNull { it.info.id == deviceId }
        if (device == null) {
            lines.add("USB device is not attached")
        } else {
            lines.add("Compatibility: ${device.compatibility} - ${device.reason}")
            for ((k: String, v: String) in device.info.details) lines.add("$k = $v")
            if (device.info.details["interfaces"]?.contains("audio") == true) {
                lines.add("USB audio class: Android handles this as a normal audio device; it is not a radio protocol.")
            }
        }
        return lines
    }
}
