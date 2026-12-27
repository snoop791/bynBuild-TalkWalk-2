package com.talkiwalki.hybrid.service

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.talkiwalki.hybrid.MainActivity
import com.talkiwalki.hybrid.R
import com.talkiwalki.hybrid.TalkiApp

/**
 * Foreground service that exists ONLY while a communication session is active (native link or
 * online room). It shows a persistent notification, keeps the process alive for audio and offers a
 * "Disconnect" action. It is stopped as soon as the last session ends.
 */
class ForegroundAudioService : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP_ALL -> {
                (application as TalkiApp).container.endAllSessions()
                stopForegroundAndSelf()
                return START_NOT_STICKY
            }
            ACTION_STOP -> {
                stopForegroundAndSelf()
                return START_NOT_STICKY
            }
            else -> {
                val text: String = intent?.getStringExtra(EXTRA_TEXT) ?: getString(R.string.notif_text_default)
                if (!enterForeground(text)) {
                    stopSelf()
                    return START_NOT_STICKY
                }
            }
        }
        return START_NOT_STICKY
    }

    private fun enterForeground(text: String): Boolean {
        createChannel()
        val notification: Notification = buildNotification(text)
        var type = 0
        if (Build.VERSION.SDK_INT >= 29) {
            val micGranted: Boolean = ContextCompat.checkSelfPermission(
                this, Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            type = if (micGranted && Build.VERSION.SDK_INT >= 30) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
            } else {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
            }
        }
        return try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type)
            true
        } catch (e: Exception) {
            (application as TalkiApp).container.diagnostics.error("Service", "Could not enter foreground", e)
            false
        }
    }

    private fun stopForegroundAndSelf() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun createChannel() {
        val manager: NotificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID, getString(R.string.notif_channel_name), NotificationManager.IMPORTANCE_LOW
        )
        channel.description = getString(R.string.notif_channel_desc)
        manager.createNotificationChannel(channel)
    }

    private fun buildNotification(text: String): Notification {
        val open: PendingIntent = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val stop: PendingIntent = PendingIntent.getService(
            this, 1, Intent(this, ForegroundAudioService::class.java).setAction(ACTION_STOP_ALL),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_ptt)
            .setContentTitle(getString(R.string.notif_title))
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setContentIntent(open)
            .addAction(0, getString(R.string.notif_action_disconnect), stop)
            .build()
    }

    companion object {
        const val CHANNEL_ID: String = "talkiwalki_session"
        const val NOTIFICATION_ID: Int = 4711
        const val ACTION_STOP: String = "com.talkiwalki.hybrid.action.STOP"
        const val ACTION_STOP_ALL: String = "com.talkiwalki.hybrid.action.STOP_ALL"
        const val EXTRA_TEXT: String = "text"

        /** Starts (or updates) the service. Failures (e.g. background start restrictions) are reported, not fatal. */
        fun start(context: Context, text: String?): Boolean {
            val intent = Intent(context, ForegroundAudioService::class.java)
            if (text != null) intent.putExtra(EXTRA_TEXT, text.take(80))
            return try {
                ContextCompat.startForegroundService(context, intent)
                true
            } catch (e: Exception) {
                (context.applicationContext as TalkiApp).container.diagnostics.error("Service", "Start refused", e)
                false
            }
        }

        fun stop(context: Context) {
            context.startService(Intent(context, ForegroundAudioService::class.java).setAction(ACTION_STOP))
        }
    }
}
