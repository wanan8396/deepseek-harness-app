// ignore_for_file: depend_on_referenced_packages
import 'package:dsh_app/runtime/runtime_bridge.dart';
import 'package:dsh_app/runtime/runtime_state.dart';
import 'package:dsh_app/ui/web/local_web_screen.dart';
import 'package:dsh_app/ui/web/web_target.dart';
import 'package:dsh_app/ui/web/web_view_page.dart';
import 'package:dsh_app/ui/web/web_view_platform.dart' as native;
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:webview_flutter_platform_interface/webview_flutter_platform_interface.dart';

import '../support/lite_harness.dart';
import '../web/support/fake_webview.dart';

class _Runtime extends LocalRuntimeController {
  @override
  LocalRuntimeState build() => const LocalRuntimeState(
    loaded: true,
    status: RuntimeStatus(phase: RuntimePhase.running, baseUrl: 'http://127.0.0.1:3080', token: 'first'),
  );

  void restart() => state = const LocalRuntimeState(
    loaded: true,
    status: RuntimeStatus(phase: RuntimePhase.running, baseUrl: 'http://127.0.0.1:3080', token: 'second'),
  );
}

Future<void> _loaded(WidgetTester tester, FakeWebViewController page) async {
  for (var i = 0; i < 60 && page.loads.isEmpty; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    await tester.pump();
  }
  expect(page.loads, isNotEmpty);
  page.finish();
  for (var i = 0; i < 30; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 5)));
    await tester.pump(const Duration(milliseconds: 20));
  }
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('fresh local page and engine restart both open new chat, with policy before load', (tester) async {
    usePhoneView(tester);
    final platform = FakeWebViewPlatform();
    final bridge = FakeNativeWebViewPlatform();
    final original = native.WebViewPlatform.instance;
    native.WebViewPlatform.instance = bridge;
    addTearDown(() => native.WebViewPlatform.instance = original);
    WebViewPlatform.instance = platform;
    final runtime = _Runtime();
    await tester.pumpWidget(testApp(const LocalWebScreen(), overrides: ShellHarness(runtime: () => runtime).overrides));
    await _loaded(tester, platform.controllers.single);
    const newChat = 'window.__dshAppOpen && window.__dshAppOpen({"newSession":true});';
    expect(platform.controllers.single.scripts.where((s) => s == newChat), hasLength(1));
    expect(bridge.sessionPolicies.single.origin, 'http://127.0.0.1:3080');
    expect(bridge.sessionPolicies.single.script, contains("var KEY = 'dsh.sessions.current'"));
    runtime.restart();
    await tester.pump();
    expect(platform.controllers, hasLength(2));
    await _loaded(tester, platform.controllers.last);
    expect(platform.controllers.last.scripts.where((s) => s == newChat), hasLength(1));
    expect(bridge.sessionPolicies, hasLength(2));
    // A load completion/rebuild does not start another blank conversation.
    platform.controllers.last.finish();
    await pumpFrames(tester);
    expect(platform.controllers.last.scripts.where((s) => s == newChat), hasLength(1));
  });

  testWidgets('queued explicit navigation beats default blank page', (tester) async {
    usePhoneView(tester);
    final platform = FakeWebViewPlatform();
    WebViewPlatform.instance = platform;
    final link = DshWebLink();
    await link.open(const DshWebTarget(sessionId: 'notification-target'));
    await tester.pumpWidget(testApp(LocalWebScreen(link: link), overrides: ShellHarness(runtime: _Runtime.new).overrides));
    await _loaded(tester, platform.controllers.single);
    final opens = platform.controllers.single.scripts.where((s) => s.startsWith('window.__dshAppOpen &&'));
    expect(opens, hasLength(1));
    expect(opens.single, contains('notification-target'));
    expect(opens.single, isNot(contains('newSession')));
  });

  testWidgets('explicit initial target is retained', (tester) async {
    usePhoneView(tester);
    final platform = FakeWebViewPlatform();
    WebViewPlatform.instance = platform;
    await tester.pumpWidget(testApp(
      const LocalWebScreen(target: DshWebTarget(sessionId: 'chosen-history')),
      overrides: ShellHarness(runtime: _Runtime.new).overrides,
    ));
    await _loaded(tester, platform.controllers.single);
    final opens = platform.controllers.single.scripts.where((s) => s.startsWith('window.__dshAppOpen &&'));
    expect(opens, hasLength(1));
    expect(opens.single, contains('chosen-history'));
  });

  testWidgets('computer page retains its own startup and storage policy', (tester) async {
    usePhoneView(tester);
    final platform = FakeWebViewPlatform();
    final bridge = FakeNativeWebViewPlatform();
    final original = native.WebViewPlatform.instance;
    native.WebViewPlatform.instance = bridge;
    addTearDown(() => native.WebViewPlatform.instance = original);
    WebViewPlatform.instance = platform;
    await tester.pumpWidget(testApp(WebViewPage(
      url: Uri.parse('https://computer.example/'), title: 'Computer', dshWeb: true, computerWeb: true,
    )));
    await _loaded(tester, platform.controllers.single);
    expect(bridge.sessionPolicies, isEmpty);
    expect(platform.controllers.single.scripts.where((s) => s.startsWith('window.__dshAppOpen &&')), isEmpty);
  });
}
