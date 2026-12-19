import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'host_ref.dart';

/// Native integrations belong only to the phone's official Web service.
class ActiveHostController extends Notifier<HostRef> {
  @override
  HostRef build() => HostRef.local;
}

final activeHostProvider = NotifierProvider<ActiveHostController, HostRef>(ActiveHostController.new);

/// The current page's conversation, held in memory only. A cold start is new chat.
class CurrentSessionController extends Notifier<String?> {
  /// Every explicit choice counts, including selecting the already-null new chat.
  int _selectionRevision = 0;
  int get selectionRevision => _selectionRevision;

  @override
  String? build() => null;

  void select(String? sessionId) {
    _selectionRevision++;
    state = sessionId;
  }
}

final currentSessionProvider = NotifierProvider<CurrentSessionController, String?>(CurrentSessionController.new);
