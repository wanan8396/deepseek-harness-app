# Official DSH 0.4.1-alpha.1 upgrade

## Source and exact dependencies

- Baseline: the installed phone shell running official `@deepseek-ai/dsh@0.4.0-rc.2`, including the existing Root/PRoot startup path, phone layout and user-data boundary.
- Target: official `@deepseek-ai/dsh@0.4.1-alpha.1`, the newest npm publication at the time of this upgrade. It is on the `alpha` channel, not `latest`/`next`; `latest` and `next` both remained `0.4.0-rc.2`.
- Source: [official release](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.1-alpha.1), marked prerelease by upstream.
- Node: official Linux ARM64/glibc `24.22.3`, archive SHA-256 `6e51a2ada00f0011cc266f65d98922b403d7ad88f809ca2aa615a5fe1ce6e86c`.
- Lock: `runtime/locks/dsh-0.4.1-alpha.1/package-lock.json`, SHA-256 `946ceffebe61585f67263816398652cd6d33e64314ca65c2da6cd8c8d174bf5c`, 744 package records including the root. The resolved host uses Cordis `4.3.1-alpha.1`, Schemastery `3.21.1-alpha.1` and pi-ai `1.12.0`.

## Upstream changes relevant to this shell

- Cordis lifecycle and composition APIs changed: `ctx.use()` replaces `ctx.plugin()`, lifecycle moves to `id` / `isLive` / `isReady` / `isDisposed`, and `FiberError` replaces `CordisError`.
- `deepseekAccount`, `ctx.agentPresets.select()`, `FsWriteOptions`, and SSH protocol 4 have migration notes. Third-party plugins must be checked against these APIs, not only against a version string.
- The release also changes automatic review, session-mode presentation, Markdown typography and Computer Use per-preset behavior; the phone shell's official-web layout was re-tested against the new client assets.

## Packaging and data boundaries

The runtime was installed into a fresh private prefix from the committed lock with Linux ARM64 optional dependencies enabled, then assembled over the independently pinned immutable rc.2 system seed. The phone's installed rootfs and user HOME were not build inputs. Official engine JavaScript remains unpatched; no Infinite host patch was applied or reverted.

The runtime manifest is `r20-official-dsh0.4.1-alpha.1-node24.22.3-946ceffebe61`. The rootfs is `rootfs-arm64-v8a.tar.xz`, 223,266,012 bytes, SHA-256 `b1b170ddae7f35458c531abf9ccf21ce351ace474afdab720c6a6a90558814a5`. The distribution is `official-unmodified`, with `legacyBridge=false` and `enginePatches=false`, and preserves the original base ID and 14 replacement paths. The four seed JNI libraries remain independently checked. The build report verifies 956 official CLI file hashes against the installed prefix.

The phone shell keeps the existing additional 8dp downward offset for bottom-control artwork and label. Touch targets, reserved space and system navigation insets are unchanged. User sessions, credentials, profiles, private dependencies and plugin packages remain outside the engine replacement paths.

## Plugin audit

| Plugin | Version after audit | Result |
|---|---:|---|
| WorkBuddy | `0.0.14-local.alpha1.1` | Peer ranges extended with `~4.3.1-alpha.1` / `~3.21.1-alpha.1` for the alpha host; full 218 synthetic tests and release audit pass. |
| Infinite-gen-n | `2.9.1` | Top-level import and official compatibility evaluation pass against the alpha prefix; no host patch was applied. |
| HY2 Proxy | `1.0.0` | Isolated profile composition and load smoke. |
| Image Studio | `1.2.0` | Isolated profile composition and load smoke. |
| Skill Manager | `1.0.0` | Isolated profile composition and load smoke. |
| Toolchain Manager | `1.1.0` | Isolated profile composition and load smoke. |

All six manifests returned no compatibility issue from the official `0.4.1-alpha.1` evaluator, and all six composed in an isolated profile. WorkBuddy's release archive is 27 files with SHA-256 `0a1d6d97146c4f5a11e643d86629a554e0727ea8a987f6270c6d4b9c66522a28`; its audit reports 89 files, 2,147,004 bytes and `credentialsIncluded: false`. No plugin was silently replaced in the phone profile during build.

## Verification record

- `python3 app/tool/l10n_merge.py --check`: 19 parts, 257 keys.
- `python3 app/tool/guide_sync.py --check`: 26 files checked.
- Runtime and app Python regressions: 22 runtime tests, 56 localization tests, 28 guide tests and 34 tooling tests passed.
- Official web/phone contract suite against the pristine alpha prefix: 100 tests passed. All 124 phone-layout anchors remained present across 8,522 scanned files, with only the existing advisory `data-theme` attribute.
- WorkBuddy: 218/218 synthetic tests passed; release audit reports 89 files, 2,147,004 bytes and `credentialsIncluded: false`.
- Direct module import of WorkBuddy and Infinite-gen-n against the alpha dependency tree passed; all six plugin manifests passed the official compatibility evaluator.
- GitHub CI result, intermediate shell hash, signed APK hash and real-device acceptance are recorded only after those steps complete. An intermediate shell is not an installable release.

## Acceptance limits

APK installation, normal/recovery Root or PRoot startup, existing-history migration, account login and full Android WebView interaction require separate device acceptance. The build process does not send billable model requests or alter account configuration.

## 中文摘要

本次把手机内置官方运行时从 `0.4.0-rc.2` 升级到 npm 最新发布的 `0.4.1-alpha.1`（alpha 通道，非 latest 稳定版），保留原有手机壳、额外下移 8dp 布局和用户数据边界。精确锁、官方 Node、rootfs、指南、本地化、网页合同与六插件隔离准入已完成回归。0.4.1-alpha.1 带有 Cordis 生命周期等迁移项，WorkBuddy 已适配为 `0.0.14-local.alpha1.1` 并完成 218 项合成测试；手机当前插件和账号文件在构建阶段未被改动。GitHub CI、同证 APK 和真机覆盖安装验收单独记录。
