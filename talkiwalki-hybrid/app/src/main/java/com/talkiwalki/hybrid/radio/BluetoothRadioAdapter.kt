package com.talkiwalki.hybrid.radio

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.talkiwalki.hybrid.core.Diagnostics

/** Lists paired Bluetooth devices and checks them against the radio profile registry. */
@SuppressLint("MissingPermission")
class BluetoothRadioAdapter(
    private val context: Context,
    private val diagnostics: Diagnostics
) : RadioAdapter {
    override val link: RadioLink = RadioLink.BLUETOOTH

    private val adapter: BluetoothAdapter? =
        (context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager?)?.adapter
    private var session: RadioSession? = null
    private var connectedId: String? = null

    private fun permitted(): Boolean {
        val permission: String = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Manifest.permission.BLUETOOTH_CONNECT
        } else {
            Manifest.permission.BLUETOOTH
        }
        return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
    }

    private fun infoOf(device: BluetoothDevice): RadioDeviceInfo {
        val details = LinkedHashMap<String, String>()
        val name: String = try {
            device.name ?: device.address
        } catch (_: SecurityException) {
            device.address
        }
        details["address"] = device.address
        try {
            val cls: BluetoothClass? = device.bluetoothClass
            if (cls != null) {
                details["majorClass"] = "0x" + Integer.toHexString(cls.majorDeviceClass)
                details["deviceClass"] = "0x" + Integer.toHexString(cls.deviceClass)
            }
            details["bondState"] = device.bondState.toString()
            val uuids = device.uuids
            if (uuids != null) details["serviceUuids"] = uuids.joinToString(",") { it.uuid.toString() }
        } catch (_: SecurityException) {
        }
        return RadioDeviceInfo(device.address, name, RadioLink.BLUETOOTH, null, null, details)
    }

    override fun scan(): List<RadioDevice> {
        val a: BluetoothAdapter = adapter ?: return emptyList()
        if (!permitted() || !a.isEnabled) return emptyList()
        return try {
            a.bondedDevices.map { classify(infoOf(it)) }
        } catch (_: SecurityException) {
            emptyList()
        }
    }

    override fun connect(deviceId: String): RadioConnectResult {
        val device: RadioDevice = scan().firstOrNull { it.info.id == deviceId }
            ?: return RadioConnectResult(false, "DEVICE_NOT_FOUND", "Device is not paired or Bluetooth is unavailable")
        if (device.compatibility != Compatibility.SUPPORTED) {
            return RadioConnectResult(false, "NOT_SUPPORTED", device.reason)
        }
        val profile: RadioProfile = RadioProfiles.find(device.info)
            ?: return RadioConnectResult(false, "NOT_SUPPORTED", device.reason)
        val opened: RadioSession? = try {
            profile.open(context, device.info)
        } catch (e: Exception) {
            diagnostics.error("Radio", "Profile open failed", e)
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
        if (adapter == null) lines.add("This device has no Bluetooth adapter")
        else if (!adapter.isEnabled) lines.add("Bluetooth is switched off")
        if (!permitted()) lines.add("Bluetooth permission is missing")
        val device: RadioDevice? = scan().firstOrNull { it.info.id == deviceId }
        if (device == null) {
            lines.add("Device is not in the paired device list")
        } else {
            lines.add("Compatibility: ${device.compatibility} - ${device.reason}")
            for ((k: String, v: String) in device.info.details) lines.add("$k = $v")
        }
        return lines
    }
}
