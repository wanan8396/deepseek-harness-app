import 'dart:async';
import 'dart:convert';
import 'dart:io';

/// A private IPv4 interface exposed to the LAN scanner.
class LanInterfaceAddress {
  const LanInterfaceAddress(this.name, this.address);

  final String name;
  final InternetAddress address;
}

/// One DSH-root HTTP endpoint found while scanning the current LAN.
class LanDshCandidate {
  const LanDshCandidate(this.address, this.port);

  final String address;
  final int port;

  String get baseUrl => Uri(scheme: 'http', host: address, port: port).toString();
  String get label => '$address:$port';

  @override
  bool operator ==(Object other) =>
      other is LanDshCandidate && other.address == address && other.port == port;

  @override
  int get hashCode => Object.hash(address, port);

  @override
  String toString() => label;
}

class LanScanOutcome {
  const LanScanOutcome({required this.candidates, required this.networks});

  final List<LanDshCandidate> candidates;
  final List<String> networks;
}

typedef LanInterfaceReader = Future<List<LanInterfaceAddress>> Function();
typedef LanDshProbe = Future<bool> Function(Uri candidate);

/// Bounded, unauthenticated discovery on the phone's private IPv4 subnet.
/// It only follows HTTP GETs to the root and recognizes official DSH markers;
/// it never sends tokens, opens WebSockets, or changes a connection.
class LanDshScanner {
  LanDshScanner({
    LanInterfaceReader? readInterfaces,
    LanDshProbe? probe,
    List<int>? ports,
    this.concurrency = 32,
    this.probeTimeout = const Duration(milliseconds: 900),
  })  : _readInterfaces = readInterfaces ?? _readSystemInterfaces,
        ports = List.unmodifiable(ports ?? defaultPorts) {
    _probe = probe ?? _defaultProbe;
  }

  static const List<int> defaultPorts = [3080, 3090];

  // Keep the original, injectable probe entry point intact for compatibility;
  // the instance default just adds a bounded deadline and body cap around it.
  static Future<bool> probeDsh(Uri candidate) => _probeDsh(candidate);

  final LanInterfaceReader _readInterfaces;
  late final LanDshProbe _probe;
  final List<int> ports;
  final int concurrency;
  final Duration probeTimeout;
  int _scanGeneration = 0;

  /// Stop scheduling new probes for a scan whose page is being left.
  void cancel() {
    _scanGeneration++;
  }

  Future<bool> _defaultProbe(Uri candidate) async {
    final bounded = probeTimeout > Duration.zero
        ? probeTimeout
        : const Duration(milliseconds: 900);
    try {
      return await _probeDsh(candidate, deadline: bounded).timeout(bounded);
    } catch (_) {
      return false;
    }
  }

  Future<LanScanOutcome> scan() async {
    final generation = ++_scanGeneration;
    final interfaces = await _readInterfaces();
    if (generation != _scanGeneration) {
      return const LanScanOutcome(candidates: [], networks: []);
    }
    final hosts = <String>{};
    final localAddresses = <String>{};
    final networks = <String>{};
    for (final item in interfaces) {
      final name = item.name.toLowerCase();
      final octets = _privateOctets(item.address);
      if (octets == null) continue;
      // Never probe an address that belongs to any local interface, including
      // excluded cellular/VPN/tether interfaces that happen to share this /24.
      localAddresses.add(item.address.address);
      // Cellular interfaces are not a LAN; scanning them would probe a carrier
      // subnet and is never what this control is for.
      if (_isCellularName(name)) continue;
      final prefix = '${octets[0]}.${octets[1]}.${octets[2]}';
      networks.add('$prefix.0/24');
      for (var last = 1; last <= 254; last++) {
        hosts.add('$prefix.$last');
      }
    }
    hosts.removeAll(localAddresses);
    if (hosts.isEmpty) {
      return LanScanOutcome(
        candidates: const [],
        networks: networks.toList()..sort(),
      );
    }
    final pending = <LanDshCandidate>[
      for (final host in hosts)
        for (final port in ports) LanDshCandidate(host, port),
    ];
    final found = <LanDshCandidate>[];
    var next = 0;
    final boundedTimeout = probeTimeout > Duration.zero
        ? probeTimeout
        : const Duration(milliseconds: 900);
    Future<void> worker() async {
      while (true) {
        if (generation != _scanGeneration) return;
        final index = next++;
        if (index >= pending.length) return;
        final candidate = pending[index];
        var ok = false;
        try {
          ok = await _probe(Uri.parse(candidate.baseUrl)).timeout(
            boundedTimeout,
            onTimeout: () => false,
          );
        } catch (_) {
          ok = false;
        }
        if (ok) found.add(candidate);
        if (generation != _scanGeneration) return;
      }
    }

    final workers = concurrency < 1
        ? 1
        : (concurrency < pending.length ? concurrency : pending.length);
    await Future.wait([for (var i = 0; i < workers; i++) worker()]);
    found.sort((a, b) {
      final ip = _ipv4Number(a.address).compareTo(_ipv4Number(b.address));
      return ip != 0 ? ip : a.port.compareTo(b.port);
    });
    return LanScanOutcome(
      candidates: List.unmodifiable(found),
      networks: networks.toList()..sort(),
    );
  }

  static bool _isCellularName(String lowerName) =>
      lowerName.startsWith('rmnet') ||
      lowerName.startsWith('ccmni') ||
      lowerName.startsWith('pdp') ||
      lowerName.startsWith('wwan') ||
      lowerName.startsWith('dun') ||
      lowerName.startsWith('mobile') ||
      lowerName.startsWith('tun') ||
      lowerName.startsWith('wg') ||
      lowerName.startsWith('tailscale') ||
      lowerName.startsWith('ppp') ||
      lowerName.startsWith('rndis') ||
      lowerName.startsWith('usb') ||
      lowerName == 'dummy0';

  static Future<List<LanInterfaceAddress>> _readSystemInterfaces() async {
    final interfaces = await NetworkInterface.list(
      type: InternetAddressType.IPv4,
      includeLoopback: false,
      includeLinkLocal: false,
    );
    return [
      for (final interface in interfaces)
        for (final address in interface.addresses)
          LanInterfaceAddress(interface.name, address),
    ];
  }

  /// Identify the official anonymous login page or authenticated app shell.
  /// The response body is bounded and never retained. No redirect, no TLS
  /// bypass, no token or authentication request, no connection mutation.
  static Future<bool> _probeDsh(
    Uri candidate, {
    Duration deadline = const Duration(milliseconds: 800),
    int maxBodyBytes = 64 * 1024,
  }) async {
    final client = HttpClient()
      ..connectionTimeout = const Duration(milliseconds: 350)
      ..idleTimeout = const Duration(milliseconds: 800);
    Timer? deadlineTimer;
    try {
      deadlineTimer = Timer(deadline, () => client.close(force: true));
      final request = await client
          .getUrl(candidate)
          .timeout(const Duration(milliseconds: 800));
      request.followRedirects = false;
      request.headers.set(HttpHeaders.acceptHeader, 'text/html,application/xhtml+xml');
      request.headers.set(HttpHeaders.cacheControlHeader, 'no-store');
      final response = await request.close().timeout(const Duration(milliseconds: 800));
      if (response.statusCode != 200 &&
          response.statusCode != 401 &&
          response.statusCode != 403) {
        return false;
      }
      final bytes = <int>[];
      await for (final chunk in response.timeout(deadline)) {
        final room = maxBodyBytes - bytes.length;
        if (room <= 0) break;
        bytes.addAll(chunk.length > room ? chunk.sublist(0, room) : chunk);
        if (bytes.length >= maxBodyBytes) break;
      }
      final body = utf8.decode(bytes, allowMalformed: true).toLowerCase();
      // The official SPA shell embeds the exact product title (its boot
      // marker lives in the JS bundle); anonymous pages add the pairing
      // element. An arbitrary 200 page without these signals is not DSH.
      return body.contains('dsh-device-pairing') ||
          body.contains('__dsh_boot__') ||
          (body.contains('<title>deepseek harness</title>') && body.contains('id="root"'));
    } catch (_) {
      return false;
    } finally {
      deadlineTimer?.cancel();
      client.close(force: true);
    }
  }
}

List<int>? _privateOctets(InternetAddress address) {
  if (address.type != InternetAddressType.IPv4) return null;
  final parts = address.address.split('.');
  if (parts.length != 4) return null;
  final octets = <int>[];
  for (final part in parts) {
    final value = int.tryParse(part);
    if (value == null || value < 0 || value > 255) return null;
    octets.add(value);
  }
  final first = octets[0];
  final second = octets[1];
  if (first == 127 || first == 0 || first >= 224) return null;
  if (first == 169 && second == 254) return null; // link-local
  final private =
      first == 10 ||
      (first == 172 && second >= 16 && second <= 31) ||
      (first == 192 && second == 168);
  return private ? octets : null;
}

int _ipv4Number(String address) {
  var value = 0;
  for (final part in address.split('.')) {
    value = (value << 8) | (int.tryParse(part) ?? 0);
  }
  return value;
}
