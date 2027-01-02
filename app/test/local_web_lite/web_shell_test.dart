// ignore_for_file: depend_on_referenced_packages

import 'dart:convert';

import 'package:dsh_app/l10n/l10n.dart';
import 'package:dsh_app/ui/onboarding/local_install.dart';
import 'package:dsh_app/ui/theme/app_icons.dart';
import 'package:dsh_app/ui/web/web_view_page.dart';
import 'package:dsh_app/links/launcher_entries.dart';
import 'package:dsh_app/links/share_intake.dart';
import 'package:dsh_app/runtime/runtime_bridge.dart';
import 'package:dsh_app/runtime/runtime_state.dart';
import 'package:dsh_app/state/local_connection_state.dart';
import 'package:dsh_app/state/ui_mode_state.dart';
import 'package:dsh_app/state/selection_state.dart';
import 'package:dsh_app/state/host_ref.dart';
import 'package:dsh_app/state/settings_state.dart';
import 'package:dsh_app/ui/notify/chat_alert_host.dart';
import 'package:dsh_app/ui/web/local_web_screen.dart';
import 'package:dsh_app/ui/web/startup_cover.dart';
import 'package:dsh_app/ui/web/web_home.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:webview_flutter_platform_interface/webview_flutter_platform_interface.dart';

import '../support/lite_harness.dart';
import '../web/support/fake_webview.dart';

class _LoadingRuntime extends LocalRuntimeController {
  _LoadingRuntime(this.initial, {this.loaded = true, this.failStart = false});
  final RuntimeStatus initial;
  final bool loaded;
  final bool failStart;
  int starts = 0;

  @override
  LocalRuntimeState build() => LocalRuntimeState(loaded: loaded, status: initial);

  @override
  Future<void> start() async {
    starts++;
    if (failStart) throw StateError('fixture_start_failed');
  }

  void report(RuntimeStatus next) => state = LocalRuntimeState(loaded: true, status: next);
}

class _StoppedRuntime extends LocalRuntimeController {
  @override
  LocalRuntimeState build() =>
      const LocalRuntimeState(loaded: true, status: RuntimeStatus(phase: RuntimePhase.installed));
}

class _RunningRuntime extends LocalRuntimeController {
  @override
  LocalRuntimeState build() => const LocalRuntimeState(
    loaded: true,
    status: RuntimeStatus(phase: RuntimePhase.running, baseUrl: 'http://127.0.0.1:3080', token: 'fixture'),
  );
}

class _NoOfficialConnection extends OfficialLocalConnectionController {
  @override
  Future<HostConnection?> build() async => null;
}

void _window(WidgetTester tester, Size size) {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = size;
  tester.view.padding = const FakeViewPadding(top: 24, bottom: 24);
  tester.view.viewPadding = const FakeViewPadding(top: 24, bottom: 24);
  addTearDown(tester.view.reset);
}

Future<FakeWebViewController> _liveHome(WidgetTester tester, Size size) async {
  _window(tester, size);
  final platform = FakeWebViewPlatform();
  WebViewPlatform.instance = platform;
  await tester.pumpWidget(
    testApp(
      const WebHome(),
      overrides: [
        ...ShellHarness(runtime: _RunningRuntime.new, settings: const AppSettings(loaded: true)).overrides,
        // Geometry fixtures do not provide an actual local HTTP/mux service.
        officialLocalConnectionProvider.overrideWith(_NoOfficialConnection.new),
        recentShortcutsProvider.overrideWithValue(const []),
      ],
    ),
  );
  for (var i = 0; i < 30 && (platform.controllers.isEmpty || platform.controller.loads.isEmpty); i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    await tester.pump();
  }
  expect(platform.controller.loads, isNotEmpty);
  platform.controller.finish();
  await pumpFrames(tester);
  return platform.controller;
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  group('phone-local web shell', () {
    testWidgets('installed engine starts once after status load and shows only waiting', (tester) async {
      final runtime = _LoadingRuntime(const RuntimeStatus(phase: RuntimePhase.installed), loaded: false);
      usePhoneView(tester);
      await tester.pumpWidget(
        testApp(const LocalWebScreen(), overrides: ShellHarness(runtime: () => runtime).overrides),
      );
      await pumpFrames(tester);
      expect(runtime.starts, 0);
      expect(find.byKey(const ValueKey('local-web-startup-cover')), findsOneWidget);
      expect(find.text(appL10n.localWebExploreBeyond), findsOneWidget);
      expect(find.byType(LinearProgressIndicator), findsOneWidget);
      runtime.report(const RuntimeStatus(phase: RuntimePhase.installed));
      await pumpFrames(tester);
      expect(runtime.starts, 1);
      runtime.report(const RuntimeStatus(phase: RuntimePhase.installed));
      tester.view.physicalSize = const Size(1688, 780);
      await pumpFrames(tester);
      expect(runtime.starts, 1);
      expect(find.byType(LinearProgressIndicator), findsOneWidget);
      expect(find.byKey(const ValueKey('local-web-startup-cover')), findsOneWidget);
      expect(find.text(appL10n.localWebExploreBeyond), findsOneWidget);
      expect(find.byIcon(AppIcons.engine), findsNothing);
      expect(find.byTooltip('Engine status'), findsNothing);
      expect(find.byKey(const ValueKey('local-web-retry')), findsNothing);
      expect(find.byKey(const ValueKey('web-controls-bottom')), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('startup failure waits for explicit retry rather than looping', (tester) async {
      final runtime = _LoadingRuntime(const RuntimeStatus(phase: RuntimePhase.installed), failStart: true);
      await tester.pumpWidget(
        testApp(const LocalWebScreen(), overrides: ShellHarness(runtime: () => runtime).overrides),
      );
      await pumpFrames(tester);
      expect(runtime.starts, 1);
      expect(find.byKey(const ValueKey('local-web-retry')), findsOneWidget);
      expect(find.byType(LinearProgressIndicator), findsNothing);
      runtime.report(const RuntimeStatus(phase: RuntimePhase.error, error: 'fixture failure'));
      await pumpFrames(tester);
      runtime.report(const RuntimeStatus(phase: RuntimePhase.installed));
      await pumpFrames(tester);
      expect(runtime.starts, 1);
      expect(find.byKey(const ValueKey('local-web-retry')), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('local-web-retry')));
      await pumpFrames(tester);
      expect(runtime.starts, 2);
      expect(find.byIcon(AppIcons.engine), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('running status enters webpage without an engine management step', (tester) async {
      final runtime = _LoadingRuntime(const RuntimeStatus(phase: RuntimePhase.installed));
      WebViewPlatform.instance = FakeWebViewPlatform();
      await tester.pumpWidget(
        testApp(const LocalWebScreen(), overrides: ShellHarness(runtime: () => runtime).overrides),
      );
      await pumpFrames(tester);
      expect(runtime.starts, 1);
      runtime.report(
        const RuntimeStatus(phase: RuntimePhase.running, baseUrl: 'http://127.0.0.1:3080', token: 'fixture'),
      );
      await pumpFrames(tester);
      expect(find.byType(WebViewPage), findsOneWidget);
      expect(find.byKey(const ValueKey('local-web-waiting')), findsNothing);
      expect(find.byKey(const ValueKey('web-controls-bottom')), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('missing runtime retains installation recovery without auto start', (tester) async {
      final runtime = _LoadingRuntime(const RuntimeStatus(phase: RuntimePhase.notInstalled, bundledVersion: 'fixture'));
      await tester.pumpWidget(
        testApp(const LocalWebScreen(), overrides: ShellHarness(runtime: () => runtime).overrides),
      );
      await pumpFrames(tester);
      expect(runtime.starts, 0);
      expect(find.byKey(const ValueKey('local-web-install')), findsOneWidget);
      expect(find.byIcon(AppIcons.engine), findsNothing);
      await tester.tap(find.byKey(const ValueKey('local-web-install')));
      await pumpFrames(tester);
      expect(find.byType(LocalInstallPage), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    for (final adapt in [true, false]) {
      testWidgets('webHome: the webpage owns its header; no native controls, full viewport, adapt=$adapt', (
        tester,
      ) async {
        _window(tester, const Size(363, 716));
        final platform = FakeWebViewPlatform();
        WebViewPlatform.instance = platform;
        await tester.pumpWidget(
          testApp(
            WebViewPage(
              url: Uri.parse('http://127.0.0.1:3080/?token=fixture'),
              title: '网页版',
              dshWeb: true,
              phoneLayout: adapt,
              root: true,
            ),
            overrides: ShellHarness(runtime: _RunningRuntime.new).overrides,
          ),
        );
        for (var i = 0; i < 30 && (platform.controllers.isEmpty || platform.controller.loads.isEmpty); i++) {
          await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
          await tester.pump();
        }
        final page = platform.controller;
        page.finish();
        await pumpFrames(tester);
        expect(page.calls, containsAllInOrder(['enableZoom(false)', 'loadRequest']));
        expect(page.channels, contains('DshAppSidebar'));
        expect(page.channels, isNot(contains('DshAppModal')));
        expect(page.channels, isNot(contains('DshAppLogin')));
        expect(find.byKey(const ValueKey('web-controls-bottom')), findsNothing);
        for (final chrome in ['inline', 'seat', 'side', 'bar']) {
          expect(find.byKey(ValueKey('web-controls-$chrome')), findsNothing);
        }
        expect(find.byIcon(AppIcons.menu), findsNothing);
        expect(find.byTooltip(appL10n.webChatsWorkspaces), findsNothing);
        expect(tester.getSize(find.byKey(fakeWebViewKey)), const Size(363, 716));
        expect(tester.takeException(), isNull);
      });
    }

    for (final size in [const Size(320, 760), const Size(390, 844), const Size(844, 390), const Size(1100, 800)]) {
      testWidgets('webHome reserves only the system safe area at $size', (tester) async {
        final page = await _liveHome(tester, size);
        final insets = WebPageInsets.resolve(
          size: size,
          padding: const EdgeInsets.only(top: 24, bottom: 24),
          keyboard: 0,
          dshWeb: true,
          adapt: true,
          webHome: true,
        );
        // No native control row: the root sits at the system bars, and the
        // bottom inset adds no extra height beyond the system gesture area.
        expect(insets.bottom, 24);
        expect(insets.rootTop, 24);
        expect(insets.rootBottom, 24);
        expect(insets.lead, 0);
        expect(insets.leadHeight, 0);
        expect(insets.layerTop, 24);
        expect(insets.webHome, isTrue);
        expect(page.insetsScript, contains('--dsh-app-inset-bottom:24.0px'));
        expect(page.insetsScript, contains('--dsh-app-safe-bottom:24.0px'));
        expect(page.insetsScript, contains('--dsh-app-safe-top:24.0px'));
        expect(page.insetsScript, contains('--dsh-app-control-height:0px'));
        expect(page.insetsScript, contains('--dsh-app-inset-top:24.0px'));
        expect(page.insetsScript, isNot(contains('--dsh-app-inset-bottom:60.0px')));
        expect(page.insetsScript, contains('--dsh-app-lead:0.0px'));
        expect(find.byKey(const ValueKey('web-controls-bottom')), findsNothing);
        expect(tester.getSize(find.byKey(fakeWebViewKey)), size);
        expect(tester.takeException(), isNull);
      });
    }

    testWidgets('webHome drops the old gesture floor in portrait but keeps it in landscape', (tester) async {
      final portrait = WebPageInsets.resolve(
        size: const Size(390, 844),
        padding: const EdgeInsets.only(top: 24),
        keyboard: 0,
        dshWeb: true,
        adapt: true,
        webHome: true,
      );
      expect((portrait.rootBottom, portrait.bottom), (0, 0));
      expect(portrait.script, contains('--dsh-app-safe-bottom:0.0px'));
      final landscape = WebPageInsets.resolve(
        size: const Size(844, 390),
        padding: const EdgeInsets.only(top: 24),
        keyboard: 0,
        dshWeb: true,
        adapt: true,
        webHome: true,
      );
      expect((landscape.rootBottom, landscape.bottom), (12, 12));
      expect(landscape.script, contains('--dsh-app-safe-bottom:12.0px'));
    });

    testWidgets('webHome keeps the full viewport through sidebar, rotation, keyboard and Back', (tester) async {
      final page = await _liveHome(tester, const Size(390, 844));
      final platform = WebViewPlatform.instance as FakeWebViewPlatform;
      final viewport = tester.getRect(find.byKey(fakeWebViewKey));
      page.post('DshAppSidebar', 'open');
      await pumpFrames(tester, 2);
      expect(find.byKey(const ValueKey('web-controls-bottom')), findsNothing);
      tester.view.physicalSize = const Size(844, 390);
      await pumpFrames(tester);
      expect(tester.getSize(find.byKey(fakeWebViewKey)), const Size(844, 390));
      tester.view.viewInsets = const FakeViewPadding(bottom: 160);
      await pumpFrames(tester, 5);
      expect(find.byKey(const ValueKey('web-controls-bottom')), findsNothing);
      tester.view.viewInsets = const FakeViewPadding();
      tester.view.physicalSize = const Size(390, 844);
      await pumpFrames(tester);
      expect(platform.controllers, hasLength(1));
      expect(platform.controller, same(page));
      expect(page.loads, hasLength(1));
      expect(tester.getRect(find.byKey(fakeWebViewKey)), viewport);
      page.history = 1;
      await tester.binding.handlePopRoute();
      await pumpFrames(tester);
      expect(page.goBacks, 1);
      expect(tester.takeException(), isNull);
    });

    testWidgets('keyboard lifts the page root to the keyboard, keeps controller, viewport and Back', (tester) async {
      final page = await _liveHome(tester, const Size(390, 844));
      final platform = WebViewPlatform.instance as FakeWebViewPlatform;
      final viewport = tester.getRect(find.byKey(fakeWebViewKey));
      tester.view.viewInsets = const FakeViewPadding(bottom: 300);
      tester.view.padding = const FakeViewPadding(top: 24);
      await pumpFrames(tester, 5);
      expect(find.byKey(const ValueKey('web-controls-bottom')), findsNothing);
      expect(tester.getRect(find.byKey(fakeWebViewKey)), viewport);
      expect(page.insetsScript, contains('#root{bottom:300.0px!important}'));
      expect(page.insetsScript, contains('window.__dshAppKeyboard = 300.0;'));
      expect(page.insetsScript, contains('--dsh-app-safe-bottom:300.0px'));
      tester.view.viewInsets = const FakeViewPadding();
      tester.view.padding = const FakeViewPadding(top: 24, bottom: 24);
      await pumpFrames(tester);
      expect(platform.controllers, hasLength(1));
      expect(platform.controller, same(page));
      expect(page.loads, hasLength(1));
      expect(tester.getRect(find.byKey(fakeWebViewKey)), viewport);
      expect(page.insetsScript, contains('--dsh-app-safe-bottom:24.0px'));
      expect(tester.takeException(), isNull);
    });

    for (final size in [const Size(390, 844), const Size(320, 568), const Size(844, 390)]) {
      testWidgets('loading bar does not move when waiting hands off to WebView at $size', (tester) async {
        _window(tester, size);
        final platform = FakeWebViewPlatform();
        WebViewPlatform.instance = platform;
        final runtime = _LoadingRuntime(const RuntimeStatus(phase: RuntimePhase.starting));
        await tester.pumpWidget(
          testApp(const LocalWebScreen(), overrides: ShellHarness(runtime: () => runtime).overrides),
        );
        await pumpFrames(tester);
        final bar = find.byKey(const ValueKey('local-web-startup-cover'));
        final slogan = find.byKey(const ValueKey('local-web-startup-tagline'));
        final waitingBar = tester.getRect(bar);
        final waitingSlogan = tester.getRect(slogan);
        expect(tester.getRect(find.byType(StartupStage)).size, size);
        runtime.report(
          const RuntimeStatus(phase: RuntimePhase.running, baseUrl: 'http://127.0.0.1:3080', token: 'fixture'),
        );
        await pumpFrames(tester);
        expect(find.byType(WebViewPage), findsOneWidget);
        expect(find.byKey(const ValueKey('lite-web-loading-stage')), findsOneWidget);
        expect(tester.getRect(bar), waitingBar);
        expect(tester.getRect(slogan), waitingSlogan);
        expect(tester.takeException(), isNull);
      });
    }

    testWidgets('stopped engine keeps only the full-height cover, no native controls', (tester) async {
      _window(tester, const Size(390, 844));
      final platform = FakeWebViewPlatform();
      WebViewPlatform.instance = platform;
      await tester.pumpWidget(
        testApp(const WebHome(), overrides: [...ShellHarness(runtime: _StoppedRuntime.new).overrides]),
      );
      await pumpFrames(tester);
      expect(find.byType(LocalWebScreen), findsOneWidget);
      expect(find.byType(ChatAlertHost), findsOneWidget);
      expect(find.byType(WebEntryHost), findsOneWidget);
      expect(find.byKey(const ValueKey('web-controls-bottom')), findsNothing);
      final backdrop = tester.widget<ColoredBox>(
        find.descendant(of: find.byType(StartupStage), matching: find.byType(ColoredBox)).first,
      );
      expect(backdrop.color, const Color(0xFFF7F8FA));
      expect(tester.getRect(find.byType(StartupStage)).bottom, 844);
      expect(find.byType(LinearProgressIndicator), findsOneWidget);
      final bar = tester.widget<LinearProgressIndicator>(find.byKey(const ValueKey('local-web-startup-cover')));
      expect(bar.value, isNull);
      expect(find.byType(Image), findsNothing);
      expect(find.text(appL10n.localWebExploreBeyond), findsOneWidget);
      expect(find.byIcon(AppIcons.menu), findsNothing);
      expect(find.byType(WebViewPage), findsNothing);
      expect(tester.allWidgets.where((w) => w.runtimeType.toString() == '_PetHost'), isEmpty);
      expect(tester.takeException(), isNull);
    });

    testWidgets('no native settings route opens from the webpage; permission stays in-page', (tester) async {
      final page = await _liveHome(tester, const Size(420, 1100));
      expect(page.channels, contains('DshAppSidebar'));
      expect(page.channels, isNot(contains('DshAppModal')));
      expect(page.channels, isNot(contains('DshAppLogin')));
      expect(page.channels, contains('DshAppSettingsDocument'));
      expect(find.byKey(const ValueKey('local-web-permissions')), findsNothing);
      expect(find.byKey(const ValueKey('web-connection-switch')), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('shares remain drafts; remote shortcuts never retarget local chat', (tester) async {
      await tester.pumpWidget(testApp(const Scaffold(body: WebEntryHost()), overrides: ShellHarness().overrides));
      final container = ProviderScope.containerOf(tester.element(find.byType(WebEntryHost)));
      container.read(shareIntakeProvider).add(const IncomingShare(text: 'https://go.dshtui.com/c/shared'));
      await pumpFrames(tester);
      final request = container.read(webOpenProvider);
      expect(request?.target.newSession, isTrue);
      expect(request?.compose?.text, 'https://go.dshtui.com/c/shared');
      container.read(webOpenProvider.notifier).taken(request!);
      expect(
        LauncherEntry.parse({
          'kind': 'chat',
          'sessionId': 'foreign-session',
          'host': jsonEncode({'kind': 'ssh', 'id': 'old-host'}),
        }),
        isNull,
      );
      await pumpFrames(tester);
      expect(container.read(currentSessionProvider), isNull);
      expect(container.read(webOpenProvider), isNull);
      container.read(launcherBridgeProvider).add(const OpenChatEntry(HostRef.local, 'local-session'));
      await pumpFrames(tester);
      expect(container.read(currentSessionProvider), 'local-session');
      expect(tester.takeException(), isNull);
    });
  });
}
