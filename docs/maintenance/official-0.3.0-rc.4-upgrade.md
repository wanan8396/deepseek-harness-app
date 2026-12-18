# Official DSH 0.3.0-rc.4 upgrade

## Version and lock

- Official engine: `@deepseek-ai/dsh@0.3.0-rc.4` (npm `next`; npm `latest` still points to `0.3.0-rc.3`).
- Node: `24.22.3` Linux ARM64 (unchanged).
- Official dependency lock: `runtime/locks/dsh-0.3.0-rc.4/package-lock.json` (SHA-256 `9c43ec5d9f2d199cf579a0f2a543d315ca7bf374ea8b6c627c0f2869ef066f13`).
- Runtime manifest version: `r20-official-dsh0.3.0-rc.4-node24.22.3-9c43ec5d9f2d`; rootfs SHA-256 `9476ebb37cdbc5720358c7dc45c79e0887683fd6beb19f3e4a6ed2311af68e06` (222,692,888 bytes).
- Runtime source: official unmodified npm install from the lock, over the immutable rc2 system seed (same 14 engine upgrade paths, baseId `4e5b05dadfef6bb2a6dbd00872ec8309320b1fc9c12b922d7a50157d6737fc38`). No engine JavaScript is patched by the shell.

## Official changes rc2 -> rc4

- rc3 (2026-12-16): built-in `chat` preset omits the working-directory context line and limits tools to `web_search` / `web_fetch`; Bash tool description becomes optional (one-shot command card fallback); other guide items concern macOS/Windows only.
- rc4 (2026-12-17): version rollover; all 98 dependencies move rc3 -> rc4. Main package docs/code are unchanged; `dsh-tool-bash` and `dsh-client-ui-tool` contain the only functional change (empty description no longer counts as valid).
- No rc4-specific upgrade guide; the latest guide remains `v0.3.0-rc.2`.

## App-side verification

- Repo version locks, guide (`dshVersion`), runtime builder constants, tests and docs updated to `0.3.0-rc.4`.
- Web phone layout regressions (`test_web_*`), portal overlay, settings, swipe, menu and delete tests remain compatible; official client contract tests run against the rc4 npm package.
- Local installable APK is assembled by merging the CI-built shell with the rc4 runtime, aligning and signing with the installed app's AOSP test key; CI produces only the unsigned intermediate shell.

## Unverified / risks

- Flutter/Android runtime behavior on a real device is verified only after installing the new APK; CI checks and local web regressions do not replace device acceptance.
- Plugins installed in the user profile: `dsh-workbuddy-oauth` was updated to `0.0.8-local.chatgpt.4.opencode.1.rc4` (DSH peer ranges include rc4); `dsh-infinite-gen-n` was updated to 2.9.1 with local patches migrated; its engines range `>=0.2.0-rc.1 <0.4.0-0` is accepted by DSH prerelease semantics. Host-patch anchors are expected to match only partially and must be re-applied/reviewed on the new host.
