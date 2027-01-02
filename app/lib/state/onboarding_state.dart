import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// First-run flags that outlive a single launch.
///
/// - [welcomeSeen]: retired preference retained without acting on it.
/// - [keySkipped]: the user chose "稍后设置" on the API key step. We don't nag on
///   every launch after that (they may have configured the key inside DSH's own
///   Web UI); settings shows the key as missing instead.
/// - [localDeclined]: retired preference retained without acting on it.
/// - [accessComplete]: the phone shell's first-run permission check finished
///   and was saved. It prevents presenting the same first-run flow again.
/// - [setupStep]: first run is setting up while the runtime unpacks; the page
///   to come back to after the app was killed. Cleared once first run reaches
///   home, after the completion is persisted.
class OnboardingPrefs {
  const OnboardingPrefs({
    this.loaded = false,
    this.welcomeSeen = false,
    this.keySkipped = false,
    this.localDeclined = false,
    this.accessComplete = false,
    this.setupStep,
  });

  OnboardingPrefs withAccessComplete() => OnboardingPrefs(
    loaded: loaded,
    welcomeSeen: welcomeSeen,
    keySkipped: keySkipped,
    localDeclined: localDeclined,
    accessComplete: true,
    setupStep: setupStep,
  );

  final bool loaded;
  final bool welcomeSeen;
  final bool keySkipped;
  final bool localDeclined;
  final bool accessComplete;
  final SetupStep? setupStep;

  OnboardingPrefs copyWith({
    bool? welcomeSeen,
    bool? keySkipped,
    bool? localDeclined,
    bool? accessComplete,
    SetupStep? setupStep,
    bool clearSetupStep = false,
  }) => OnboardingPrefs(
    loaded: loaded,
    welcomeSeen: welcomeSeen ?? this.welcomeSeen,
    keySkipped: keySkipped ?? this.keySkipped,
    localDeclined: localDeclined ?? this.localDeclined,
    accessComplete: accessComplete ?? this.accessComplete,
    setupStep: clearSetupStep ? null : (setupStep ?? this.setupStep),
  );
}

/// The first-run pages that run while the runtime unpacks
/// (docs/design/onboarding-parallel-setup.md), in order.
enum SetupStep {
  /// 当前手机壳所需的文件、通知与后台权限。
  access,

  /// Everything set; waiting for the unpack to finish.
  finishing;

  static SetupStep? parse(String? wire) => switch (wire) {
    'appearance' || 'access' => SetupStep.access,
    'connect' || 'finishing' => SetupStep.finishing,
    _ => null,
  };
}

class OnboardingPrefsController extends Notifier<OnboardingPrefs> {
  Future<void> _mutating = Future<void>.value();
  late final Future<void> _loaded;

  Future<void> _mutate(Future<void> Function() operation) {
    final next = _mutating.then((_) async {
      await _loaded;
      if (ref.mounted) await operation();
    });
    _mutating = next.then<void>((_) {}, onError: (Object _, StackTrace _) {});
    return next;
  }

  static const _welcomeKey = 'onboarding_welcome_seen';
  static const _skippedKey = 'onboarding_key_skipped';
  static const _declinedKey = 'onboarding_local_declined';
  static const _accessCompleteKey = 'onboarding_access_complete';
  static const _setupStepKey = 'onboarding_setup_step';

  @override
  OnboardingPrefs build() {
    _loaded = _load();
    return const OnboardingPrefs();
  }

  Future<void> _load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (!ref.mounted) return;
      state = OnboardingPrefs(
        loaded: true,
        welcomeSeen: prefs.getBool(_welcomeKey) ?? false,
        keySkipped: prefs.getBool(_skippedKey) ?? false,
        localDeclined: prefs.getBool(_declinedKey) ?? false,
        accessComplete: prefs.getBool(_accessCompleteKey) ?? false,
        setupStep: SetupStep.parse(prefs.getString(_setupStepKey)),
      );
    } catch (_) {
      // Preferences unavailable: behave like a fresh install rather than hang the gate.
      if (ref.mounted) state = const OnboardingPrefs(loaded: true);
    }
  }

  Future<void> markWelcomeSeen() async {
    state = state.copyWith(welcomeSeen: true);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_welcomeKey, true);
    } catch (_) {}
  }

  Future<void> setKeySkipped(bool skipped) async {
    state = state.copyWith(keySkipped: skipped);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_skippedKey, skipped);
    } catch (_) {}
  }

  Future<void> setLocalDeclined(bool declined) async {
    if (state.loaded && state.localDeclined == declined) return;
    state = state.copyWith(localDeclined: declined);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_declinedKey, declined);
    } catch (_) {}
  }

  /// Where first run's set-up-while-unpacking stands; null when it is over.
  /// Throws if the persistent marker could not be updated.
  Future<void> setSetupStep(SetupStep? step) => _mutate(() async {
    if (state.loaded && state.setupStep == step) return;
    final prefs = await SharedPreferences.getInstance();
    // A late request from an old permission page must not undo completion.
    if (step == SetupStep.access && state.accessComplete) return;
    final saved = step == null ? await prefs.remove(_setupStepKey) : await prefs.setString(_setupStepKey, step.name);
    if (!saved) throw StateError('setup_step_save_failed');
    if (ref.mounted) state = step == null ? state.copyWith(clearSetupStep: true) : state.copyWith(setupStep: step);
  });

  /// Save access completion first. For fresh installs, retain a finishing
  /// marker even if the separate save after this one is interrupted.
  Future<void> completeAccess({bool installedCurrent = false}) => _mutate(() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (!await prefs.setBool(_accessCompleteKey, true)) throw StateError('access_completion_save_failed');
      final next = state.withAccessComplete();
      if (ref.mounted) state = next;
      if (!installedCurrent) {
        if (!await prefs.setString(_setupStepKey, SetupStep.finishing.name)) {
          throw StateError('access_setup_save_failed');
        }
        if (ref.mounted) state = state.copyWith(setupStep: SetupStep.finishing);
      }
    } catch (error) {
      // A fresh install must not resume with neither the permission gate nor
      // its in-flight marker after an interrupted save.
      if (state.loaded && !state.accessComplete && state.setupStep != SetupStep.finishing) {
        try {
          final prefs = await SharedPreferences.getInstance();
          if (await prefs.setString(_setupStepKey, SetupStep.access.name) && ref.mounted) {
            if (!state.accessComplete) state = state.copyWith(setupStep: SetupStep.access);
          }
        } catch (_) {}
      }
      rethrow;
    }
  });
}

final onboardingPrefsProvider = NotifierProvider<OnboardingPrefsController, OnboardingPrefs>(
  OnboardingPrefsController.new,
);
