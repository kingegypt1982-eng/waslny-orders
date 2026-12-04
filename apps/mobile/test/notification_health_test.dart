import 'package:flutter_test/flutter_test.dart';
import 'package:wasalny_orders/core/app_settings_service.dart';

void main() {
  NotificationHealth health({
    bool notificationsEnabled = true,
    bool channelExists = true,
    int channelImportance = 4,
    bool channelSound = true,
    bool dnd = false,
    bool batteryIgnored = true,
  }) => NotificationHealth(
    notificationsEnabled: notificationsEnabled,
    channelExists: channelExists,
    channelImportance: channelImportance,
    channelSound: channelSound,
    dnd: dnd,
    batteryOptimizationsIgnored: batteryIgnored,
  );

  test('healthy when every check passes', () {
    final status = health();
    expect(status.isHealthy, isTrue);
    expect(status.blockingReason, isNull);
  });

  test('parses the native map with safe defaults', () {
    final status = NotificationHealth.fromMap({
      'notificationsEnabled': true,
      'channelExists': true,
      'channelImportance': 4,
      'channelSound': true,
      'dnd': false,
      'batteryOptimizationsIgnored': true,
    });

    expect(status.isHealthy, isTrue);
  });

  test('missing keys default to a blocking health state', () {
    final status = NotificationHealth.fromMap({});
    expect(status.notificationsEnabled, isFalse);
    expect(status.channelImportance, -1);
    expect(status.isHealthy, isFalse);
    expect(status.blockingReason, 'notifications_disabled');
  });

  test('reports the first blocking reason in severity order', () {
    expect(
      health(notificationsEnabled: false).blockingReason,
      'notifications_disabled',
    );
    expect(health(channelExists: false).blockingReason, 'channel_missing');
    expect(health(channelImportance: 0).blockingReason, 'channel_blocked');
    expect(health(channelSound: false).blockingReason, 'channel_sound_off');
    expect(health(dnd: true).blockingReason, 'dnd_on');
    expect(
      health(batteryIgnored: false).blockingReason,
      'battery_optimization',
    );
  });
}
