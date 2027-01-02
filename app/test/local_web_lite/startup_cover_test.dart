import 'package:dsh_app/ui/web/startup_cover.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/lite_harness.dart';

void main() {
  for (final brightness in Brightness.values) {
    testWidgets('startup shows an indeterminate horizontal loading bar (${brightness.name})', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(390, 844);
      addTearDown(tester.view.reset);
      await tester.pumpWidget(testApp(const Scaffold(body: StartupStage()), brightness: brightness));
      await tester.pump();

      final bar = find.byKey(StartupCover.progressKey);
      expect(bar, findsOneWidget);
      final indicator = tester.widget<LinearProgressIndicator>(bar);
      expect(indicator.value, isNull, reason: 'waiting has no real percentage');
      expect(indicator.minHeight, StartupCover.barHeight);
      expect(indicator.semanticsLabel, '进度');
      expect(find.byType(Image), findsNothing, reason: 'the old whale GIF is no longer shown');
      expect(find.byType(CircularProgressIndicator), findsNothing);

      final barRect = tester.getRect(bar);
      final slogan = find.byKey(const ValueKey('local-web-startup-tagline'));
      expect(slogan, findsOneWidget);
      expect(find.text('探索未至之境'), findsOneWidget);
      expect(barRect.width, StartupCover.barWidth);
      expect(barRect.height, StartupCover.barHeight);
      expect(tester.getRect(slogan).top, greaterThan(barRect.bottom));

      final backdrop = tester.widget<ColoredBox>(
        find.descendant(of: find.byType(StartupStage), matching: find.byType(ColoredBox)).first,
      );
      expect(
        backdrop.color,
        brightness == Brightness.dark ? StartupCover.darkBackground : StartupCover.lightBackground,
      );
      expect(tester.takeException(), isNull);
    });
  }

  for (final size in [const Size(390, 844), const Size(844, 390), const Size(320, 568)]) {
    testWidgets('loading bar and slogan fit the available area at $size', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = size;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(testApp(const Scaffold(body: StartupStage())));
      await tester.pump();

      final bar = find.byKey(StartupCover.progressKey);
      final slogan = find.byKey(const ValueKey('local-web-startup-tagline'));
      expect(bar, findsOneWidget);
      expect(slogan, findsOneWidget);
      final barRect = tester.getRect(bar);
      final sloganRect = tester.getRect(slogan);
      expect(barRect.width, lessThanOrEqualTo(size.width));
      expect(barRect.left, greaterThanOrEqualTo(0));
      expect(barRect.right, lessThanOrEqualTo(size.width));
      expect(sloganRect.top, greaterThan(barRect.bottom));
      expect(sloganRect.bottom, lessThanOrEqualTo(size.height));
      expect(tester.takeException(), isNull);
    });
  }
}
