# System permissions

The DeepSeek harness phone shell runs on this phone only. File, notification and background permissions are completed on first installation. Detectable grants are confirmed by Android system state; manufacturer switches without a public query API require your inspection and explicit confirmation in the app. That flow does not repeat automatically later; to change permissions, use Android system settings. Normal local-engine starts check Root automatically, with no manual control on this page. Recovery mode skips the Root probe and uses PRoot.

## First installation

The first installation shows the system permissions page to complete file, notification and background access:

1. Tap a row's Turn on or View settings action to open the Android system page and allow the corresponding permission there. Some manufacturer background or auto-start switches must also be turned on and confirmed by you in system settings.
2. When you return, the app re-reads detectable system state. For manufacturer switches that Android does not expose through a query API, inspect and enable the switch, then return to the app and explicitly confirm that item. Visiting settings is not the same as enabling a switch and is never recorded as a system grant.
3. You can continue only after all required system grants are detected and any manufacturer items requiring manual confirmation are confirmed. Completion is saved, so later launches do not automatically show this first-run permission flow again.
4. If a permission is turned off, the device changes or you need to adjust it, do not reinstall or clear data to trigger the flow again. Change it in Android system settings, then continue according to the page when you return to the app.

## Files

Storage permission makes the granted phone-file scope available to the local engine, not every app's private data. Consider whether the work needs photos, downloads or documents before granting it. Model tools may modify files within their available access.

Selecting a web attachment differs from exposing phone storage to the engine. To send one file, start with the webpage's attachment action, review the draft, and send it yourself.

## Notifications and background operation

- Allow notifications to see runtime status and the reminders the current product actually supplies. The foreground webpage can still work when system notifications are off.
- Allow background operation, adjust battery optimization if needed, and check the manufacturer's background or auto-start controls.
- Some vendor switches can only be inspected and confirmed by you. A visited or confirmed status is not a system guarantee that the process will stay alive.
- Force-stop, memory pressure and power-saving rules may still end the engine. Reopen the app, inspect the page, and retry if required.

All later changes to notifications, background operation and battery optimization are made in Android system settings, not through a repeating first-run permission flow.

## Automatic Root detection

Each normal local-engine start checks real Android Root once. A verified UID 0 and suitable startup conditions select Root; otherwise the app uses PRoot. Recovery mode skips the Root probe and uses PRoot. The device's Root manager may prompt on the first check. The system-permissions page has no Root grant, disconnect or refresh buttons.

The mode stays fixed while the engine runs. Opening permissions or resuming the app does not trigger another Root probe. The next normal local start checks again. For preserved data, see [Local runtime](03-engine-hosts.md).
