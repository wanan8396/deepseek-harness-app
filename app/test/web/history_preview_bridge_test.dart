// Functional bridge isolation, not a browser rendering or timing test.
// ignore_for_file: depend_on_referenced_packages
import 'package:dsh_app/runtime/runtime_bridge.dart';
import 'package:dsh_app/ui/web/local_history_preview.dart';
import 'package:dsh_app/ui/web/web_view_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:webview_flutter_platform_interface/webview_flutter_platform_interface.dart';

import '../support/lite_harness.dart';
import 'support/fake_webview.dart';

const _owner = RuntimeStatus(
  phase: RuntimePhase.running,
  baseUrl: 'http://127.0.0.1:3080/',
  token: 'fixture-owner-token',
  generation: 7,
);
final _launch = Uri.parse('http://127.0.0.1:3080/?token=fixture-owner-token');

String? _scope({
  RuntimeStatus runtime = _owner,
  Uri? documentUrl,
  Uri? launchUrl,
  bool dshWeb = true,
  bool computerWeb = false,
}) => localHistoryPreviewScope(
  runtime: runtime,
  launchUrl: launchUrl ?? _launch,
  documentUrl: documentUrl ?? _launch,
  dshWeb: dshWeb,
  computerWeb: computerWeb,
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('only the local owner profile can obtain a preview scope', () {
    expect(_scope(), 'normal:web');
    expect(_scope(dshWeb: false), isNull);
    expect(_scope(computerWeb: true), isNull);
    expect(_scope(dshWeb: false, computerWeb: true), isNull);
  });

  test('scope survives credential rotation but never contains the credential', () {
    const next = RuntimeStatus(
      phase: RuntimePhase.running,
      baseUrl: 'http://127.0.0.1:3080/',
      token: 'another-fixture-token',
      generation: 8,
    );
    expect(_scope(runtime: next), isNull, reason: 'an old document cannot acquire a new run');
    final nextLaunch = _launch.replace(queryParameters: {'token': next.token!});
    expect(_scope(runtime: next, launchUrl: nextLaunch), _scope());
    expect(_scope(runtime: next, launchUrl: nextLaunch), isNot(contains('fixture')));
  });

  test('normal and rescue profiles do not share previews', () {
    const safe = RuntimeStatus(
      phase: RuntimePhase.running,
      baseUrl: 'http://127.0.0.1:3080/',
      token: 'fixture-safe-token',
      generation: 9,
      mode: EngineMode.safe,
    );
    final safeLaunch = _launch.replace(queryParameters: {'token': safe.token!});
    expect(_scope(runtime: safe, launchUrl: safeLaunch), 'safe:dsh-app-safe');
    expect(_scope(runtime: safe, launchUrl: safeLaunch), isNot(_scope()));
  });

  test('unknown or stopped runtimes and legacy missing generations fail closed', () {
    for (final runtime in [
      const RuntimeStatus.unknown(),
      const RuntimeStatus(phase: RuntimePhase.installed),
      const RuntimeStatus(
        phase: RuntimePhase.stopping,
        baseUrl: 'http://127.0.0.1:3080/',
        token: 'fixture',
        generation: 7,
      ),
      const RuntimeStatus(phase: RuntimePhase.running, baseUrl: 'http://127.0.0.1:3080/', token: 'fixture'),
      const RuntimeStatus(phase: RuntimePhase.running, baseUrl: 'http://127.0.0.1:3080/', generation: 7),
      const RuntimeStatus(phase: RuntimePhase.running, baseUrl: 'http://127.0.0.1:3080/', token: '', generation: 7),
    ]) {
      expect(_scope(runtime: runtime), isNull);
    }
  });

  test('remote, changed, credentialed and non-loopback origins fail closed', () {
    for (final value in [
      'https://127.0.0.1:3080/',
      'http://127.0.0.1:3081/',
      'http://localhost:3080/',
      'http://other.test:3080/',
      'http://user@127.0.0.1:3080/',
    ]) {
      expect(_scope(documentUrl: Uri.parse(value)), isNull, reason: value);
      expect(_scope(launchUrl: Uri.parse(value)), isNull, reason: value);
    }
    expect(
      localHistoryPreviewScope(
        runtime: _owner,
        launchUrl: _launch,
        documentUrl: null,
        dshWeb: true,
        computerWeb: false,
      ),
      isNull,
    );
  });

  const channel = MethodChannel('dsh/runtime');
  late FakeWebViewPlatform platform;
  late Map<String, Object?> nativeStatus;
  setUp(() {
    WebViewPlatform.instance = platform = FakeWebViewPlatform();
    nativeStatus = {
      'phase': 'running',
      'baseUrl': _owner.baseUrl,
      'token': _owner.token,
      'generation': _owner.generation,
      'mode': 'normal',
    };
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'getStatus') return nativeStatus;
      return null;
    });
  });
  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, null);
  });

  Future<void> pumpPage(WidgetTester tester, {bool computerWeb = false, bool dshWeb = true}) async {
    await tester.pumpWidget(testApp(WebViewPage(
      url: _launch,
      title: 'Fixture',
      dshWeb: dshWeb,
      computerWeb: computerWeb,
      phoneLayout: false,
    )));
    for (var i = 0; i < 30 && platform.controller.loads.isEmpty; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      await tester.pump();
    }
    platform.controller.finish();
    // Asset loading is genuine Flutter test asset IO, not a mock script body.
    for (var i = 0; i < 20; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      await tester.pump();
    }
  }

  testWidgets('local page gets an idempotent script with a credential-free scope', (tester) async {
    await pumpPage(tester);
    final scripts = platform.controller.scripts.where((script) => script.contains('var scope = "normal:web"'));
    expect(scripts, hasLength(1));
    expect(scripts.single, isNot(contains('__DSH_HISTORY_PREVIEW_SCOPE__')));
    expect(scripts.single, isNot(contains(_owner.token!)));
    expect(platform.controller.channels.keys, isNot(contains('DshAppHistoryPreview')));
    expect(platform.controller.loads, hasLength(1));
    expect(platform.controller.reloads, 0);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('computer pages never receive the local preview script', (tester) async {
    await pumpPage(tester, computerWeb: true);
    expect(platform.controller.scripts.where((script) => script.contains('__dshAppHistoryPreview')), isEmpty);
    expect(platform.controller.loads, hasLength(1));
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('ordinary web pages never receive the preview script', (tester) async {
    await pumpPage(tester, dshWeb: false);
    expect(platform.controller.scripts.where((script) => script.contains('__dshAppHistoryPreview')), isEmpty);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('an unavailable local runtime leaves the official webpage alone', (tester) async {
    nativeStatus = {'phase': 'installed'};
    await pumpPage(tester);
    expect(platform.controller.scripts.where((script) => script.contains('__dshAppHistoryPreview')), isEmpty);
    expect(platform.controller.loads, hasLength(1));
    expect(platform.controller.reloads, 0);
    await tester.pumpWidget(const SizedBox());
  });
}
