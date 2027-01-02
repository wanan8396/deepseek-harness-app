import 'package:flutter/widgets.dart';

import '../access/lite_permissions_page.dart';

/// First-run permissions can only be dismissed after the system-confirmed
/// gates pass and the completion record is saved.
class AccessStepPage extends StatelessWidget {
  const AccessStepPage({super.key, required this.onDone, this.onFinish});

  final VoidCallback onDone;
  final Future<void> Function()? onFinish;

  @override
  Widget build(BuildContext context) => LitePermissionsPage(onDone: onDone, onFinish: onFinish);
}
