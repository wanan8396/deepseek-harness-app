// Current phone-shell startup, restoration and computer isolation regressions.
import 'dart:convert';

import 'package:dsh_app/runtime/runtime_state.dart';
import 'package:dsh_app/runtime/runtime_bridge.dart';
import 'package:dsh_app/state/access_state.dart';
import 'package:dsh_app/state/host_ref.dart';
import 'package:dsh_app/state/onboarding_state.dart';
import 'package:dsh_app/state/selection_state.dart';
import 'package:dsh_app/state/settings_state.dart';
import 'package:dsh_app/ui/access/lite_permissions_page.dart';
import 'package:dsh_app/ui/onboarding/access_step.dart';
import 'package:dsh_app/ui/onboarding/onboarding_flow.dart';
import 'package:dsh_app/ui/onboarding/runtime_setup_page.dart';
import 'package:dsh_app/ui/shell/root_gate.dart';
import 'package:dsh_app/ui/web/local_web_screen.dart';
import 'package:dsh_app/ui/web/mode_home.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

// ignore: depend_on_referenced_packages
import '../access/support.dart';
import '../onboarding/local_optional_support.dart';
import '../onboarding/parallel_setup_support.dart';
import '../support/lite_harness.dart';

Future<GateRig> _pumpLocalGate(
  WidgetTester tester, {
  LocalRuntimeState runtime = const LocalRuntimeState(loaded: true, status: missingStatus),
  OnboardingPrefs prefs = const OnboardingPrefs(loaded: true, welcomeSeen: true),
  AppSettings settings = const AppSettings(loaded: true),
  FakeAccessDriver? driver,
  List<Override> overrides = const [],
}) async {
  final fake = UnpackingRuntime(runtime);
  usePhoneSurface(tester);
  await tester.pumpWidget(
    goldenApp(
      home: const RootGate(),
      brightness: Brightness.light,
      prefs: prefs,
      overrides: [
        localRuntimeProvider.overrideWith(() => fake),
        settingsProvider.overrideWith(() => FakeSettings(settings)),
        footprint(roomyPhone),
        accessDriverProvider.overrideWithValue(
          driver ?? FakeAccessDriver(const AccessReadings(storage: true, notifications: true, battery: true)),
        ),
        ...overrides,
      ],
    ),
  );
  await frames(tester);
  return GateRig(fake, ProviderScope.containerOf(tester.element(find.byType(RootGate))));
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));
  for (final kind in ['ssh', 'relay']) {
    test('stored $kind preferences are ignored and preserved', () async {
      final previous = jsonEncode({'kind': kind, 'id': 'old-host'});
      final saved = jsonEncode([
        {'id': 'old-ssh', 'host': 'saved.example', 'user': 'user'},
      ]);
      SharedPreferences.setMockInitialValues({
        'active_host': previous,
        'last_session_id': 'old-session',
        'remote_ssh_hosts': saved,
        'remote_auto_connect_on_startup': true,
      });
      final c = ProviderContainer();
      addTearDown(c.dispose);
      final observed = <HostRef>[];
      c.listen(activeHostProvider, (_, next) => observed.add(next), fireImmediately: true);
      c.read(currentSessionProvider.notifier).select('local-session');
      for (var i = 0; i < 20; i++) {
        await Future<void>.delayed(Duration.zero);
      }
      expect(c.read(activeHostProvider), HostRef.local);
      expect(observed, everyElement(HostRef.local));
      expect(c.read(currentSessionProvider), 'local-session');
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getString('active_host'), previous);
      expect(prefs.getString('last_session_id'), 'old-session');
      expect(prefs.getString('remote_ssh_hosts'), saved);
      expect(prefs.getBool('remote_auto_connect_on_startup'), isTrue);
    });
  }
  test('old native and layout preferences never select a native product', () async {
    for (final old in ['native', 'web', 'old-value']) {
      SharedPreferences.setMockInitialValues({'ui_mode': old, 'web_phone_layout': false});
      final c = ProviderContainer();
      c.read(settingsProvider);
      for (var i = 0; i < 20; i++) {
        await Future<void>.delayed(Duration.zero);
      }
      expect(c.read(settingsProvider).loaded, isTrue);
      expect(c.read(settingsProvider).webPhoneLayout, isTrue);
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getString('ui_mode'), old);
      expect(prefs.getBool('web_phone_layout'), isFalse);
      c.dispose();
    }
  });
  test('old local opt-out never skips missing, installing or outdated setup', () {
    const prefs = OnboardingPrefs(loaded: true, welcomeSeen: true, localDeclined: true, keySkipped: true);
    for (final status in [
      missingStatus,
      installingStatus,
      failedStatus,
      const RuntimeStatus(phase: RuntimePhase.notInstalled, bundledVersion: bundled, installedVersion: 'old'),
    ]) {
      expect(initialOnboardingStep(status: status, prefs: prefs), OnboardingStep.access);
    }
    expect(
      initialOnboardingStep(status: missingStatus, prefs: const OnboardingPrefs(localDeclined: true)),
      OnboardingStep.access,
    );
    expect(initialOnboardingStep(status: stoppedStatus, prefs: prefs), isNull);
    expect(initialOnboardingStep(status: missingStatus, prefs: prefs), OnboardingStep.access);
  });
  test('saved setup resumes permissions until completed, and finishing while access is saved', () {
    for (final status in [missingStatus, installingStatus, failedStatus, stoppedStatus]) {
      expect(
        initialOnboardingStep(
          status: status,
          prefs: const OnboardingPrefs(loaded: true, localDeclined: true, setupStep: SetupStep.access),
        ),
        OnboardingStep.access,
      );
    }
    expect(
      initialOnboardingStep(
        status: installingStatus,
        prefs: const OnboardingPrefs(loaded: true, setupStep: SetupStep.finishing),
      ),
      OnboardingStep.access,
    );
    expect(
      initialOnboardingStep(
        status: stoppedStatus,
        prefs: const OnboardingPrefs(loaded: true, setupStep: SetupStep.finishing),
      ),
      isNull,
    );
    expect(
      initialOnboardingStep(
        status: stoppedStatus,
        prefs: const OnboardingPrefs(loaded: true, accessComplete: true, setupStep: SetupStep.finishing),
      ),
      isNull,
    );
    expect(
      initialOnboardingStep(
        status: missingStatus,
        prefs: const OnboardingPrefs(loaded: true, accessComplete: true, setupStep: SetupStep.finishing),
      ),
      OnboardingStep.finishing,
    );
  });
  testWidgets('fresh setup installs once, uses files/background permissions and starts only after finishing', (
    tester,
  ) async {
    final driver = FakeAccessDriver(
      offPhone,
      answer: (item, now) => readingsWith(
        now,
        storage: item == AccessItem.storage ? true : now.storage,
        notifications: item == AccessItem.notifications ? true : now.notifications,
        battery: item == AccessItem.battery ? true : now.battery,
      ),
    );
    final rig = await _pumpLocalGate(tester, driver: driver);
    expect(find.byType(AccessStepPage), findsOneWidget);
    expect(find.byType(LitePermissionsPage), findsOneWidget);
    expect(find.bySemanticsLabel('第 1 步，共 2 步'), findsOneWidget);
    expect(rig.runtime.calls, isEmpty);
    expect(rig.prefs.setupStep, isNull);
    for (final name in ['storage', 'notifications', 'battery', 'vendorBackground', 'autostart']) {
      expect(find.byKey(ValueKey('lite-permission-row-$name')), findsOneWidget);
    }
    for (final name in ['accessibility', 'overlay', 'mic', 'root']) {
      expect(find.byKey(ValueKey('lite-permission-row-$name')), findsNothing);
    }
    for (final item in [
      AccessItem.storage,
      AccessItem.notifications,
      AccessItem.battery,
      AccessItem.vendorBackground,
      AccessItem.autostart,
    ]) {
      final key = ValueKey('lite-permission-get-${item.name}');
      await tester.ensureVisible(find.byKey(key));
      await tester.tap(find.byKey(key));
      await frames(tester);
      if (item.vendor) {
        final confirm = ValueKey('lite-permission-confirm-${item.name}');
        await tester.ensureVisible(find.byKey(confirm));
        await tester.tap(find.byKey(confirm));
        await frames(tester);
      }
    }
    await tester.ensureVisible(find.byKey(const ValueKey('lite-permissions-continue')));
    await tester.tap(find.byKey(const ValueKey('lite-permissions-continue')));
    await tester.pump();
    await tester.pump();
    expect(find.byType(RuntimeSetupPage), findsOneWidget);
    expect(rig.prefs.setupStep, SetupStep.finishing);
    expect(rig.prefs.accessComplete, isTrue);
    expect(rig.runtime.calls, ['install']);
    rig.runtime.finish();
    await frames(tester);
    expect(find.byType(ModeHome), findsOneWidget);
    for (var i = 0; i < 100 && rig.runtime.calls.length < 2; i++) {
      await tester.pump(const Duration(milliseconds: 20));
    }
    expect(rig.runtime.calls, ['install', 'start']);
    await frames(tester);
    expect(rig.runtime.calls, ['install', 'start']);
    expect(driver.opened, ['storage', 'notifications', 'battery', 'vendorBackground', 'autostart']);
    expect(rig.prefs.setupStep, isNull);
    expect(tester.takeException(), isNull);
  });
  testWidgets('an already installed user with no setup marker enters home without onboarding', (tester) async {
    final rig = await _pumpLocalGate(tester, runtime: const LocalRuntimeState(loaded: true, status: stoppedStatus));
    expect(find.byType(ModeHome), findsOneWidget);
    expect(find.byType(AccessStepPage), findsNothing);
    expect(find.byType(LocalWebScreen), findsOneWidget);
    expect(rig.runtime.calls, ['start'], reason: 'the home owns exactly one normal runtime start');
  });
  testWidgets('a new install cannot start unpacking until permissions finish', (tester) async {
    final driver = FakeAccessDriver(offPhone);
    final rig = await _pumpLocalGate(tester, driver: driver);
    expect(find.byType(AccessStepPage), findsOneWidget);
    expect(rig.runtime.calls, isEmpty);
    await tester.ensureVisible(find.byKey(const ValueKey('lite-permissions-continue')));
    await tester.tap(find.byKey(const ValueKey('lite-permissions-continue')));
    await frames(tester);
    expect(find.byType(AccessStepPage), findsOneWidget);
    expect(rig.runtime.calls, isEmpty);
    expect(rig.prefs.accessComplete, isFalse);
    expect((await SharedPreferences.getInstance()).getBool('onboarding_access_complete'), isNull);
  });
  testWidgets('an interrupted install with a saved finishing marker resumes without repeating access', (tester) async {
    final rig = await _pumpLocalGate(
      tester,
      runtime: unpackingState(0.4),
      prefs: const OnboardingPrefs(loaded: true, accessComplete: true, setupStep: SetupStep.finishing),
    );
    expect(find.byType(RuntimeSetupPage), findsOneWidget);
    expect(find.byType(AccessStepPage), findsNothing);
    expect(rig.runtime.calls, isEmpty);
    rig.runtime.finish();
    await frames(tester);
    expect(find.byType(ModeHome), findsOneWidget);
    expect(rig.runtime.calls, ['start']);
  });
  testWidgets('an old partial setup without a finishing marker resumes access first', (tester) async {
    final driver = FakeAccessDriver(const AccessReadings(storage: true, notifications: true, battery: true));
    final rig = await _pumpLocalGate(
      tester,
      prefs: const OnboardingPrefs(loaded: true, setupStep: SetupStep.finishing),
      driver: driver,
    );
    expect(find.byType(AccessStepPage), findsOneWidget);
    expect(rig.runtime.calls, isEmpty);
    await tester.ensureVisible(find.byKey(const ValueKey('lite-permissions-continue')));
    await tester.tap(find.byKey(const ValueKey('lite-permissions-continue')));
    await frames(tester);
    expect(find.byType(RuntimeSetupPage), findsOneWidget);
    expect(rig.prefs.accessComplete, isTrue);
    expect(rig.runtime.calls, ['install']);
    await frames(tester);
    expect(rig.prefs.setupStep, SetupStep.finishing);
  });
  testWidgets('failed finishing has explicit retry and no retired remote escape', (tester) async {
    await pumpGate(
      tester,
      runtime: const LocalRuntimeState(loaded: true, status: failedStatus),
      prefs: const OnboardingPrefs(loaded: true, accessComplete: true, setupStep: SetupStep.finishing),
    );
    expect(find.byType(RuntimeSetupPage), findsOneWidget);
    expect(find.widgetWithText(FilledButton, '重试'), findsOneWidget);
    expect(find.text('改用远程主机'), findsNothing);
    expect(tester.takeException(), isNull);
  });
  testWidgets('upgrade installs once then waiting page owns exactly one start', (tester) async {
    final rig = await _pumpLocalGate(
      tester,
      runtime: const LocalRuntimeState(
        loaded: true,
        status: RuntimeStatus(phase: RuntimePhase.notInstalled, bundledVersion: bundled, installedVersion: 'old'),
      ),
      prefs: const OnboardingPrefs(loaded: true, accessComplete: true),
    );
    expect(find.byType(RuntimeSetupPage), findsOneWidget);
    expect(rig.runtime.calls, ['install']);
    rig.runtime.finish();
    await frames(tester, 20);
    expect(find.byType(ModeHome), findsOneWidget);
    expect(rig.runtime.calls, ['install', 'start']);
    await frames(tester);
    expect(rig.runtime.calls, ['install', 'start']);
  });
  testWidgets('runtime removal returns to installation without erasing saved setup', (tester) async {
    final rig = await _pumpLocalGate(
      tester,
      runtime: const LocalRuntimeState(loaded: true, status: stoppedStatus),
      prefs: const OnboardingPrefs(loaded: true, accessComplete: true),
      settings: const AppSettings(loaded: true, autoStartLocal: false),
    );
    expect(find.byType(LocalWebScreen), findsOneWidget);
    rig.runtime.emit(missingStatus);
    await frames(tester);
    expect(find.byType(RuntimeSetupPage), findsOneWidget);
    expect(rig.runtime.calls, ['start', 'install']);
  });
  testWidgets('local mode starts once despite saved auto-start false and window rebuilds', (tester) async {
    final rig = await _pumpLocalGate(
      tester,
      runtime: const LocalRuntimeState(loaded: true, status: stoppedStatus),
      settings: const AppSettings(loaded: true, autoStartLocal: false),
    );
    expect(rig.runtime.calls, ['start']);
    rig.runtime.emit(stoppedStatus);
    tester.view.physicalSize = const Size(1688, 780);
    await frames(tester);
    expect(rig.runtime.calls, ['start']);
    expect(tester.takeException(), isNull);
  });
}
