// ignore_for_file: depend_on_referenced_packages

import 'package:dsh_app/l10n/l10n.dart';
import 'package:dsh_app/launch/launch_state.dart';
import 'package:dsh_app/ui/launch/launch_overlay.dart';
import 'package:dsh_app/ui/web/startup_cover.dart';
import 'package:dsh_app/ui/web/web_view_platform.dart' as native;
import 'package:dsh_app/ui/web/web_view_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:webview_flutter_platform_interface/webview_flutter_platform_interface.dart';

import '../support/lite_harness.dart';
import '../web/support/fake_webview.dart';

const _progressKey = StartupCover.progressKey;
const _loadingKey = ValueKey('lite-web-loading');
final _url = Uri.parse('http://127.0.0.1:3080/?token=fixture');

LaunchController _coldController() =>
    LaunchController(snapshot: const LaunchSnapshot(systemSplash: false, dark: false, coldEngine: true));

Future<void> _pumpFor(WidgetTester tester, Duration duration) async {
  var remaining = duration;
  const frame = Duration(milliseconds: 10);
  while (remaining > Duration.zero) {
    final step = remaining < frame ? remaining : frame;
    await tester.pump(step);
    remaining -= step;
  }
}

/// Only the platform surface is faked; WebViewPage and its loading stage are untouched.
class _TouchPlatform extends FakeWebViewPlatform {
  int pageTaps = 0;

  @override
  PlatformWebViewWidget createPlatformWebViewWidget(PlatformWebViewWidgetCreationParams params) =>
      _TouchSurface(params, () => pageTaps++);
}

class _TouchSurface extends PlatformWebViewWidget {
  _TouchSurface(super.params, this.onTap) : super.implementation();
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => GestureDetector(
    key: fakeWebViewKey,
    behavior: HitTestBehavior.opaque,
    onTap: onTap,
    child: const SizedBox.expand(),
  );
}

Future<_TouchPlatform> _webPage(WidgetTester tester) async {
  usePhoneView(tester);
  final before = WebViewPlatform.instance;
  final platform = _TouchPlatform();
  WebViewPlatform.instance = platform;
  if (before != null) addTearDown(() => WebViewPlatform.instance = before);
  await tester.pumpWidget(testApp(WebViewPage(url: _url, title: '网页版', dshWeb: true, root: true)));
  for (var i = 0; i < 40 && (platform.controllers.isEmpty || platform.controller.loads.isEmpty); i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 5)));
    await tester.pump();
  }
  expect(platform.controllers, hasLength(1));
  expect(platform.controller.loads, [_url]);
  expect(platform.controller.delegate!.onPageFinished, isNotNull);
  return platform;
}

double _coverOpacity(WidgetTester tester) {
  final fade = find.descendant(of: find.byKey(_loadingKey), matching: find.byType(FadeTransition));
  expect(fade, findsOneWidget);
  return tester.widget<FadeTransition>(fade).opacity.value;
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    WebKeyboard.forgetHeights();
    final before = native.WebViewPlatform.instance;
    native.WebViewPlatform.instance = FakeNativeWebViewPlatform();
    addTearDown(() => native.WebViewPlatform.instance = before);
  });

  for (final ancestorReduced in [false, true]) {
    testWidgets('loading bar follows platform motion settings, not ancestor MediaQuery (ancestor=$ancestorReduced)', (
      tester,
    ) async {
      tester.binding.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures();
      addTearDown(tester.binding.platformDispatcher.clearAccessibilityFeaturesTestValue);
      await tester.pumpWidget(
        testApp(
          Scaffold(
            body: Builder(
              builder: (context) => MediaQuery(
                data: MediaQuery.of(context).copyWith(disableAnimations: ancestorReduced),
                child: const Center(child: StartupCover()),
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      expect(MediaQuery.disableAnimationsOf(tester.element(find.byType(StartupCover))), ancestorReduced);
      expect(MediaQuery.disableAnimationsOf(tester.element(find.byKey(_progressKey))), isFalse);
      expect(TickerMode.valuesOf(tester.element(find.byKey(_progressKey))).enabled, isTrue);
      final bar = tester.widget<LinearProgressIndicator>(find.byKey(_progressKey));
      expect(bar.value, isNull, reason: 'the waiting stage has no real percentage');
      expect(find.byType(Image), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('platform reduced motion freezes the loading bar without inventing a percentage', (tester) async {
    tester.binding.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures(
      disableAnimations: true,
    );
    addTearDown(tester.binding.platformDispatcher.clearAccessibilityFeaturesTestValue);
    await tester.pumpWidget(testApp(const Scaffold(body: Center(child: StartupCover()))));
    await tester.pump();
    expect(MediaQuery.disableAnimationsOf(tester.element(find.byKey(_progressKey))), isTrue);
    expect(TickerMode.valuesOf(tester.element(find.byKey(_progressKey))).enabled, isFalse);
    final bar = tester.widget<LinearProgressIndicator>(find.byKey(_progressKey));
    expect(bar.value, isNull);
    expect(find.byType(Image), findsNothing);
    await tester.pump(const Duration(milliseconds: 100));
    expect(tester.binding.hasScheduledFrame, isFalse, reason: 'the frozen loading bar must stop ticking');
    expect(tester.takeException(), isNull);
  });

  group('Lite loading motion regression', () {
    testWidgets('cold controller holds within the loading interval until motionDone', (tester) async {
      final controller = _coldController();
      addTearDown(controller.dispose);
      controller.firstFrame();
      controller.ready(waitsForEngine: true);
      await tester.pump(const Duration(milliseconds: 1000));
      expect(controller.reduced, isFalse);
      expect(controller.holds, isTrue);
      expect(controller.phase, LaunchPhase.playing);
      controller.motionDone();
      expect(controller.holds, isFalse);
      expect(controller.phase, LaunchPhase.leaving);
      controller.gone();
      await tester.pump();
    });

    testWidgets('launch overlay matches the full-viewport loading stage geometry', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(390, 844);
      tester.view.padding = const FakeViewPadding(top: 24, bottom: 24);
      tester.view.viewPadding = const FakeViewPadding(top: 24, bottom: 24);
      addTearDown(tester.view.reset);
      await tester.pumpWidget(testApp(const Scaffold(body: StartupStage())));
      await tester.pump();
      final barRect = tester.getRect(find.byKey(_progressKey));
      final sloganRect = tester.getRect(find.byKey(const ValueKey('local-web-startup-tagline')));
      final controller = _coldController();
      addTearDown(controller.dispose);
      await tester.pumpWidget(testApp(Scaffold(body: LaunchOverlay(controller: controller, reduceMotion: false))));
      await tester.pump();
      expect(tester.getRect(find.byKey(_progressKey)), barRect);
      expect(tester.getRect(find.byKey(const ValueKey('local-web-startup-tagline'))), sloganRect);
      expect(tester.getRect(find.byType(StartupStage)).size, const Size(390, 844));
      controller.gone();
      await tester.pumpWidget(const SizedBox.shrink());
      expect(tester.takeException(), isNull);
    });

    testWidgets('cold overlay is not forced reduced; default 1360ms motion still ends before the ready wait', (
      tester,
    ) async {
      final controller = _coldController();
      addTearDown(controller.dispose);
      await tester.pumpWidget(testApp(Scaffold(body: LaunchOverlay(controller: controller, reduceMotion: false))));
      await tester.pump();
      controller.ready(waitsForEngine: true);
      await _pumpFor(tester, const Duration(milliseconds: 1000));
      expect(controller.reduced, isFalse);
      expect(controller.holds, isTrue);
      expect(controller.phase, LaunchPhase.playing);
      expect(find.byKey(const ValueKey('lite-launch-stage')), findsOneWidget);
      expect(LaunchController.coverMotionDuration, const Duration(milliseconds: 1360));
      await _pumpFor(tester, const Duration(milliseconds: 1000));
      expect(controller.reduced, isFalse);
      expect(controller.phase, LaunchPhase.gone, reason: 'default motionDone + 300ms leave, not forced reduced');
      expect(find.byKey(const ValueKey('lite-launch-stage')), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('Lite overlay ignores ancestor performance reduction when system motion is enabled', (tester) async {
      tester.binding.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures();
      addTearDown(tester.binding.platformDispatcher.clearAccessibilityFeaturesTestValue);
      final controller = _coldController();
      addTearDown(controller.dispose);
      await tester.pumpWidget(
        testApp(
          Scaffold(
            body: Builder(
              builder: (context) => MediaQuery(
                data: MediaQuery.of(context).copyWith(disableAnimations: true),
                child: LaunchOverlay(controller: controller),
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      controller.ready(waitsForEngine: true);
      await _pumpFor(tester, const Duration(milliseconds: 1000));
      expect(controller.reduced, isFalse);
      expect(controller.holds, isTrue);
      expect(controller.phase, LaunchPhase.playing);
      controller.engineReady();
      await tester.pump();
      await _pumpFor(tester, const Duration(milliseconds: 310));
      expect(controller.phase, LaunchPhase.gone);
      expect(tester.takeException(), isNull);
    });

    testWidgets('explicit reduced motion hands off immediately without waiting for engine or the loading bar', (
      tester,
    ) async {
      final controller = _coldController();
      addTearDown(controller.dispose);
      await tester.pumpWidget(testApp(Scaffold(body: LaunchOverlay(controller: controller, reduceMotion: true))));
      await tester.pump();
      expect(controller.reduced, isTrue);
      controller.ready(waitsForEngine: true);
      await tester.pump();
      expect(controller.holds, isFalse);
      expect(controller.phase, LaunchPhase.gone);
      expect(find.byKey(const ValueKey('lite-launch-stage')), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('onPageFinished fades for 220ms and absorbs page taps; webHome has no native controls', (tester) async {
      final platform = await _webPage(tester);
      final controller = platform.controller;
      final viewState = tester.state(find.byType(WebViewPage));
      final cover = find.byKey(_loadingKey);
      final bodyPoint = tester.getCenter(find.byKey(fakeWebViewKey));
      final absorber = find.ancestor(of: cover, matching: find.byType(AbsorbPointer)).first;
      expect(find.byKey(const ValueKey('web-controls-bottom')), findsNothing);
      for (final chrome in ['inline', 'seat', 'side', 'bar']) {
        expect(find.byKey(ValueKey('web-controls-$chrome')), findsNothing);
      }
      expect(find.byType(LinearProgressIndicator), findsOneWidget);
      expect(tester.widget<AbsorbPointer>(absorber).absorbing, isTrue);
      expect(_coverOpacity(tester), 1);
      expect(tester.widget<AnimatedOpacity>(cover).duration, const Duration(milliseconds: 220));
      await tester.tapAt(bodyPoint);
      expect(platform.pageTaps, 0);

      controller.finish();
      await tester.pump();
      expect(cover, findsOneWidget);
      expect(_coverOpacity(tester), 1, reason: 'finish starts the fade instead of removing the cover');
      await tester.pump(const Duration(milliseconds: 110));
      expect(_coverOpacity(tester), allOf(greaterThan(0), lessThan(1)));
      await tester.tapAt(bodyPoint);
      expect(platform.pageTaps, 0, reason: 'a partially transparent cover must still absorb page taps');
      await tester.pump(const Duration(milliseconds: 109));
      expect(cover, findsOneWidget);
      expect(_coverOpacity(tester), greaterThan(0));
      await tester.pump(const Duration(milliseconds: 1));
      expect(_coverOpacity(tester), closeTo(0, 0.000001));
      // Flutter's simulation marks completion on the first tick after 220ms.
      await tester.pump(const Duration(milliseconds: 1));
      await tester.pump();
      expect(cover, findsNothing);
      expect(find.byType(LinearProgressIndicator), findsNothing);
      await tester.tapAt(bodyPoint);
      expect(platform.pageTaps, 1);
      expect(tester.state(find.byType(WebViewPage)), same(viewState));
      expect(platform.controllers, [controller]);
      expect(controller.loads, [_url]);
      expect(controller.reloads, 0);
      await tester.pump(const Duration(milliseconds: 450));
      expect(tester.takeException(), isNull);
    });

    testWidgets('main-frame error removes a fading cover immediately; retry restores then fades the same view', (
      tester,
    ) async {
      final platform = await _webPage(tester);
      final controller = platform.controller;
      controller.finish();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 80));
      expect(_coverOpacity(tester), allOf(greaterThan(0), lessThan(1)));
      controller.fail();
      await tester.pump();
      expect(find.byKey(_loadingKey), findsNothing);
      expect(find.text(appL10n.webCheckConnection), findsOneWidget);
      final retry = find.widgetWithText(FilledButton, appL10n.commonRetry);
      expect(retry.hitTestable(), findsOneWidget);
      await tester.tap(retry);
      expect(controller.loads, [_url, _url]);
      controller.start();
      await tester.pump();
      expect(find.text(appL10n.webCheckConnection), findsNothing);
      expect(find.byKey(_loadingKey), findsOneWidget);
      expect(_coverOpacity(tester), 1);
      controller.delegate!.onWebResourceError!(
        const WebResourceError(errorCode: -2, description: 'fixture_icon', isForMainFrame: false),
      );
      await tester.pump();
      expect(find.byKey(_loadingKey), findsOneWidget, reason: 'a subresource error is not a page failure');
      controller.finish();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 220));
      await tester.pump(const Duration(milliseconds: 1));
      await tester.pump();
      expect(find.byKey(_loadingKey), findsNothing);
      expect(find.text(appL10n.webCheckConnection), findsNothing);
      expect(platform.controllers, [controller]);
      expect(controller.reloads, 0);
      expect(tester.takeException(), isNull);
    });

    testWidgets('renderer error releases cover; old controller finish does not release reopened page cover', (
      tester,
    ) async {
      final platform = await _webPage(tester);
      final old = platform.controller;
      final islands = native.WebViewPlatform.instance as FakeNativeWebViewPlatform;
      islands.gone(webViewId: old.webViewIdentifier);
      await tester.pump();
      expect(find.byKey(_loadingKey), findsNothing);
      expect(find.byType(RendererGone), findsOneWidget);
      await tester.tap(find.widgetWithText(TextButton, appL10n.webReopen));
      await tester.pump();
      final current = platform.controllers.last;
      for (var i = 0; i < 20 && current.loads.isEmpty; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 5)));
        await tester.pump();
      }
      expect(platform.controllers, hasLength(2));
      expect(current, isNot(same(old)));
      expect(current.loads, [_url]);
      expect(find.byKey(_loadingKey), findsOneWidget);
      old.finish();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      expect(find.byKey(_loadingKey), findsOneWidget);
      expect(_coverOpacity(tester), 1, reason: 'stale onPageFinished must not fade the current controller');
      current.finish();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 220));
      await tester.pump(const Duration(milliseconds: 1));
      await tester.pump();
      expect(find.byKey(_loadingKey), findsNothing);
      expect(current.loads, [_url]);
      expect(tester.takeException(), isNull);
    });
  });
}
