# 官方 0.2.3-alpha.4 升级记录

## 发布选择 / Release selection

- 核查时间：2026-12-06。
- 官方新预览版：[dsh-v0.2.3-alpha.4](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.3-alpha.4)，发布于 2026-12-05。npm `alpha` 指向此版本，`latest`/`next` 仍是 `0.2.2-rc.5`。
- 本仓库在 `upgrade-dsh-alpha4` 分支显式适配该预览版；没有把 alpha 称为稳定版或自动替换正在运行的手机引擎。
- 官方 Node 要求为 `^24.22.3 || >=26.13.1`。旧载荷的 `24.22.1` 不满足，新载荷固定使用官方 Linux ARM64 Node `24.22.3`，先校验官方 SHASUMS，再构建。
- Official preview channel only. The rc.5 mainline and installed phone runtime are not silently replaced; this document separates source/CI checks from device acceptance.

## 适配范围 / Scope

1. 新增精确 `runtime/locks/dsh-0.2.3-alpha.4/`，保留旧锁供历史核验；官方 npm JavaScript 不打补丁。
2. 构建输入使用已校验、不可变 APK 内的运行时归档，不归档手机已安装 rootfs 或任何用户 HOME、对话、密钥。
3. Node 与引擎作为受管升级路径更新；Ubuntu/Python、原系统 `baseId`、JNI 和 14 项升级范围按契约核对，不清空用户系统。
4. 核对新版 SessionStore/SessionData、React scope、会话菜单与设置入口；保留 Root 会话删除通道及不重载页面的结算方式。
5. CI 固定 Node `24.22.3`，从精确锁安装发布的官方包，执行真实发布代码的网页桥接契约测试，而非只用旧 DOM 夹具。
6. 指南版本、构建版本名来源和当前运行夹具同步；历史诊断和旧锁不批量改写为新版本。

## 第三方插件 / Third-party plugins

Purge 已按 alpha.4 完成重锚：[插件备份仓库](https://github.com/wanan8396/dsh-plugins-backup/commit/7424ad2204d08453c247bcc9b3d519deb0eb1eb4) 把 83 条补丁在 pristine alpha.4 npm 树上逐条复核，只改移动的锚点与包名映射（#55、#18、#40、#72、#60、#62），并把 #87/#88/#91 登记为上游已解决、预期缺失目标按 surface 显式登记；`check-anchors.mjs` 双面 failures 为空，补丁数仍 83，宿主资格与元数据改为 `0.2.3-alpha.4`。

这只是锚点与构建层验证：仓库更新不会自动替换手机已安装的 rc.5 插件，真实账户、登录、生图与代理流量仍需安装后单独验收。升级顺序应为：先安装 alpha.4 App，再停用并保留旧 Purge 数据，随后安装 `dsh-purge-community-0.2.3-alpha.4.tgz` 并核对其自检结果；不要把旧宿主 `.bak` 覆盖到新宿主上。

旧插件自身的宿主资格警告不等于禁止写入；如果已有配置覆盖自动应用开关，保留 profile 可能在新引擎启动时执行旧操作。因此预览版验证使用新的隔离 HOME，不带入用户现有插件与凭据。真实升级前应逐一确认已启用插件的精确版本要求；插件停用不是删除其数据。

## 验证状态 / Verification status

- 双语指南生成与一致性回归：28 项通过。
- 构建号与 alpha 版本名 dry-run：13 项通过。
- Node `24.22.3` 执行官方安装 hooks，CLI 版本核验通过；SQLite、PTY、koffi、sharp、flock、官方 subprocess、ripgrep、npm 与保留 pnpm 的 ARM64 探针通过。
- Web 回归：65 项通过，0 跳过，包含真实官方 React 19/发布模块契约；发现并修复新版归档菜单附快捷键后删除入口匹配失效，以及官方项目键可达 255 字符但原生上限为 200 的差异。
- 运行时构建与身份校验回归：22 项通过；指南 28 项、构建号 13 项通过。
- 独立逐项比较新旧 rootfs 的 10,966 个非升级路径成员，文件哈希、类型、模式、UID/GID、大小及链接目标全等，无增删；14 路径契约、baseId 与 JNI 元数据全等。
- 完整 Flutter/Android/Release CI 构建：进行中，最终状态以关联 CI 为准。
- 安装后的 Root/PRoot 双路径、真实 WebView 交互及第三方插件功能：未验收，不用旧版本的结果代替。

## 交付边界 / Delivery boundary

源码更新、CI 成功、可安装 APK、覆盖安装、旧 profile 迁移与插件验收是不同结论。任何正式交付须明确实际完成到哪一层，并附精确源码 SHA、Node/依赖锁、运行时哈希和签名检查结果。不安装预览版、不重启手机引擎，除非用户另外要求。
