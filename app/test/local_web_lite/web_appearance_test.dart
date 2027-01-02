import 'package:dsh_app/state/web_appearance_state.dart';
import 'package:dsh_app/ui/theme/theme.dart';
import 'package:dsh_app/ui/web/web_view_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
// ignore: depend_on_referenced_packages
import 'package:webview_flutter_platform_interface/webview_flutter_platform_interface.dart';

import '../support/lite_harness.dart';
import '../web/support/fake_webview.dart';

Future<FakeWebViewController> _mount(WidgetTester tester, {bool root = true}) async {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = const Size(390, 844);
  addTearDown(tester.view.reset);
  final platform = FakeWebViewPlatform();
  WebViewPlatform.instance = platform;
  await tester.pumpWidget(
    testApp(WebViewPage(url: Uri.parse('http://example.invalid/'), title: 'fixture', dshWeb: true, root: root)),
  );
  for (var i = 0; i < 30 && (platform.controllers.isEmpty || platform.controller.loads.isEmpty); i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    await tester.pump();
  }
  final page = platform.controller;
  page.finish();
  for (
    var i = 0;
    i < 30 &&
        root &&
        (!page.scripts.any((s) => s.contains('window.__dshAppAppearance')) ||
            !page.scripts.any((s) => s.contains('window.__dshAppHeaderMenus')));
    i++
  ) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    await tester.pump();
  }
  await pumpFrames(tester);
  return page;
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('appearance reports accept only light/dark without creating persisted settings', () {
    final container = ProviderContainer();
    addTearDown(container.dispose);
    final controller = container.read(webAppearanceProvider.notifier);
    expect(container.read(webAppearanceProvider), isNull);
    controller.report('invalid');
    expect(container.read(webAppearanceProvider), isNull);
    controller.report('dark');
    expect(container.read(webAppearanceProvider), Brightness.dark);
    controller.report('light');
    controller.report('{"dark":true}');
    expect(container.read(webAppearanceProvider), Brightness.light);
  });

  group('webHome appearance matches the webpage', () {
    for (final dark in [false, true]) {
      testWidgets('web ${dark ? 'dark' : 'light'} bridge is registered and reports through', (tester) async {
        final page = await _mount(tester);
        expect(page.channels, contains('DshAppAppearance'));
        expect(page.scripts.where((s) => s.contains('window.__dshAppAppearance')), hasLength(1));
        expect(page.scripts.where((s) => s.contains('window.__dshAppHeaderMenus')), hasLength(1));
        expect(page.channels, isNot(contains('DshAppModal')));
        expect(page.channels, isNot(contains('DshAppLogin')));
        page.post('DshAppAppearance', dark ? 'dark' : 'light');
        await pumpFrames(tester);
        final container = ProviderScope.containerOf(tester.element(find.byType(WebViewPage)));
        expect(container.read(webAppearanceProvider), dark ? Brightness.dark : Brightness.light);
        final theme = dark ? buildDarkTheme() : buildLightTheme();
        expect(theme.brightness, dark ? Brightness.dark : Brightness.light);
        expect(theme.colorScheme.surface, isNot(theme.colorScheme.onSurface));
        page.post('DshAppAppearance', dark ? 'light' : 'dark');
        await pumpFrames(tester);
        expect(container.read(webAppearanceProvider), dark ? Brightness.light : Brightness.dark);
        expect((WebViewPlatform.instance as FakeWebViewPlatform).controllers, hasLength(1));
        expect(page.loads, hasLength(1));
        expect(page.reloads, 0);
        expect(find.byKey(const ValueKey('web-controls-bottom')), findsNothing);
        for (final chrome in ['inline', 'seat', 'side', 'bar']) {
          expect(find.byKey(ValueKey('web-controls-$chrome')), findsNothing);
        }
        expect(tester.takeException(), isNull);
      });
    }

    testWidgets('non-root pages do not register a global appearance channel', (tester) async {
      final page = await _mount(tester, root: false);
      expect(page.channels, isNot(contains('DshAppAppearance')));
      expect(page.scripts.where((s) => s.contains('window.__dshAppAppearance')), isEmpty);
      expect(page.scripts.where((s) => s.contains('window.__dshAppHeaderMenus')), isEmpty);
    });
  });
}
