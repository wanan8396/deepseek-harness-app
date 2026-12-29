# Official DSH 0.4.0-rc.2 upgrade

## Source and exact dependencies

- Baseline: the installed phone shell running official `@deepseek-ai/dsh@0.4.0-rc.1`, including the existing Root/PRoot startup path, phone layout and user-data boundary.
- Target: official `@deepseek-ai/dsh@0.4.0-rc.2`, the current npm `latest`/`next` candidate checked on 2026-12-29. The alpha channel was `0.4.1-alpha.1`; it was not selected.
- Source: [official release](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.2).
- Node: official Linux ARM64/glibc `24.22.3`, archive SHA-256 `6e51a2ada00f0011cc266f65d98922b403d7ad88f809ca2aa615a5fe1ce6e86c`.
- Lock: `runtime/locks/dsh-0.4.0-rc.2/package-lock.json`, SHA-256 `7b4edd1d215aa6a09fedd4212996174e566ba21aa5b20b81dead454e7334b716`, 741 package records including the root. The resolved official host uses Cordis `4.3.0`, Schemastery `3.21.0` and pi-ai `1.12.0`.

## Packaging and data boundaries

The runtime was installed into a fresh private prefix from the committed lock with Linux ARM64 optional dependencies enabled, then assembled over the independently pinned immutable rc.1 system seed. The phone's installed rootfs and user HOME were not build inputs. Official engine JavaScript remains unpatched; no Infinite host patch was applied or reverted.

The runtime manifest is `r20-official-dsh0.4.0-rc.2-node24.22.3-7b4edd1d215a`. The rootfs is `rootfs-arm64-v8a.tar.xz`, 223,105,924 bytes, SHA-256 `fc89122b44a57c2375961dd89e7822fa21889ec80697c92b413873fedb5128ec`. The distribution is `official-unmodified`, with `legacyBridge=false` and `enginePatches=false`, and preserves the original base ID and 14 replacement paths. The four seed JNI libraries remain independently checked.

The phone shell keeps the existing additional 8dp downward offset for bottom-control artwork and label. Touch targets, reserved space and system navigation insets are unchanged. User sessions, credentials, profiles, private dependencies and plugin packages remain outside the engine replacement paths.

## Plugin audit and rc.2 adaptation

The current installed profile was audited without reading or sending account/model data:

| Plugin | Current version | rc.2 result |
|---|---:|---|
| WorkBuddy | `0.0.12-local.channels.1` | Code, build, 70-file check, credential audit and full 218-test suite pass. Its Cordis/Schemastery peer ranges did not name rc.2's `4.3.0`/`3.21.0`, so the isolated source was adapted as `0.0.13-local.rc2.1` with only those peer ranges and matching tests/docs changed. |
| Infinite-gen-n | `2.9.1-local-rc4` | Kept as the installed package for now; its engine range `>=0.2.0-rc.1` admits rc.2. No host patch was applied. |
| Infinite-gen-n candidate | `3.1.9` | SHA-256 `2fdbd6734d25f404dad1c662ed40b04c4c64068c143aa32231b8801cdd5ec1ee`; all publisher-listed JavaScript syntax checks pass. It loads in an isolated rc.2 dependency tree, but it is not silently substituted for the installed custom build. |
| Image Studio | `1.2.0` | Included in isolated rc.2 profile composition and top-level load smoke. |
| Skill Manager | `1.0.0` | Included in isolated rc.2 profile composition and top-level load smoke. |
| Toolchain Manager | `1.1.0` | Included in isolated rc.2 profile composition and top-level load smoke. |
| HY2 Proxy | `1.0.0` | Included in isolated rc.2 profile composition and top-level load smoke. |

Both the current-six-plugin profile and the v3.1.9 candidate profile compose through the official rc.2 CLI, and both WorkBuddy/Infinite main modules import successfully against the official rc.2 dependency tree. `pnpm peers check` run from the plugin-only directory reports missing host peers by design; the actual host peer tree is the official rc.2 prefix, not an empty plugin-only workspace.

## Verification record

- `python3 app/tool/l10n_merge.py --check`: 19 parts, 257 keys.
- `python3 app/tool/guide_sync.py --check`: 26 files checked.
- Runtime and app Python regressions: 22 runtime tests, 56 localization tests, 28 guide tests and 34 tooling tests passed.
- Official web/phone contract suite: 100 tests passed; 124 phone-layout anchors remained present across 8,508 scanned official-prefix files, with only the existing advisory `data-theme` attribute.
- Current WorkBuddy: 218/218 synthetic tests passed; release audit reports 89 files, 2,146,243 bytes and `credentialsIncluded: false`.
- The final GitHub CI result, intermediate shell hash, signed APK hash and real-device acceptance are recorded only after those steps complete. An intermediate shell is not an installable release.

## Acceptance limits

APK installation, normal/recovery Root or PRoot startup, existing-history migration, account login and full Android WebView interaction require separate device acceptance. The build process does not send billable model requests or alter account configuration.

## 中文摘要

本次把手机内置官方运行时从 `0.4.0-rc.1` 升级到已核对的 `0.4.0-rc.2`，保留原有手机壳、额外下移 8dp 布局和用户数据边界。官方锁、Node、rootfs、指南、本地化、网页合同与插件隔离加载已完成回归。WorkBuddy 发现声明的 Cordis/Schemastery 范围没有覆盖 rc.2 实际稳定依赖，已在隔离源码中做最小 peer 适配并生成 `0.0.13-local.rc2.1`；手机现有 `0.0.12-local.channels.1` 不在CI/安装完成前被静默替换。Infinite-gen-n `3.1.9` 只作为已校验候选，继续保留手机当前定制版，且不应用宿主补丁。
