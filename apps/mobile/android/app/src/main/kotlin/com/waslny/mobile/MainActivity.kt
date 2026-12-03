package com.waslny.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import io.flutter.embedding.android.FlutterActivity

class MainActivity : FlutterActivity() {
	override fun onCreate(savedInstanceState: android.os.Bundle?) {
		super.onCreate(savedInstanceState)
		createNotificationChannels()
	}

	private fun createNotificationChannels() {
		if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
			val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
			val channelId = getString(R.string.channel_id_trip_alerts)

			// Only create the channel when it is missing. Deleting an existing
			// channel resets the user's sound/importance choices on every launch.
			if (manager.getNotificationChannel(channelId) == null) {
				val tripAlertsChannel = NotificationChannel(
					channelId,
					getString(R.string.channel_name_trip_alerts),
					NotificationManager.IMPORTANCE_HIGH
				).apply {
					description = getString(R.string.channel_description_trip_alerts)
					enableVibration(true)
					vibrationPattern = longArrayOf(0, 500, 200, 500)
					lockscreenVisibility = Notification.VISIBILITY_PUBLIC
					try {
						val soundUri = Uri.parse("android.resource://$packageName/${R.raw.trip_alert_sound}")
						val audioAttributes = AudioAttributes.Builder()
							.setUsage(AudioAttributes.USAGE_NOTIFICATION)
							.setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
							.build()
						setSound(soundUri, audioAttributes)
					} catch (_: Exception) {
						// Fall back to the default notification sound.
					}
				}
				manager.createNotificationChannel(tripAlertsChannel)
			}

			val appUpdatesId = getString(R.string.channel_id_app_updates)
			if (manager.getNotificationChannel(appUpdatesId) == null) {
				val appUpdatesChannel = NotificationChannel(
					appUpdatesId,
					getString(R.string.channel_name_app_updates),
					NotificationManager.IMPORTANCE_HIGH
				).apply {
					description = getString(R.string.channel_description_app_updates)
					lockscreenVisibility = Notification.VISIBILITY_PUBLIC
				}
				manager.createNotificationChannel(appUpdatesChannel)
			}
		}
	}
}
