package app.instashops.deviceguard

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build

object LockNotifications {
    private const val CHANNEL_ID = "lockguard_device_status"
    private const val NOTIFICATION_ID = 7201

    fun show(context: Context) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
            manager.activeNotifications.any { it.id == NOTIFICATION_ID }
        ) {
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    "Device status and payment reminders",
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply { description = "Visible notices for LockGuard device status." },
            )
        }
        val lockScreenIntent = Intent(context, LockScreenActivity::class.java)
            .addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP,
            )
        val openLockScreen = PendingIntent.getActivity(
            context,
            1,
            lockScreenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(context, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(context)
        }
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setContentTitle("LockGuard device status")
            .setContentText("Open to review the installment status and contact the shop.")
            .setCategory(Notification.CATEGORY_STATUS)
            .setContentIntent(openLockScreen)
            .setFullScreenIntent(openLockScreen, true)
            .setAutoCancel(false)
            .setOngoing(true)
            .build()
        manager.notify(NOTIFICATION_ID, notification)
        // Launch once when the lock notification is first created. Repeated
        // check-ins must not reopen the full-screen activity over the customer.
        runCatching { context.startActivity(lockScreenIntent) }
    }

    fun dismiss(context: Context) {
        (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
            .cancel(NOTIFICATION_ID)
    }
}
