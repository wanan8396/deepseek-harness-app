import '../../runtime/runtime_bridge.dart';
import 'local_settings_document.dart';

/// Persistent preview identity is a local profile, never a credential or a
/// runtime generation. Computer pages and unrelated origins cannot opt in.
String? localHistoryPreviewScope({
  required RuntimeStatus runtime,
  required Uri launchUrl,
  required Uri? documentUrl,
  required bool dshWeb,
  required bool computerWeb,
}) {
  if (!dshWeb ||
      computerWeb ||
      documentUrl == null ||
      runtime.token == null ||
      runtime.token!.isEmpty ||
      launchUrl.queryParameters['token'] != runtime.token ||
      !LocalSettingsDocuments.sameOrigin(launchUrl, documentUrl) ||
      !LocalSettingsDocuments.canRead(runtime, documentUrl)) {
    return null;
  }
  return runtime.inSafeMode ? 'safe:dsh-app-safe' : 'normal:web';
}
