// LAN discovery UI tests. The injected scanner is the only source of network
// data here; no real socket, HTTP request or device interface is touched.
import 'dart:async';

import 'package:dsh_app/l10n/l10n.dart';
import 'package:dsh_app/network/lan_dsh_scanner.dart';
import 'package:dsh_app/state/locale_state.dart';
import 'package:dsh_app/state/web_connection_state.dart';
import 'package:dsh_app/ui/settings/connect_computer_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../support/test_fonts.dart';

/// Deterministic scanner: returns a queued outcome or throws a queued error.
/// Counts calls so we can assert repeated taps / disabled states.
class _FakeLanScanner extends LanDshScanner {
  _FakeLanScanner({this.outcome, this.error});

  LanScanOutcome? outcome;
  Object? error;
  int calls = 0;
  Future<void> Function()? _gate;

  @override
  Future<LanScanOutcome> scan() async {
    calls++;
    final gate = _gate;
    if (gate != null) await gate();
    if (error != null) throw error!;
    return outcome ?? const LanScanOutcome(candidates: [], networks: []);
  }
}

/// State controller that records every connection attempt instead of touching
/// preferences or the network. Used to prove "scan never auto-connects" and
/// "cancel never connects".
class _SpyConnection extends WebConnectionController {
  final attempts = <String>[];
  final records = <String>[];

  @override
  WebConnectionState build() => const WebConnectionState(loaded: true);

  @override
  Future<void> connectComputer(String input, {String? label}) async {
    attempts.add(input);
  }

  @override
  Future<void> connectQr(String input, {String? label}) async {
    attempts.add(input);
  }

  @override
  Future<void> connectRecord(String id) async {
    records.add(id);
  }
}

const _lanScan = ValueKey('computer-lan-scan');
const _address = ValueKey('computer-address');
const _origin = ValueKey('computer-origin-preview');
const _confirm = ValueKey('computer-confirm');

/// Narrow phone viewport with a real MaterialApp/ProviderScope around the page.
/// [page] is created per test so the fake scanner is injected directly.
Future<ProviderContainer> _pumpPage(
  WidgetTester tester, {
  required ConnectComputerPage page,
  required _SpyConnection connection,
}) async {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = const Size(360, 740);
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    ProviderScope(
      overrides: [webConnectionProvider.overrideWith(() => connection)],
      child: MaterialApp(
        theme: withTestFonts(ThemeData()),
        locale: AppLocale.zhCN,
        supportedLocales: AppLocale.supported,
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        home: page,
      ),
    ),
  );
  await tester.pumpAndSettle();
  return ProviderScope.containerOf(tester.element(find.byType(ConnectComputerPage)));
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('LAN scan button exists and shows a busy state while scanning', (tester) async {
    final gate = _CompleterGate();
    final scanner = _FakeLanScanner(
      outcome: const LanScanOutcome(
        candidates: [LanDshCandidate('192.168.1.24', 3080)],
        networks: ['192.168.1.0/24'],
      ),
    ).._gate = gate.wait;
    final connection = _SpyConnection();
    await _pumpPage(tester, page: ConnectComputerPage(scanner: scanner), connection: connection);

    expect(find.byKey(_lanScan), findsOneWidget);
    expect(find.text(appL10n.remoteLanScan), findsOneWidget);
    expect(find.text(appL10n.remoteLanHelp), findsOneWidget);
    expect(find.text(appL10n.remoteLanAgents), findsOneWidget);

    // Scanning sets a busy label and disables the button (no duplicate taps).
    await tester.tap(find.byKey(_lanScan));
    await tester.pump();
    expect(scanner.calls, 1);
    expect(find.text(appL10n.remoteLanScanning), findsOneWidget);
    expect(tester.widget<OutlinedButton>(find.byKey(_lanScan)).onPressed, isNull);
    await tester.tap(find.byKey(_lanScan), warnIfMissed: false);
    await tester.pump();
    expect(scanner.calls, 1);

    gate.complete();
    await tester.pumpAndSettle();
    expect(find.text(appL10n.remoteLanScanning), findsNothing);
    expect(find.text(appL10n.remoteLanScan), findsOneWidget);
    // Repeating a scan after completion is allowed.
    await tester.tap(find.byKey(_lanScan));
    await tester.pumpAndSettle();
    expect(scanner.calls, 2);
    expect(connection.attempts, isEmpty);
    expect(tester.takeException(), isNull);
  });

  testWidgets('candidate shows host:port, fills address then asks before connecting', (tester) async {
    final scanner = _FakeLanScanner(
      outcome: const LanScanOutcome(
        candidates: [LanDshCandidate('192.168.1.24', 3080)],
        networks: ['192.168.1.0/24'],
      ),
    );
    final connection = _SpyConnection();
    await _pumpPage(tester, page: ConnectComputerPage(scanner: scanner), connection: connection);

    await tester.tap(find.byKey(_lanScan));
    await tester.pumpAndSettle();
    expect(find.text(appL10n.remoteLanFound(1)), findsOneWidget);
    final tile = find.byKey(const ValueKey('computer-lan-192.168.1.24-3080'));
    expect(tile, findsOneWidget);
    expect(find.descendant(of: tile, matching: find.text('192.168.1.24:3080')), findsOneWidget);

    // Clicking a candidate only fills the field and opens the existing dialog.
    await tester.tap(tile);
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsOneWidget);
    expect(find.text(appL10n.remotePairConfirmTitle), findsOneWidget);
    expect(find.byKey(_origin), findsOneWidget);
    expect(find.text('http://192.168.1.24:3080'), findsWidgets);
    expect(connection.attempts, isEmpty);
    expect(connection.records, isEmpty);

    // Confirm goes through the normal connection controller.
    await tester.tap(find.byKey(_confirm));
    await tester.pumpAndSettle();
    expect(connection.attempts, ['http://192.168.1.24:3080']);
    expect(tester.takeException(), isNull);
  });

  testWidgets('canceling the candidate confirmation does not connect', (tester) async {
    final scanner = _FakeLanScanner(
      outcome: const LanScanOutcome(
        candidates: [LanDshCandidate('10.0.0.7', 3090)],
        networks: ['10.0.0.0/24'],
      ),
    );
    final connection = _SpyConnection();
    await _pumpPage(tester, page: ConnectComputerPage(scanner: scanner), connection: connection);

    await tester.tap(find.byKey(_lanScan));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('computer-lan-10.0.0.7-3090')));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsOneWidget);
    await tester.tap(find.text(appL10n.commonCancel));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsNothing);
    // The address was prefilled but nothing was connected.
    expect(tester.widget<TextField>(find.byKey(_address)).controller!.text, 'http://10.0.0.7:3090');
    expect(connection.attempts, isEmpty);
    expect(connection.records, isEmpty);
    expect(tester.takeException(), isNull);
  });

  testWidgets('empty scan result shows a clear message', (tester) async {
    final scanner = _FakeLanScanner(
      outcome: const LanScanOutcome(candidates: [], networks: ['192.168.1.0/24']),
    );
    final connection = _SpyConnection();
    await _pumpPage(tester, page: ConnectComputerPage(scanner: scanner), connection: connection);

    await tester.tap(find.byKey(_lanScan));
    await tester.pumpAndSettle();
    expect(find.text(appL10n.remoteLanEmpty), findsOneWidget);
    expect(find.text(appL10n.remoteLanNoNetwork), findsNothing);
    expect(find.text(appL10n.remoteLanScanFailed), findsNothing);
    expect(connection.attempts, isEmpty);
    expect(tester.takeException(), isNull);
  });

  testWidgets('no private network shows the no-network message', (tester) async {
    final scanner = _FakeLanScanner(
      outcome: const LanScanOutcome(candidates: [], networks: const []),
    );
    final connection = _SpyConnection();
    await _pumpPage(tester, page: ConnectComputerPage(scanner: scanner), connection: connection);

    await tester.tap(find.byKey(_lanScan));
    await tester.pumpAndSettle();
    expect(find.text(appL10n.remoteLanNoNetwork), findsOneWidget);
    expect(find.text(appL10n.remoteLanEmpty), findsNothing);
    expect(connection.attempts, isEmpty);
    expect(tester.takeException(), isNull);
  });

  testWidgets('scan failure shows the failure message and never connects', (tester) async {
    final scanner = _FakeLanScanner(error: StateError('fake_scan_failed'));
    final connection = _SpyConnection();
    await _pumpPage(tester, page: ConnectComputerPage(scanner: scanner), connection: connection);

    await tester.tap(find.byKey(_lanScan));
    await tester.pumpAndSettle();
    expect(find.text(appL10n.remoteLanScanFailed), findsOneWidget);
    expect(find.text(appL10n.remoteLanNoNetwork), findsNothing);
    expect(connection.attempts, isEmpty);
    expect(tester.takeException(), isNull);
  });

  testWidgets('leaving the page during a scan does not throw after dispose', (tester) async {
    final gate = _CompleterGate();
    final scanner = _FakeLanScanner(
      outcome: const LanScanOutcome(
        candidates: [LanDshCandidate('192.168.1.9', 3080)],
        networks: ['192.168.1.0/24'],
      ),
    ).._gate = gate.wait;
    final connection = _SpyConnection();
    await _pumpPage(tester, page: ConnectComputerPage(scanner: scanner), connection: connection);

    await tester.tap(find.byKey(_lanScan));
    await tester.pump();
    expect(scanner.calls, 1);
    // Remove the page while the scan future is still pending.
    await tester.pumpWidget(const SizedBox());
    await tester.pump();
    gate.complete();
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });
}

/// A manually released gate used to simulate a slow in-flight scan.
class _CompleterGate {
  final _completer = Completer<void>();

  Future<void> wait() => _completer.future;
  void complete() {
    if (!_completer.isCompleted) _completer.complete();
  }
}
