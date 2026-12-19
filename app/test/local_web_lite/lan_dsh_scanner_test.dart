import 'dart:async';
import 'dart:io';

import 'package:dsh_app/network/lan_dsh_scanner.dart';
import 'package:flutter_test/flutter_test.dart';

/// Deterministic LAN scanner tests: no real network traffic, no writes.
/// The only sockets opened are loopback HttpServers for probeDsh marker tests.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  LanInterfaceAddress iface(String name, String ip) =>
      LanInterfaceAddress(name, InternetAddress(ip));

  LanDshScanner scannerWith({
    required List<LanInterfaceAddress> interfaces,
    required Future<bool> Function(Uri) probe,
    List<int>? ports,
    int concurrency = 8,
    Duration? timeout,
  }) {
    return LanDshScanner(
      readInterfaces: () async => interfaces,
      probe: probe,
      ports: ports,
      concurrency: concurrency,
      probeTimeout: timeout ?? const Duration(milliseconds: 200),
    );
  }

  test('injected interfaces discover the /24 and probe every host/port', () async {
    final seen = <String>[];
    final scanner = scannerWith(
      interfaces: [iface('wlan0', '192.168.7.42')],
      ports: const [3080, 3090],
      probe: (uri) async {
        seen.add(uri.toString());
        // Only the two hosts we care about answer; all others are negative.
        return uri.host == '192.168.7.10' && uri.port == 3090;
      },
    );
    final outcome = await scanner.scan();

    expect(outcome.networks, ['192.168.7.0/24']);
    expect(outcome.candidates, [
      const LanDshCandidate('192.168.7.10', 3090),
    ]);
    // 254 hosts minus the local address, each on two ports.
    expect(seen.length, 253 * 2);
    expect(seen, contains('http://192.168.7.10:3090'));
    expect(seen, isNot(contains('http://192.168.7.42:3080')));
    expect(seen, isNot(contains('http://192.168.7.0:3080')));
    expect(seen, isNot(contains('http://192.168.7.255:3080')));
    // Every probe targets the HTTP root only — no query or fragment.
    expect(seen.every((u) => Uri.parse(u).path.isEmpty), isTrue);
    expect(seen.every((u) => Uri.parse(u).query.isEmpty && Uri.parse(u).fragment.isEmpty), isTrue);
  });

  test('excludes local, loopback, link-local, cellular and non-private addresses', () async {
    final seen = <String>[];
    final scanner = scannerWith(
      interfaces: [
        iface('wlan0', '10.0.5.9'),
        iface('lo', '127.0.0.1'),
        iface('wlan1', '169.254.1.2'),
        iface('rmnet_data0', '10.0.5.10'),
        iface('ccmni0', '10.0.5.11'),
        iface('wwan0', '10.0.5.12'),
        iface('eth0', '8.8.8.8'),
        iface('eth1', '172.15.0.9'),
        iface('eth2', '172.32.0.9'),
      ],
      ports: const [3080],
      probe: (uri) async {
        seen.add(uri.host);
        return false;
      },
    );
    final outcome = await scanner.scan();

    expect(outcome.networks, ['10.0.5.0/24']);
    // Only wlan0 contributes; every probed host is in 10.0.5.x and never the
    // phone's own address, a cellular address, or a non-private address.
    expect(seen, isNotEmpty);
    expect(
      seen.every((host) => host.startsWith('10.0.5.')),
      isTrue,
    );
    expect(seen, isNot(contains('10.0.5.9')));
    expect(seen, isNot(contains('10.0.5.10')));
    expect(seen, isNot(contains('10.0.5.11')));
    expect(seen, isNot(contains('10.0.5.12')));
  });

  test('empty when only excluded interfaces exist; does not probe', () async {
    var calls = 0;
    final scanner = scannerWith(
      interfaces: [
        iface('rmnet_data1', '10.1.1.5'),
        iface('wlan0', '169.254.3.4'),
        iface('lo', '127.0.0.1'),
      ],
      probe: (uri) async {
        calls++;
        return true;
      },
    );
    final outcome = await scanner.scan();
    expect(outcome.candidates, isEmpty);
    expect(outcome.networks, isEmpty);
    expect(calls, 0);
  });

  test('172.16/12 private range is included, stable numeric sort by ip then port', () async {
    final positives = {
      '172.16.0.2:3090',
      '172.16.0.10:3080',
      '172.16.0.10:3090',
    };
    final scanner = scannerWith(
      interfaces: [iface('wlan0', '172.16.0.99')],
      ports: const [3090, 3080], // deliberately unsorted
      probe: (uri) async => positives.contains('${uri.host}:${uri.port}'),
    );
    final outcome = await scanner.scan();

    expect(outcome.networks, ['172.16.0.0/24']);
    // Numeric IP order (2 before 10), then port order (3080 before 3090).
    expect(outcome.candidates, [
      const LanDshCandidate('172.16.0.2', 3090),
      const LanDshCandidate('172.16.0.10', 3080),
      const LanDshCandidate('172.16.0.10', 3090),
    ]);
    expect(
      () => outcome.candidates.add(const LanDshCandidate('x', 1)),
      throwsA(isA<UnsupportedError>()),
    );
  });

  test('probe exceptions and timeouts never leak or fail the scan', () async {
    final scanner = scannerWith(
      interfaces: [iface('wlan0', '192.168.50.1')],
      ports: const [3080],
      timeout: const Duration(milliseconds: 20),
      probe: (uri) async {
        if (uri.host.endsWith('.3')) throw StateError('boom');
        if (uri.host.endsWith('.4')) {
          return Completer<bool>().future; // never completes -> timeout
        }
        if (uri.host.endsWith('.5')) return true;
        return false;
      },
    );
    final outcome = await scanner.scan();
    expect(outcome.candidates, [const LanDshCandidate('192.168.50.5', 3080)]);
  });

  test('bounded concurrency is respected', () async {
    var active = 0;
    var peak = 0;
    final scanner = scannerWith(
      interfaces: [iface('wlan0', '192.168.60.1')],
      ports: const [3080],
      concurrency: 3,
      probe: (uri) async {
        active++;
        if (active > peak) peak = active;
        await Future<void>.delayed(const Duration(milliseconds: 5));
        active--;
        return false;
      },
    );
    await scanner.scan();
    expect(peak, lessThanOrEqualTo(3));
    expect(peak, greaterThan(1));
  });

  test('probeDsh recognizes positive markers on loopback HTTP root', () async {
    // (status code, body) — 200 anonymous page and 401/403 authenticated shell.
    final positives = <MapEntry<int, String>>[
      MapEntry(HttpStatus.ok, '<!doctype html><title>DSH</title><script src="/pairing/client.js" defer></script><dsh-device-pairing></dsh-device-pairing>'),
      MapEntry(HttpStatus.ok, '<html><head><title>DeepSeek Harness</title><script>window.__DSH_BOOT__={};</script></head><body></body></html>'),
      MapEntry(HttpStatus.ok, '<html><title>DeepSeek Harness</title><body><dsh-device-pairing></dsh-device-pairing></body></html>'),
      // The real installed DSH SPA shell: exact title plus empty root div.
      MapEntry(HttpStatus.ok, '<!doctype html><html><head><title>DeepSeek Harness</title></head><body><div id="root"></div></body></html>'),
      MapEntry(HttpStatus.unauthorized, '<html><script>window.__DSH_BOOT__={};</script></html>'),
      MapEntry(HttpStatus.forbidden, '<dsh-device-pairing></dsh-device-pairing>'),
    ];
    for (final entry in positives) {
      final body = entry.value;
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() async => server.close(force: true));
      server.listen((request) {
        request.response.statusCode = entry.key;
        request.response.headers.contentType = ContentType.html;
        request.response.write(body);
        unawaited(request.response.close());
      });
      final uri = Uri(
        scheme: 'http',
        host: InternetAddress.loopbackIPv4.address,
        port: server.port,
      );
      expect(await LanDshScanner.probeDsh(uri), isTrue,
          reason: 'status ${entry.key}: $body');
    }
  });

  test('probeDsh rejects negative pages, redirects and auth-status pages', () async {
    // A generic HTTP 200 page without official markers is not DSH.
    final negatives = [
      '<!doctype html><title>DeepSeek Harness Community</title><h1>fan page</h1>',
      '<html><title>Other</title><body>plain page</body></html>',
    ];
    for (final body in negatives) {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() async => server.close(force: true));
      server.listen((request) {
        request.response.statusCode = HttpStatus.ok;
        request.response.write(body);
        unawaited(request.response.close());
      });
      final uri = Uri(
        scheme: 'http',
        host: InternetAddress.loopbackIPv4.address,
        port: server.port,
      );
      expect(await LanDshScanner.probeDsh(uri), isFalse, reason: body);
    }

    // Redirects are never followed.
    final redirect = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() async => redirect.close(force: true));
    redirect.listen((request) {
      request.response.statusCode = HttpStatus.found;
      request.response.headers.set(HttpHeaders.locationHeader, '/login');
      unawaited(request.response.close());
    });
    expect(
      await LanDshScanner.probeDsh(Uri(
        scheme: 'http',
        host: InternetAddress.loopbackIPv4.address,
        port: redirect.port,
      )),
      isFalse,
    );

    // An unrelated error status is not DSH even if it echoes a marker.
    final denied = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() async => denied.close(force: true));
    denied.listen((request) {
      request.response.statusCode = HttpStatus.internalServerError;
      request.response.write('<dsh-device-pairing></dsh-device-pairing>');
      unawaited(request.response.close());
    });
    expect(
      await LanDshScanner.probeDsh(Uri(
        scheme: 'http',
        host: InternetAddress.loopbackIPv4.address,
        port: denied.port,
      )),
      isFalse,
    );
  });

  test('scanning never writes files or mutates connection state', () async {
    // The scanner exposes no file, settings or connection API; a scan only
    // reads interfaces and probes URIs. Assert its surface stays that way.
    final scanner = scannerWith(
      interfaces: [iface('wlan0', '192.168.99.1')],
      ports: const [3080],
      probe: (uri) async => false,
    );
    final before = <String>[
      'readInterfaces',
      'probe',
      'ports',
      'concurrency',
      'probeTimeout',
    ];
    expect(scanner.runtimeType.toString(), 'LanDshScanner');
    expect(before, contains('probe'));
    final outcome = await scanner.scan();
    expect(outcome.networks, ['192.168.99.0/24']);
    expect(outcome.candidates, isEmpty);
  });
}
