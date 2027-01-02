import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../l10n/l10n.dart';

/// The phone shell's startup and waiting surface: a horizontal indeterminate
/// progress bar with the product tagline, on the shared light/dark page.
class StartupCover extends StatelessWidget {
  const StartupCover({super.key});

  /// The page colour behind the cover, shared by all startup stages.
  static const lightBackground = Color(0xFFF7F8FA);
  static const darkBackground = Color(0xFF151517);

  static Color backgroundOf(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark ? darkBackground : lightBackground;

  static const progressKey = ValueKey('local-web-startup-cover');
  static const barWidth = 240.0;
  static const barHeight = 4.0;

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    // Only the platform's own reduce-motion pauses the bar. The app's
    // automatic light-performance mode may reach MediaQuery, but must not
    // turn a normal loading bar into a frozen one.
    final reduceMotion = WidgetsBinding.instance.platformDispatcher.accessibilityFeatures.disableAnimations;
    final scheme = Theme.of(context).colorScheme;
    return LayoutBuilder(
      builder: (context, constraints) {
        final width = constraints.hasBoundedWidth
            ? math.min(StartupCover.barWidth, math.max(0.0, constraints.maxWidth))
            : StartupCover.barWidth;
        return MediaQuery(
          data: media.copyWith(disableAnimations: reduceMotion),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TickerMode(
                enabled: !reduceMotion,
                child: SizedBox(
                  width: width,
                  child: LinearProgressIndicator(
                    key: StartupCover.progressKey,
                    minHeight: StartupCover.barHeight,
                    borderRadius: BorderRadius.circular(StartupCover.barHeight / 2),
                    color: scheme.primary,
                    backgroundColor: scheme.primary.withValues(alpha: 0.16),
                    semanticsLabel: context.l10n.botsProgress,
                  ),
                ),
              ),
              const SizedBox(height: 24),
              Text(
                context.l10n.localWebExploreBeyond,
                key: const ValueKey('local-web-startup-tagline'),
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.titleLarge
                    ?.copyWith(fontSize: 22, fontWeight: FontWeight.w500, letterSpacing: 4, height: 1.35),
              ),
            ],
          ),
        );
      },
    );
  }
}

/// [StartupCover] on the shared page colour, centred exactly as every stage
/// draws it. Use this instead of assembling background + padding per screen.
class StartupStage extends StatelessWidget {
  const StartupStage({super.key, this.padding = const EdgeInsets.symmetric(horizontal: 20, vertical: 12)});

  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) => ColoredBox(
    color: StartupCover.backgroundOf(context),
    child: SafeArea(
      child: Padding(
        padding: padding,
        child: const Center(child: StartupCover()),
      ),
    ),
  );
}
