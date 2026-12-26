# Official DSH 0.4.0-rc.1 upgrade

## Source and exact dependencies

- Baseline: official `0.4.0-alpha.2`, retaining the phone shell's Root cleanup, model prewarming, selectable-card overlay ownership, read-only configuration viewer and private dependency layout.
- Target: official `@deepseek-ai/dsh@0.4.0-rc.1`, the first release candidate, not a stable release. When the upgrade channels were checked on 2026-12-27, npm `next` was `0.4.0-rc.1`, `alpha` was `0.4.0-alpha.3`, and `latest` was `0.3.0-rc.5`.
- Source: [official release](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.1).
- Node remains the verified official Linux ARM64/glibc `24.22.3` distribution.
- New lock: `runtime/locks/dsh-0.4.0-rc.1/package-lock.json`, SHA-256 `1f4b67227ec4611f666768febb5f931379cba37835cbd8c60cf094cb86580a77`, independently verified with `sha256sum` on this checkout. It has 741 package records including the root; all 382 DSH-package records use `0.4.0-rc.1`; Cordis is `4.3.0` and Schemastery is `3.21.0`; verify the count and versions from the checked-in lock. Historical locks are unchanged.
- Check third-party peer ranges against the actual resolved versions. Cordis `4.3.0` and Schemastery `3.21.0` are stable versions, unlike the preceding alpha dependencies; an old alpha-only compatibility check does not establish compatibility with this tree.

## Upstream changes relevant to this shell

- Upstream optimizes long-conversation typing, loading, sidebar interaction and the scope of transcript restyling.
- When the summary uses the same route, context compaction inherits the session's reasoning effort to avoid invalidating the prompt cache solely because the summary used a different effort.
- The LLM `MessageSourceMap` declaration is exposed at `/types`.
- Chat's message column now resets the inherited content-width variables to limit restyling. Custom transcript renderers must use the column width or the documented bubble-width fallback rather than assuming those variables are inherited everywhere.
- Full-text search, auxiliary model selection and multiple-directory support already existed in `0.4.0-alpha.2`; do not count them as cumulative `rc.1` additions.

## Packaging and data boundaries

The runtime is installed into a fresh private prefix using the exact committed lock, including Linux ARM64 optional packages and native install hooks. It is then assembled over the same independently pinned immutable system seed used by the preceding official build. The currently running phone rootfs and user profile are not build inputs. Official engine JavaScript is not patched by this repository.

The existing 14 engine replacement paths, system base identity, Ubuntu/Python system bytes and four JNI libraries remain the build contract. The rootfs asset remains `rootfs-arm64-v8a.tar.xz`; this upgrade does not change the installer archive format. User sessions, credentials, profiles, private dependencies and plugin packages remain outside those replacement paths. The phone shell keeps its additional 8dp downward offset for bottom-control artwork and label; touch targets, reserved space and system navigation insets do not move.

Third-party plugins are not bundled into the APK. Audit each currently used plugin separately against the actual `rc.1` runtime; do not claim compatibility before that check, and do not silently replace an installed plugin or apply an old host patch to the new official package tree.

## Verification record

- Lock contents have been checked in the working tree: 741 package records including the root; 382 `@deepseek-ai/dsh*` records all at `0.4.0-rc.1`; Cordis `4.3.0` and Schemastery `3.21.0`. `sha256sum runtime/locks/dsh-0.4.0-rc.1/package-lock.json` returns `1f4b67227ec4611f666768febb5f931379cba37835cbd8c60cf094cb86580a77`.
- The real Linux ARM64 `rc.1` prefix installs from that lock with native install hooks enabled, and its CLI reports `0.4.0-rc.1`.
- Local runtime/tooling/localization/guide regressions: 140 passed. All 100 CI-listed web tests pass against the pristine `rc.1` prefix; all 124 phone-layout anchors remain present (8,506 scanned source files, only the existing advisory `data-theme` attribute). The exact-version test assertion changed to `rc.1`; phone CSS/JS, Flutter layout and touch targets are unchanged.
- The independent archive audit verifies 10,966 unchanged system entries outside the 14 replacement paths, all 18,551 retained npm entries and 920 CLI files against the official prefix, unchanged base identity and all four seed JNI libraries. The new rootfs is 223,100,796 bytes, SHA-256 `0b81105f1c5f03c32fbc9127c7718fce763f593a471d0ecd72a2ad22dcde9e91`; the distribution is `official-unmodified`, without legacy bridge or engine patches.
- Empty-HOME prefix smoke: all 10 native/version tests pass (SQLite FTS5, koffi, sharp, file-lock contention, ripgrep, real subprocess, PTY, CLI imports and tool versions). The official Web launch passes unauthenticated `401`, token exchange `303`, authenticated HTML `200` with boot data, and nonempty JS/CSS `200`. Only its own test process group is stopped; actual shipped-archive execution and device acceptance are separate checks.
- Repeating those 10 native/version checks and the full authenticated Web flow on the actual pruned archive's extracted `opt/node`, `opt/dsh` and pnpm also passes. Both empty-HOME servers exit cleanly and leave no test listener or process group. The native ownership-repair C++ regression passes on an isolated fixture tree.
- Re-reading the live profile finds WorkBuddy `0.0.11-local.freecode.2`, newer than the initial `0.0.9` snapshot; preserve this current package and FreeCode, rather than downgrading it. All 37 archived files match the installed package. Real `rc.1` peer admission, schema and isolated loading pass; all 216 plugin tests pass after adding only `rc.1` to the isolated test's historical version allowlist. No functional patch, peer-range change or reinstall is needed. Its public repository head/newer release could not be confirmed, so this is a compatibility result, not a claim that no newer upstream version exists.
- CI results and final APK hashes must be recorded separately with the delivery evidence once those checks finish. An intermediate CI shell alone is not an installable release.

## Acceptance limits

APK installation, normal/recovery Root or PRoot startup, existing-history migrations, account login and full Android WebView interaction require separate device acceptance. The build process does not install the APK, restart the current engine, modify account configuration or send billable model requests. Existing successful device tests do not substitute for testing this new version.

## 中文摘要

本次将内置官方运行时从 `0.4.0-alpha.2` 升级到首个候选版 `0.4.0-rc.1`，保留现有手机壳修复、额外 8dp 底栏布局和用户数据边界。精确依赖锁与官方原生安装已验证，140 项本地回归、100 项网页测试、124 个手机锚点及独立载荷审计通过；GitHub 编译、最终签名和手机实际升级验收单独记录。全文搜索、辅助模型和多目录在 alpha.2 已具备，不列为 rc.1 新增；插件单独审计，不将旧版可用视为新版兼容，不以修改版本字符串代替实际升级。
