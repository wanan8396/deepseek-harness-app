import 'dart:async';

import 'package:dsh_app/ui/web/local_session_deletion.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('test/session-deletion');
  const deletion = LocalSessionDeletion(channel: channel);
  const id = 'session-01234567-1234-4321-abcd-0123456789ab';
  late Future<Object?> Function(MethodCall) handler;
  setUp(() {
    handler = (_) async => {'sessionId': id, 'bytes': 42, 'files': 2};
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
      channel,
      (call) => handler(call),
    );
  });
  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, null);
  });

  test('confirmation sends only the id, never a cached project or guest path', () async {
    handler = (call) async {
      expect(call.method, 'deleteSession');
      expect(call.arguments, {'project': '', 'sessionId': id});
      return {'sessionId': id, 'bytes': 42, 'files': 2};
    };
    expect(await deletion.delete(id), {'ok': true, 'sessionId': id, 'bytes': 42, 'files': 2});
  });

  test('a slow native worker remains pending until it acknowledges deletion', () async {
    final reply = Completer<Object?>();
    handler = (_) => reply.future;
    var finished = false;
    final result = deletion.delete(id).then((value) {
      finished = true;
      return value;
    });
    await Future<void>.delayed(Duration.zero);
    expect(finished, isFalse);
    reply.complete({'sessionId': id, 'bytes': 0, 'files': 0});
    expect((await result)['ok'], isTrue);
  });

  test('null and unrelated replies never acknowledge the requested deletion', () async {
    for (final value in [null, {'sessionId': 'other', 'bytes': 42, 'files': 2}]) {
      handler = (_) async => value;
      final result = await deletion.delete(id);
      expect(result['ok'], isFalse);
      expect(result['sessionId'], id);
    }
  });

  for (final entry in {
    'session_access_unavailable': 'Root 文件访问通道',
    'session_runtime_changed': '引擎已停止或切换',
    'runtime_unavailable': '引擎已停止或切换',
    'session_unknown': '未找到这个会话',
    'session_path_unsafe': '路径校验失败',
    'session_ambiguous': '多个同名会话目录',
    'session_delete_incomplete': '尚未完整删除',
    'sessions_unavailable': '会话目录暂不可访问',
    'unexpected_native_error': '删除未完成',
  }.entries) {
    test('${entry.key} has actionable text without exposing native details', () async {
      handler = (_) async => throw PlatformException(code: entry.key, message: '/private/fixture/secret');
      final result = await deletion.delete(id);
      expect(result['ok'], isFalse);
      expect(result['message'], contains(entry.value));
      expect(result.toString(), isNot(contains('/private/fixture/secret')));
    });
  }
}
