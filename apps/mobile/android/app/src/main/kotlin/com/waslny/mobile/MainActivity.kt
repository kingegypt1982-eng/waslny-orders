package com.waslny.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.provider.Settings
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
	private var alertPlayer: MediaPlayer? = null

	override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
		super.configureFlutterEngine(flutterEngine)
		MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "com.waslny.mobile/settings")
			.setMethodCallHandler { call, result ->
				when (call.method) {
					"openAppSettings" -> result.success(openSettings(appSettingsIntent()))
					"openNotificationSettings" -> result.success(openNotificationSettings())
					"playTripAlertSound" -> result.success(playTripAlertSound())
					"startTripAlertLoop" -> result.success(startTripAlertLoop())
					"stopTripAlertSound" -> result.success(stopTripAlertSound())
					else -> result.notImplemented()
				}
			}
	}

	override fun onDestroy() {
		alertPlayer?.release()
		alertPlayer = null
		super.onDestroy()
	}

	/// Plays res/raw/trip_alert_sound.mp3 while the app is in the foreground.
	/// The system notification itself is handled by the FCM channel; this is
	/// only the in-app sound firebase_messaging cannot produce.
	private fun playTripAlertSound(): Boolean {
		return try {
			alertPlayer?.release()
			alertPlayer = MediaPlayer.create(this, R.raw.trip_alert_sound)
			alertPlayer?.setOnCompletionListener { player ->
				player.release()
				if (alertPlayer === player) alertPlayer = null
			}
			alertPlayer?.start()
			alertPlayer != null
		} catch (_: Exception) {
			false
		}
	}

	/// Repeats the ride-alert tone while an offer card is on screen. Dart owns
	/// the offer deadline and calls stopTripAlertSound, so this player can never
	/// outlive the offer.
	private fun startTripAlertLoop(): Boolean {
		return try {
			alertPlayer?.release()
			alertPlayer = MediaPlayer.create(this, R.raw.trip_alert_sound)?.apply {
				isLooping = true
			}
			alertPlayer?.start()
			alertPlayer != null
		} catch (_: Exception) {
			false
		}
	}

	/// Stops and releases the looping player. Safe to call when nothing plays.
	private fun stopTripAlertSound(): Boolean {
		val player = alertPlayer ?: return true
		alertPlayer = null
		return try {
			try {
				player.stop()
			} catch (_: Exception) {
				// Not started yet; release is still required.
			}
			player.release()
			true
		} catch (_: Exception) {
			false
		}
	}

	override fun onCreate(savedInstanceState: android.os.Bundle?) {
		super.onCreate(savedInstanceState)
		createNotificationChannels()
	}

	private fun openNotificationSettings(): Boolean {
		if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
			return openSettings(appSettingsIntent())
		}
		val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
			putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
		}
		return openSettings(intent)
	}

	private fun appSettingsIntent() = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
		data = Uri.fromParts("package", packageName, null)
	}

	private fun openSettings(intent: Intent): Boolean = try {
		startActivity(intent)
		true
	} catch (_: Exception) {
		false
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
					NotificationManager.IMPORTANCE_MAX
				).apply {
					description = getString(R.string.channel_description_trip_alerts)
					enableVibration(true)
					vibrationPattern = longArrayOf(0, 500, 200, 500)
					enableLights(true)
					lightColor = android.graphics.Color.GREEN
					lockscreenVisibility = Notification.VISIBILITY_PUBLIC
					setShowBadge(true)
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
