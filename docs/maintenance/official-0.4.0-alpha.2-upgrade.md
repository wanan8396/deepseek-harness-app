# Official DSH 0.4.0-alpha.2 upgrade

## Source and exact dependencies

- Baseline: official `0.4.0-alpha.1`, with the phone shell's existing Root cleanup, model prewarming and background API authentication fixes retained.
- Target: official preview `@deepseek-ai/dsh@0.4.0-alpha.2`, not the npm `latest` channel. The official `alpha` tag pointed here when checked on 2026-12-26; `latest` and `next` pointed to `0.3.0-rc.5`.
- Source: [official release](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-alpha.2) and [versioned upgrade guides](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.4.0-alpha.2/docs/upgrade-guide/v0.4.0-alpha.2).
- Node remains the verified official Linux ARM64/glibc `24.22.3` distribution.
- New lock: `runtime/locks/dsh-0.4.0-alpha.2/package-lock.json`, SHA-256 `45509edeeaf03fecca398e1cf3d9e8778265c675a5f4fdd86991155a556fad09`. It has 741 package records including the root; all 382 DSH package records use `0.4.0-alpha.2`. Historical locks are unchanged.
- The new dependency tree includes Cordis `4.2.2-alpha.4` and Schemastery `3.20.2-alpha.4`. Third-party peer ranges must explicitly accept these prereleases; accepting only stable `4.x` or `3.x` does not establish compatibility.

## Upstream changes relevant to this shell

- Session full-text search covers titles, messages, thinking and tool calls.
- Long-conversation scrolling, typing, streaming and switching are more responsive.
- Context compaction happens later, generates the summary directly and preserves tool results.
- Forked subagents retain the current turn's context; image resizing preserves quality under low pixel budgets.
- Agent creation, Forge service domains, PTC execution modes and workspace stop requests have migration requirements. The shell must not assume an old internal API signature.
- Official UI improvements do not establish shorter provider inference latency or disable third-party output buffering.

## Packaging and data boundaries

The runtime is installed into a fresh private prefix using the exact committed lock, including Linux ARM64 optional packages and native install hooks. It is then assembled over the same independently pinned immutable system seed used by the preceding official build. The currently running phone rootfs and user profile are not build inputs. Official engine JavaScript is not patched by this repository.

The existing 14 engine replacement paths, system base identity, Ubuntu/Python system bytes and four JNI libraries remain the build contract. The rootfs asset remains `rootfs-arm64-v8a.tar.xz`; this upgrade does not change the installer archive format. User sessions, credentials, profiles, private dependencies and plugin packages remain outside those replacement paths.

Third-party plugins are not bundled into the APK. Their compatibility checks and any separately packaged updates are distinct from the phone shell build. Do not silently replace an installed plugin or apply an old host patch to the new official package tree.

## Verification record

- Python runtime tests (22), tooling tests (34), localization tests (56) and guide-sync tests (28) pass against this source. The generated guide reports `0.4.0-alpha.2`.
- The isolated native ownership-repair fixture passes; it does not operate on the real rootfs.
- Published package installation completes on real Linux ARM64 with native install hooks enabled.
- The actual official prefix passes SQLite FTS5, PTY, koffi, sharp, competing flock, ripgrep, subprocess and CLI-import checks.
- The empty-HOME web smoke returns unauthenticated `401`, token-exchange `303` with a cookie, authenticated HTML `200` with `__DSH_BOOT__`, and JavaScript/CSS `200`. Only the smoke process is stopped; no model request is sent.
- All 123 phone-layout anchors remain present (8488 published source files scanned); the watched-only `data-theme` advisory is unchanged.
- All 100 tests from the nine CI web-test files pass with zero skips against the actual alpha.2 prefix.
- CI results and final APK hashes are recorded separately with the delivery evidence once those checks complete. An intermediate CI shell alone is not an installable release.

## Acceptance limits

APK installation, normal/recovery Root or PRoot startup, existing-history migrations, account login and full Android WebView interaction require separate device acceptance. The build process does not install the APK, restart the current engine, modify account configuration or send billable model requests. Existing successful device tests do not substitute for testing this new version.

## 中文摘要

本次将内置官方运行时从 `0.4.0-alpha.1` 升级到精确锁定的 `0.4.0-alpha.2`，保留现有手机壳修复与用户数据边界。新增全文搜索及长会话流畅度优化来自官方；插件单独审计，不将旧版可用视为新版兼容。测试、GitHub 编译、独立运行时组装、最终签名校验和手机安装验收分别记录，不以修改版本字符串代替实际升级。
