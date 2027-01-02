import 'package:flutter/material.dart';

import 'access_step.dart';
import 'onboarding_scaffold.dart';
import 'runtime_setup_page.dart';

/// First-run pages owned by the phone shell, not the webpage's model settings.
enum OnboardingStep { runtime, access, finishing }

class OnboardingFlow extends StatelessWidget {
  const OnboardingFlow({
    super.key,
    required this.step,
    required this.onRuntimeDone,
    this.onAccessDone,
    this.onFinished,
    this.onFinishAccess,
    this.beside = false,
  });

  final OnboardingStep step;
  final VoidCallback onRuntimeDone;
  final VoidCallback? onAccessDone;
  final Future<void> Function()? onFinishAccess;
  final VoidCallback? onFinished;
  final bool beside;

  @override
  Widget build(BuildContext context) {
    final Widget page = switch (step) {
      OnboardingStep.runtime => RuntimeSetupPage(onDone: onRuntimeDone),
      OnboardingStep.access => AccessStepPage(onDone: onAccessDone ?? () {}, onFinish: onFinishAccess),
      OnboardingStep.finishing => RuntimeSetupPage(onDone: onFinished ?? onRuntimeDone, waiting: true),
    };
    // Runtime remains the first of the existing two visible setup segments.
    const steps = [OnboardingStep.access, OnboardingStep.runtime];
    final index = steps.indexOf(step);
    final content = KeyedSubtree(
      key: ValueKey(step),
      child: index < 0
          ? page
          : OnboardingProgress(
              step: index + 1,
              steps: steps.length,
              runtime: beside && step != OnboardingStep.runtime,
              child: page,
            ),
    );
    return LiteOnboardingTheme(child: content);
  }
}
