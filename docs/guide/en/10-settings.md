# Settings and user guide

There are two settings surfaces: Android system settings changes file, notification and background permissions; the Open sidebar button at the webpage's top left leads to the current engine's official web settings. They do not manage the same data.

## System permission settings

File, notification and background permissions are completed with system confirmation on first installation. Completion is saved, so the flow does not repeat automatically later. To change them, use Android system settings and continue according to the page when you return to the app. Normal local startup checks Root automatically; recovery skips the probe and uses PRoot. There is no Root switch; see [System permissions](04-permissions.md).

The phone shell has no computer connection or connection management page; see [Local webpage only](05-web.md).

## Official web settings

Tap the Open sidebar button at the top left and use the webpage's account menu or Settings entry. It normally offers General, Models, Account, Built-in plugins and Agent presets; the actual set depends on engine version and plugins.

- Sign-in and model services: [Sign-in and models](02-models.md).
- Plugin management and configuration: [Official web plugins](08-plugins.md).
- Theme, language and web display: [Appearance](09-appearance.md).
- Automation is managed through the webpage's task entry: [Automation tasks](12-automation.md).

Engine or conversation permissions govern official tools' files and commands. Android storage, notifications and Root are separate phone-system permissions.

## Local configuration document

Once the local runtime is running, opening the configuration file from the official General settings opens the shell's read-only document view. Normal mode reads the current phone profile; recovery mode reads its isolated recovery profile, with the source shown in the view.

The view does not edit, copy or export configuration, and does not return its contents to webpage scripts. Backgrounding the app or replacing the runtime closes the old view; reopen it from the current local settings.

## Check versions and results

The [index](../README.md) identifies the supported version from the bundled runtime's `dshVersion`. An old app-project version field does not replace it. After saving, verify the page's actual read-back. Re-read after disconnection or an unknown result instead of assuming the change took effect.

A compatible ordinary upgrade is not reset and does not retain only the home directory; see [Local runtime](03-engine-hosts.md). This guide does not direct you to old native chat, remote-terminal or phone-autocontrol settings.
