# Official DSH 0.4.0-alpha.1 upgrade

## Version and lock

- Official engine: `@deepseek-ai/dsh@0.4.0-alpha.1` (npm `alpha` dist-tag; npm `latest` still points to `0.3.0-rc.4` and `next` to `0.3.0-rc.5`. The repo pins the exact preview version, not a channel).
- Node: `24.22.3` (unchanged).
- Official dependency lock: `runtime/locks/dsh-0.4.0-alpha.1/package-lock.json` (SHA-256 `58f38a8716135a7f0bab9cfae0cf70cdb2ace15435d8e455efcaee31cf19ad14`, 663 packages). The rc4 lock is kept as a historical input.
- Runtime source: official unmodified npm install from the lock. No engine JavaScript is patched by the shell.
- Runtime manifest / rootfs build is NOT included in this commit; assembly happens in the local build pipeline from this lock.

## Official changes rc4 -> 0.4.0-alpha.1 (from `docs/upgrade-guide/v0.4.0-alpha.1`)

- Workspace storage domain v3: a workspace owns an environment listing its directories instead of naming one directory; `Workspace.path` / `Workspace.status()` removed; earlier releases refuse the rewritten file.
- Workspaces identified by `workspaceId` in schedules and webhook requests (`schedule` domain v3); directories no longer place new Sessions in a workspace.
- Workspace follow stream and UI faces carry environments (new baseline/increment stream parts, fourth directory-picker slot, Edit workspace dialog replaces rename).
- Cordis associated service keys use `:` instead of `.` (`remote:<ns>`, `connection:authentication`, `uiSession:sessionStatus`); dotted property access unchanged; silent `.` compatibility to be removed later.
- `ctx.on()` / `ctx.once()` require an `EventOptions` object (no boolean `prepend` shorthand).
- `agentCarrier(agent)` replaced by `scopeTarget(agent, agent)`; `parentAgentOptionsForDelegation` removed from subagent package.
- Auxiliary model settings replace title/Timeline overrides and the two paid translation providers.
- `JobRegistry.detach()` must be implemented by external `@deepseek-ai/dsh-jobs` consumers; new `'detached'` JobEvent variant.
- `ui-sidebar-documentpreview` `newFilePreview` removed: code previews always open in the read-only CodeMirror viewer.
- pi-ai 1.11.0 catalog: 57 chat model entries removed, 30 capacities lowered, one reasoning level dropped on two models.

## App-side changes

- Version references updated to `0.4.0-alpha.1` across: `runtime/build-official-runtime.py` (`OFFICIAL_VERSION`), `runtime/README.official.md`, `README*.md`, `PROJECT.md`, `CONTRIBUTING*.md`, `DEPENDENCIES.md`, `docs/local-web*.md`, `docs/guide/README.md`, `docs/guide/{zh,en}/08-plugins.md`, `app/tool/guide_sync.py` (`OFFICIAL_PACKAGE`), `app/assets/skills/dsh-app-guide/*`, tooling/test fixtures and `app/test` fixtures. Historical locks and maintenance docs untouched.
- `tooling/test_web_official_contract.mjs`: in 0.4.0-alpha.1 `conversation.hero.options` moved from `dsh-client-ui-exec-host` into `dsh-client-ui-conversation` (the environment row slot stays in exec-host). The contract test now asserts each slot against its actual module. No phone CSS/JS anchors needed changes: `tooling/check_phone_anchors.py` reports all 123 anchors present (one advisory, `data-theme` attribute watched-only, as before).
- Guide regenerated via `python3 app/tool/guide_sync.py` (26 files); `l10n_merge.py --check` passes.

## Verification (CI-equivalent, local)

- `python3 app/tool/guide_sync.py --check` / `l10n_merge.py --check`: OK.
- Official package staged from the new lock (`npm ci --ignore-scripts --no-audit --no-fund`, npmjs registry): OK.
- `tooling/check_phone_anchors.py` against the 0.4.0-alpha.1 tree: 123 anchors present, exit 0.
- `node --test` on all 9 `tooling/test_web_*.mjs` suites from the CI workflow (jsdom 27.4.0): 100 tests, 0 failures.
- `python3 -m unittest`: tooling 34 OK, runtime/tests 22 OK, app/tool l10n 56 OK, guide_sync 28 OK.

## Unverified / risks

- Flutter `flutter test`/`flutter analyze` and Android JVM tests were not run locally (no Flutter SDK in this environment); CI runs them on push.
- Workspace storage domain v3 is a one-way migration for user profiles: a profile written by 0.4.0-alpha.1 cannot be read by rc4-and-earlier engines. Local profile backup/restore flows should be re-tested on a real device.
- Third-party plugins: in the same round, `dsh-infinite-gen-n` 2.9.1 had its host-patch anchors re-anchored to 0.4.0-alpha.1 (`82e8ea4`) and `dsh-workbuddy-oauth` dropped its DSH peer version pins (`6514bcb`). Both were checked on an isolated official 0.4.0-alpha.1 host (boot, plugin routes, `armor`/`armor-n2` presets, host-patch apply/revert); real-device behavior still depends on reinstalling the updated plugin packages.
- Device acceptance (real APK install, Root/PRoot startup, web login) is verified only after the new runtime is assembled and installed; this commit ships no binaries.
