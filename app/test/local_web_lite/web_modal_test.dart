// The root DSH Web page (webHome) owns its own header and modal state in the
// webpage's JS: the app no longer registers DshAppModal or a login channel and
// never draws native controls over it. What remains native is the WebView
// surface, the local settings document and the appearance bridge.
// ignore_for_file: depend_on_referenced_packages

import 'package:dsh_app/ui/web/web_view_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:webview_flutter_platform_interface/webview_flutter_platform_interface.dart';

import '../support/lite_harness.dart';
import '../web/support/fake_webview.dart';

Future<FakeWebViewController> _page(WidgetTester tester, {bool root = true, bool adapt = true}) async {
  usePhoneView(tester);
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = const Size(390, 844);
  tester.view.padding = const FakeViewPadding(top: 24, bottom: 16);
  tester.view.viewPadding = const FakeViewPadding(top: 24, bottom: 16);
  final platform = FakeWebViewPlatform();
  WebViewPlatform.instance = platform;
  await tester.pumpWidget(
    testApp(
      WebViewPage(
        url: Uri.parse('http://127.0.0.1:3080/?token=fixture'),
        title: '网页版',
        dshWeb: true,
        root: root,
        phoneLayout: adapt,
      ),
      overrides: ShellHarness().overrides,
    ),
  );
  for (var i = 0; i < 30 && (platform.controllers.isEmpty || platform.controller.loads.isEmpty); i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    await tester.pump();
  }
  final page = platform.controller;
  expect(page.loads, hasLength(1));
  page.finish();
  for (var i = 0; i < 40 && !page.scripts.any((s) => s.contains('window.__dshAppBack = function')); i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    await tester.pump();
  }
  await pumpFrames(tester, 2);
  return page;
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  group('webHome owns its header; no native controls or modal/login channels', () {
    for (final adapt in [true, false]) {
      testWidgets('root page registers neither DshAppModal nor DshAppLogin, adapt=$adapt', (tester) async {
        final page = await _page(tester, adapt: adapt);
        expect(page.channels, isNot(contains('DshAppModal')));
        expect(page.channels, isNot(contains('DshAppLogin')));
        expect(page.scripts.where((s) => s.contains('window.__dshAppModal')), isEmpty);
        expect(page.scripts.where((s) => s.contains('__dshAppLoginFit')), isEmpty);
        expect(find.byKey(const ValueKey('web-controls-bottom')), findsNothing);
        expect(find.byKey(const ValueKey('web-login-back')), findsNothing);
        for (final chrome in ['inline', 'seat', 'side', 'bar']) {
          expect(find.byKey(ValueKey('web-controls-$chrome')), findsNothing);
        }
        expect(tester.getSize(find.byKey(fakeWebViewKey)), const Size(390, 844));
        expect(tester.takeException(), isNull);
      });
    }

    testWidgets('webHome keeps the full viewport through sidebar, rotation and keyboard', (tester) async {
      final page = await _page(tester);
      final platform = WebViewPlatform.instance as FakeWebViewPlatform;
      final viewport = tester.getRect(find.byKey(fakeWebViewKey));
      page.post('DshAppSidebar', 'open');
      await pumpFrames(tester, 2);
      expect(find.byKey(const ValueKey('web-controls-bottom')), findsNothing);
      expect(find.byKey(const ValueKey('web-connection-switch')), findsNothing);
      tester.view.physicalSize = const Size(844, 390);
      await pumpFrames(tester);
      expect(tester.getSize(find.byKey(fakeWebViewKey)), const Size(844, 390));
      tester.view.viewInsets = const FakeViewPadding(bottom: 160);
      await pumpFrames(tester, 5);
      expect(find.byKey(const ValueKey('web-controls-bottom')), findsNothing);
      expect(find.byKey(const ValueKey('web-controls-inline')), findsNothing);
      expect(find.byKey(const ValueKey('web-controls-seat')), findsNothing);
      tester.view.viewInsets = const FakeViewPadding();
      tester.view.physicalSize = const Size(390, 844);
      await pumpFrames(tester);
      expect(platform.controllers, hasLength(1));
      expect(platform.controller, same(page));
      expect(page.loads, hasLength(1));
      expect(tester.getRect(find.byKey(fakeWebViewKey)), viewport);
      expect(tester.takeException(), isNull);
    });

    testWidgets('keyboard lifts the page root to the keyboard and leaves no native row', (tester) async {
      final page = await _page(tester);
      final platform = WebViewPlatform.instance as FakeWebViewPlatform;
      final viewport = tester.getRect(find.byKey(fakeWebViewKey));
      tester.view.viewInsets = const FakeViewPadding(bottom: 300);
      await pumpFrames(tester, 5);
      expect(find.byKey(const ValueKey('web-controls-bottom')), findsNothing);
      expect(find.byKey(const ValueKey('web-connection-switch')), findsNothing);
      expect(page.insetsScript, contains('#root{bottom:300.0px!important}'));
      expect(page.insetsScript, contains('window.__dshAppKeyboard = 300.0;'));
      tester.view.viewInsets = const FakeViewPadding();
      await pumpFrames(tester);
      expect(platform.controllers, hasLength(1));
      expect(platform.controller, same(page));
      expect(page.loads, hasLength(1));
      expect(tester.getRect(find.byKey(fakeWebViewKey)), viewport);
      expect(tester.takeException(), isNull);
    });

    testWidgets('navigation does not inject a modal observer on the next page', (tester) async {
      final page = await _page(tester);
      page.start();
      await pumpFrames(tester, 2);
      page.finish();
      await pumpFrames(tester, 4);
      expect(page.scripts.where((s) => s.contains('window.__dshAppModal')), isEmpty);
      expect(page.channels, isNot(contains('DshAppModal')));
      expect(page.loads, hasLength(1));
      expect(tester.takeException(), isNull);
    });
  });

  testWidgets('non-root DSH page keeps its native back control without a modal channel', (tester) async {
    final page = await _page(tester, root: false);
    expect(page.channels, isNot(contains('DshAppModal')));
    expect(page.scripts.where((s) => s.contains('window.__dshAppModal')), isEmpty);
    expect(find.byTooltip('返回'), findsOneWidget);
    expect(page.insetsScript, isNot(contains('--dsh-app-control-height:0px')));
    expect(tester.takeException(), isNull);
  });
}
