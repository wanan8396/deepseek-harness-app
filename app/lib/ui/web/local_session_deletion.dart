import 'package:flutter/services.dart';

/// Pathless App-only bridge. Native code resolves the active profile and project
/// on its worker, using the running Root service when it owns the session files.
class LocalSessionDeletion {
  const LocalSessionDeletion({MethodChannel? channel}) : _channel = channel ?? const MethodChannel('dsh/runtime');
  final MethodChannel _channel;

  Future<Map<String, Object?>> delete(String sessionId) async {
    try {
      final removed = await _channel.invokeMapMethod<Object?, Object?>('deleteSession', {
        'project': '',
        'sessionId': sessionId,
      });
      if (removed != null && removed['sessionId'] == sessionId) {
        return {'ok': true, 'sessionId': sessionId, 'bytes': removed['bytes'], 'files': removed['files']};
      }
      return _failure(sessionId, 'session_delete_failed');
    } on PlatformException catch (error) {
      // Do not send native exception messages or filesystem paths to the page.
      return _failure(sessionId, error.code);
    } catch (_) {
      return _failure(sessionId, 'session_delete_failed');
    }
  }

  static Map<String, Object?> _failure(String sessionId, String code) => {
    'ok': false,
    'sessionId': sessionId,
    'message': switch (code) {
      'session_access_unavailable' => '本机 Root 文件访问通道已断开，请重启本机引擎后重试。',
      'session_runtime_changed' || 'runtime_unavailable' => '本机引擎已停止或切换，请重新打开会话列表后重试。',
      'session_unknown' || 'session_project_unknown' => '当前运行环境未找到这个会话，请刷新列表确认。',
      'session_delete_incomplete' => '会话目录尚未完整删除，请稍后重试。',
      'session_ambiguous' => '发现多个同名会话目录，请检查本机诊断后再操作。',
      'session_path_unsafe' || 'session_project_invalid' || 'session_id_invalid' || 'session_invalid_request' =>
        '会话路径校验失败，请重新打开该会话的菜单。',
      'sessions_unavailable' => '当前运行环境的会话目录暂不可访问，请重启本机引擎后重试。',
      _ => '删除未完成，请稍后重试；持续失败时请查看本机诊断。',
    },
  };
}
