import 'dart:async';

import 'package:dsh_app/runtime/runtime_bridge.dart';
import 'package:dsh_app/runtime/runtime_state.dart';
import 'package:dsh_app/state/local_connection_state.dart';
import 'package:dsh_client/dsh_client.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/ready_mux.dart';

class _Runtime extends LocalRuntimeController {
  _Runtime([this.initial]);
  final LocalRuntimeState? initial;
  @override
  LocalRuntimeState build() => initial ?? running('first');
  static LocalRuntimeState running(String token) => LocalRuntimeState(
    loaded: true,
    status: RuntimeStatus(phase: RuntimePhase.running, baseUrl: 'http://127.0.0.1:9', token: token),
  );
  static LocalRuntimeState stopped() =>
      const LocalRuntimeState(loaded: true, status: RuntimeStatus(phase: RuntimePhase.installed));
  void replace(String token) => state = running(token);
  void stopRuntime() => state = stopped();
}

class _Client extends DshClient {
  _Client({DshMux? mux}) : _overrideMux = mux, super(DshConnection(Uri.parse('http://127.0.0.1:9')));
  final DshMux? _overrideMux;
  final _mux = ReadyMux();
  @override
  DshMux get mux => _overrideMux ?? _mux;
  int closes = 0;
  @override
  Future<void> close() async {
    closes++;
    await super.close();
  }
}

class _StateMux extends ReadyMux {
  final _events = StreamController<DshConnectionState>.broadcast();

  @override
  Stream<DshConnectionState> get states => _events.stream;

  void emit(DshConnectionState state) => _events.add(state);

  @override
  Future<void> close() async {
    await _events.close();
    await super.close();
  }
}

Future<void> settle() async {
  for (var i = 0; i < 12; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('a stopped runtime creates no network watcher or client', () async {
    var networkReads = 0;
    var connects = 0;
    final c = ProviderContainer(
      overrides: [
        localRuntimeProvider.overrideWith(() => _Runtime(_Runtime.stopped())),
        networkKicksProvider.overrideWith((_) {
          networkReads++;
          return const Stream.empty();
        }),
        localClientConnectorProvider.overrideWithValue(({required baseUri, required token}) async {
          connects++;
          return _Client();
        }),
      ],
    );
    addTearDown(c.dispose);
    final sub = c.listen(officialLocalConnectionProvider, (_, _) {});
    addTearDown(sub.close);
    await settle();
    expect(await c.read(officialLocalConnectionProvider.future), isNull);
    expect(networkReads, 0);
    expect(connects, 0);
  });

  test('a restart closes each owner once and cannot publish a late connector', () async {
    final pending = <Completer<DshClient>>[];
    final tokens = <String>[];
    final c = ProviderContainer(
      overrides: [
        localRuntimeProvider.overrideWith(_Runtime.new),
        networkKicksProvider.overrideWithValue(const Stream.empty()),
        localClientConnectorProvider.overrideWithValue(({required baseUri, required token}) {
          tokens.add(token);
          final value = Completer<DshClient>();
          pending.add(value);
          return value.future;
        }),
      ],
    );
    final sub = c.listen(officialLocalConnectionProvider, (_, _) {});
    await settle();
    expect(pending, hasLength(1));
    (c.read(localRuntimeProvider.notifier) as _Runtime).replace('second');
    await settle();
    final stale = _Client();
    pending.first.complete(stale);
    await settle();
    expect(stale.closes, 1);
    expect(c.read(officialLocalConnectionProvider).value, isNull);
    expect(pending, hasLength(2));

    final current = _Client();
    pending.last.complete(current);
    expect((await c.read(officialLocalConnectionProvider.future))?.client, same(current));
    expect(current.closes, 0);
    (c.read(localRuntimeProvider.notifier) as _Runtime).stopRuntime();
    expect(await c.read(officialLocalConnectionProvider.future), isNull);
    await settle();
    expect(current.closes, 1);
    expect(stale.closes, 1);
    expect(tokens, ['first', 'second']);
    sub.close();
    c.dispose();
    await settle();
    expect(current.closes, 1);
  });

  test('token replacement retires the old client and shares one new client across readers', () async {
    final clients = <_Client>[];
    final c = ProviderContainer(
      overrides: [
        localRuntimeProvider.overrideWith(_Runtime.new),
        networkKicksProvider.overrideWithValue(const Stream.empty()),
        localClientConnectorProvider.overrideWithValue(({required baseUri, required token}) async {
          final client = _Client();
          clients.add(client);
          return client;
        }),
      ],
    );
    final first = c.listen(officialLocalConnectionProvider, (_, _) {});
    final second = c.listen(officialLocalConnectionProvider, (_, _) {});
    expect((await c.read(officialLocalConnectionProvider.future))?.client, same(clients.single));
    (c.read(localRuntimeProvider.notifier) as _Runtime).replace('second');
    await settle();
    final replacement = await c.read(officialLocalConnectionProvider.future);
    expect(clients, hasLength(2));
    expect(clients.first.closes, 1);
    expect(replacement?.client, same(clients.last));
    expect(clients.last.closes, 0);
    first.close();
    second.close();
    c.dispose();
    await settle();
    expect(clients.map((client) => client.closes), [1, 1]);
  });

  test('an unauthorized mux rebuilds the local client so the token can be exchanged again', () async {
    final muxes = <_StateMux>[];
    final clients = <_Client>[];
    final c = ProviderContainer(
      overrides: [
        localRuntimeProvider.overrideWith(_Runtime.new),
        networkKicksProvider.overrideWithValue(const Stream.empty()),
        localClientConnectorProvider.overrideWithValue(({required baseUri, required token}) async {
          final mux = _StateMux();
          muxes.add(mux);
          final client = _Client(mux: mux);
          clients.add(client);
          return client;
        }),
      ],
    );
    addTearDown(c.dispose);
    final sub = c.listen(officialLocalConnectionProvider, (_, _) {});
    addTearDown(sub.close);

    expect((await c.read(officialLocalConnectionProvider.future))?.client, same(clients.single));
    muxes.single.emit(DshConnectionState.unauthorized);
    await settle();

    expect(clients, hasLength(2));
    expect(clients.first.closes, 1);
    expect((await c.read(officialLocalConnectionProvider.future))?.client, same(clients.last));
    expect(clients.last.closes, 0);
  });
}
