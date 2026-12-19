import 'dart:convert';

import 'package:dsh_app/state/host_ref.dart';
import 'package:dsh_app/state/selection_state.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

final class _Starts extends ProviderObserver {
  final providers = <Object>{};
  final failures = <Object>[];

  @override
  void didAddProvider(ProviderObserverContext context, Object? value) => providers.add(context.provider);

  @override
  void providerDidFail(ProviderObserverContext context, Object error, StackTrace stackTrace) => failures.add(error);
}

ProviderContainer _open([_Starts? starts]) {
  final container = ProviderContainer(observers: [?starts]);
  addTearDown(container.dispose);
  return container;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('cold start ignores old saved selection without initializing a host or preferences graph', () async {
    final saved = jsonEncode({'host': 'local:local', 'sessionId': 'saved-local'});
    SharedPreferences.setMockInitialValues({'last_session_selection': saved, 'last_session_id': 'legacy'});
    final starts = _Starts();
    final container = _open(starts);
    expect(container.read(currentSessionProvider), isNull);
    await container.pump();
    expect(container.read(currentSessionProvider), isNull);
    expect(starts.providers, {currentSessionProvider});
    expect(starts.failures, isEmpty);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString('last_session_selection'), saved);
    expect(prefs.getString('last_session_id'), 'legacy');
  });

  test('explicit choices remain live in memory but never persist', () async {
    final container = _open();
    final controller = container.read(currentSessionProvider.notifier);
    controller.select('notification-session');
    expect(container.read(currentSessionProvider), 'notification-session');
    controller.select('sidebar-session');
    expect(container.read(currentSessionProvider), 'sidebar-session');
    controller.select(null);
    controller.select(null);
    expect(container.read(currentSessionProvider), isNull);
    expect(controller.selectionRevision, 4);
    await container.pump();
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.containsKey('last_session_selection'), isFalse);
    expect(prefs.containsKey('last_session_id'), isFalse);
  });

  test('a fresh container never restores the previous container selection', () async {
    final first = _open();
    first.read(currentSessionProvider.notifier).select('old-page');
    final restarted = _open();
    expect(restarted.read(currentSessionProvider), isNull);
    expect(restarted.read(currentSessionProvider.notifier).selectionRevision, 0);
    restarted.read(currentSessionProvider.notifier).select('explicit-shortcut');
    expect(restarted.read(currentSessionProvider), 'explicit-shortcut');
    await restarted.pump();
    expect(first.read(currentSessionProvider), 'old-page');
  });

  test('remote selection and other settings remain untouched', () async {
    final saved = jsonEncode({'host': 'relay:saved-mac', 'sessionId': 'remote'});
    SharedPreferences.setMockInitialValues({
      'active_host': 'remote-host',
      'last_session_selection': saved,
      'remote_auto_connect_on_startup': true,
    });
    final container = _open();
    expect(container.read(currentSessionProvider), isNull);
    expect(container.read(activeHostProvider), HostRef.local);
    container.read(currentSessionProvider.notifier).select('chosen');
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString('last_session_selection'), saved);
    expect(prefs.getString('active_host'), 'remote-host');
    expect(prefs.getBool('remote_auto_connect_on_startup'), isTrue);
  });
}
