// ignore_for_file: depend_on_referenced_packages

import 'dart:async';

import 'package:dsh_app/l10n/l10n.dart';
import 'package:dsh_app/runtime/runtime_bridge.dart';
import 'package:dsh_app/runtime/runtime_state.dart';
import 'package:dsh_app/state/local_connection_state.dart';
import 'package:dsh_app/ui/web/web_back.dart';
import 'package:dsh_app/ui/web/web_view_page.dart';
import 'package:dsh_app/ui/web/web_home.dart';
import 'package:dsh_app/ui/web/web_navigation.dart';
import 'package:dsh_app/ui/web/web_view_platform.dart' as native;
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:webview_flutter_platform_interface/webview_flutter_platform_interface.dart';

import '../support/lite_harness.dart';
import '../web/support/fake_webview.dart';

final _local = Uri.parse('http://127.0.0.1:3080/?token=fixture');

class _Runtime extends LocalRuntimeController {
  @override
  LocalRuntimeState build() => const LocalRuntimeState(
    loaded: true,
    status: RuntimeStatus(phase: RuntimePhase.running, baseUrl: 'http://127.0.0.1:3080', token: 'fixture'),
  );
}

class _NavigationDelegate extends FakeNavigationDelegate {
  _NavigationDelegate(super.params);
  NavigationRequestCallback? request;

  @override
  Future<void> setOnNavigationRequest(NavigationRequestCallback onNavigationRequest) async =>
      request = onNavigationRequest;
}

class _NavigationPlatform extends FakeWebViewPlatform {
  late _NavigationDelegate navigation;

  @override
  PlatformNavigationDelegate createPlatformNavigationDelegate(PlatformNavigationDelegateCreationParams params) =>
      navigation = _NavigationDelegate(params);
}

Future<_NavigationPlatform> _localHome(WidgetTester tester) async {
  usePhoneView(tester);
  final platform = _NavigationPlatform();
  WebViewPlatform.instance = platform;
  await tester.pumpWidget(
    testApp(
      const WebHome(),
      overrides: [
        ...ShellHarness(runtime: _Runtime.new).overrides,
        // The official connection and connectivity plugins are native services;
        // the fixture stubs the network stream so WebHome's notification
        // owner never reaches the platform channel.
        networkKicksProvider.overrideWithValue(const Stream.empty()),
      ],
    ),
  );
  for (var i = 0; i < 30 && (platform.controllers.isEmpty || platform.controller.loads.isEmpty); i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    await tester.pump();
  }
  expect(platform.controller.loads, hasLength(1));
  expect(platform.navigation.request, isNotNull);
  return platform;
}

Future<void> _finish(WidgetTester tester, FakeWebViewController page) async {
  page.delegate!.onPageFinished!(page.loads.last.toString());
  for (var i = 0; i < 40 && !page.scripts.any((s) => s.contains('window.__dshAppBack = function')); i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    await tester.pump();
  }
  await pumpFrames(tester, 4);
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    WebKeyboard.forgetHeights();
    final before = native.WebViewPlatform.instance;
    native.WebViewPlatform.instance = FakeNativeWebViewPlatform();
    addTearDown(() => native.WebViewPlatform.instance = before);
    final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    for (final name in [
      'dev.fluttercommunity.plus/connectivity',
      'dev.fluttercommunity.plus/connectivity_status',
    ]) {
      messenger.setMockMethodCallHandler(MethodChannel(name), (call) async => null);
      addTearDown(() => messenger.setMockMethodCallHandler(MethodChannel(name), null));
    }
  });

  group('local DSH Web navigation', () {
    test('the local origin stays; other origins are external', () {
      expect(dshWebNavigation(_local, 'http://127.0.0.1:3080/chat/1?token=fixture', true), DshWebNavigation.stay);
      for (final target in [
        'http://127.0.0.1:3081/',
        'https://127.0.0.1:3080/',
        'http://192.0.2.10:3090/',
        'https://example.com/',
      ]) {
        expect(dshWebNavigation(_local, target, true), DshWebNavigation.external, reason: target);
      }
    });

    testWidgets('root Back closes page state, then history, then exits instead of popping the home', (tester) async {
      final platformCalls = <String>[];
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
        platformCalls.add(call.method);
        return null;
      });
      addTearDown(() => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null));
      final platform = await _localHome(tester);
      final page = platform.controller;
      await _finish(tester, page);
      final answers = ['"layer"', '"none"', '"none"'];
      page.results = (script) => script == WebBack.script ? answers.removeAt(0) : false;
      page.history = 1;
      await tester.binding.handlePopRoute();
      await pumpFrames(tester, 2);
      expect(page.goBacks, 0);
      expect(platformCalls.where((s) => s == 'SystemNavigator.pop'), isEmpty);
      await tester.binding.handlePopRoute();
      await pumpFrames(tester, 2);
      expect(page.goBacks, 1);
      expect(platformCalls.where((s) => s == 'SystemNavigator.pop'), isEmpty);
      await tester.binding.handlePopRoute();
      await pumpFrames(tester, 2);
      expect(platformCalls.where((s) => s == 'SystemNavigator.pop'), hasLength(1));
      expect(find.byType(WebHome), findsOneWidget);
      expect(find.text(appL10n.localWebExploreBeyond), findsNothing);
      expect(tester.takeException(), isNull);
    });

    for (final failed in [false, true]) {
      testWidgets('root Back exits even before the page load completes, failure=$failed', (tester) async {
        var exits = 0;
        tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
          if (call.method == 'SystemNavigator.pop') exits++;
          return null;
        });
        addTearDown(
          () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null),
        );
        final platform = await _localHome(tester);
        if (failed) platform.controller.fail();
        platform.controller.results = (_) => throw StateError('loading_or_error_page_asked_for_back');
        await tester.binding.handlePopRoute();
        await pumpFrames(tester, 2);
        expect(exits, 1);
        expect(tester.takeException(), isNull);
      });
    }
  });
}
