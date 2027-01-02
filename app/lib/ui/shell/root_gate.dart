import 'dart:async';
import 'dart:io' show Platform;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../diagnostics/diagnostics_publish.dart';
import '../../launch/launch_state.dart';
import '../../runtime/local_footprint.dart';
import '../../runtime/runtime_bridge.dart';
import '../../runtime/runtime_state.dart';
import '../../state/onboarding_state.dart';
import '../../state/settings_state.dart';
import '../onboarding/onboarding_flow.dart';
import '../onboarding/setup_progress.dart';
import '../web/startup_cover.dart';
import '../web/mode_home.dart';

/// Restores phone setup only; webpage sign-in and model settings belong to DSH.
OnboardingStep? initialOnboardingStep({required RuntimeStatus status, required OnboardingPrefs prefs}) {
  final installedCurrent = status.installedVersion != null && status.installedVersion == status.bundledVersion;
  final needsRuntime = switch (status.phase) {
    RuntimePhase.notInstalled || RuntimePhase.installing => true,
    RuntimePhase.error => !installedCurrent,
    _ => false,
  };
  if (prefs.setupStep case final resume?) {
    if (prefs.accessComplete && !needsRuntime) return null;
    return switch (resume) {
      SetupStep.access => prefs.accessComplete ? OnboardingStep.runtime : OnboardingStep.access,
      SetupStep.finishing =>
        needsRuntime ? (prefs.accessComplete ? OnboardingStep.finishing : OnboardingStep.access) : null,
    };
  }
  if (needsRuntime) {
    return prefs.accessComplete ? OnboardingStep.runtime : OnboardingStep.access;
  }
  return null;
}

bool runtimeStepAsks(RuntimeStatus status) =>
    status.installedVersion == null && status.phase != RuntimePhase.installing;

class RootGate extends ConsumerStatefulWidget {
  const RootGate({super.key, this.home});

  @visibleForTesting
  final Widget? home;

  @override
  ConsumerState<RootGate> createState() => _RootGateState();
}

class _RootGateState extends ConsumerState<RootGate> {
  @override
  Widget build(BuildContext context) => _LocalRootGate(home: widget.home);
}

/// The local webpage's waiting stage owns startup after phone setup is complete.
class _LocalRootGate extends ConsumerStatefulWidget {
  const _LocalRootGate({this.home});

  final Widget? home;

  @override
  ConsumerState<_LocalRootGate> createState() => _LocalRootGateState();
}

class _LocalRootGateState extends ConsumerState<_LocalRootGate> {
  bool _decided = false;
  bool _publishedDiagnostics = false;
  bool _launchReady = false;
  OnboardingStep? _step;
  bool _beside = false;

  OnboardingPrefsController get _prefs => ref.read(onboardingPrefsProvider.notifier);

  void _goTo(OnboardingStep? step) {
    if (mounted) setState(() => _step = step);
  }

  Future<void> _finishAccess() async {
    // The permissions page still owns its ref until onAccessDone. Persist only;
    // its file-access save and completion callback must run before changing pages.
    await _prefs.completeAccess();
  }

  void _afterAccess() {
    if (!mounted || !ref.read(onboardingPrefsProvider).accessComplete) return;
    if (ref.read(setupRuntimeProvider) == SetupRuntime.ready) {
      unawaited(_finish());
    } else {
      _beside = true;
      // RuntimeSetupPage owns the single install request and its retries.
      _goTo(OnboardingStep.finishing);
    }
  }

  void _publishDiagnostics() {
    if (_publishedDiagnostics || Platform.environment.containsKey('FLUTTER_TEST')) return;
    _publishedDiagnostics = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(ref.read(diagnosticsPublisherProvider).publish());
    });
  }

  @override
  Widget build(BuildContext context) {
    final settingsLoaded = ref.watch(settingsProvider.select((settings) => settings.loaded));
    final runtime = ref.watch(localRuntimeProvider.select((s) => (status: s.status, loaded: s.loaded)));
    final prefs = ref.watch(onboardingPrefsProvider);
    ref.listen(localRuntimeProvider.select((s) => s.status.phase), (previous, next) {
      if (_decided && _step == null && next == RuntimePhase.notInstalled && previous != RuntimePhase.notInstalled) {
        final prefs = ref.read(onboardingPrefsProvider);
        if (!prefs.accessComplete) {
          if (prefs.setupStep != SetupStep.access) unawaited(_prefs.setSetupStep(SetupStep.access).catchError((_) {}));
          _goTo(OnboardingStep.access);
          return;
        }
        if (prefs.setupStep == null) unawaited(_prefs.setSetupStep(SetupStep.finishing).catchError((_) {}));
        _goTo(OnboardingStep.runtime);
      }
      if (next == RuntimePhase.running) {
        _publishDiagnostics();
      } else {
        _publishedDiagnostics = false;
      }
    });
    if (runtime.status.phase == RuntimePhase.running) _publishDiagnostics();

    final Widget child;
    if (!settingsLoaded || !runtime.loaded || !prefs.loaded) {
      child = const _Splash();
    } else {
      if (!_decided) {
        _decided = true;
        _step = initialOnboardingStep(status: runtime.status, prefs: prefs);
        if (runtimeStepAsks(runtime.status) && _step != null && _step != OnboardingStep.access) {
          ref.read(localFootprintProvider);
        }
        _beside = _step == OnboardingStep.finishing;
      }
      if (_step case final step?) {
        child = OnboardingFlow(
          step: step,
          beside: _beside,
          onAccessDone: _afterAccess,
          onFinishAccess: _finishAccess,
          onFinished: _finish,
          onRuntimeDone: _finish,
        );
      } else {
        child = widget.home ?? const ModeHome();
      }
    }
    if (child is! _Splash && !_launchReady) {
      _launchReady = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) LaunchController.active.value?.ready(waitsForEngine: true);
      });
    }
    return KeyedSubtree(
      key: ValueKey(child is _Splash ? 'splash' : (_step == null ? 'home' : 'onboarding')),
      child: child,
    );
  }

  Future<void> _finish() async {
    if (!mounted) return;
    // Existing installs can need a runtime upgrade without a new first-run flag.
    if (!ref.read(onboardingPrefsProvider).accessComplete &&
        ref.read(localRuntimeProvider).status.installedVersion == null) {
      return;
    }
    try {
      await _prefs.setSetupStep(null);
    } catch (_) {
      if (mounted) _goTo(OnboardingStep.finishing);
      return;
    }
    _beside = false;
    _goTo(null);
  }
}

class _Splash extends StatelessWidget {
  const _Splash();

  @override
  Widget build(BuildContext context) => const Scaffold(
    backgroundColor: Colors.transparent,
    body: StartupStage(key: ValueKey('lite-restore-stage')),
  );
}
