# DeepSeek harness Android · 0.3.0-rc.1

2026-12-13 验证。目标是[官方候选版](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.1)，不是自动跟踪 npm `next` 或 `latest`。从已验证的 alpha.4 手机壳 `814b5231` 延续，保留原有的弹窗、长按定位、工作区菜单和会话删除适配，不混入启动编排或用户配置变更。

## 发布输入

- `@deepseek-ai/dsh@0.3.0-rc.1`、Node `24.22.3` Linux ARM64、锁文件 `runtime/locks/dsh-0.3.0-rc.1/package-lock.json`，SHA-256 `58005facc8664aa345c62afcde295f5380ac638e705e63c755766522924df80a`。
- `python3 runtime/build-official-runtime.py --version` 给出 CI 测试和构建使用的版本。依赖锁、应用指南和运行时的版本须一致。构建步骤见 [runtime](../../runtime/README.official.md)。
- GitHub Actions 手动运行 CI 时打开 `build_apk`，或在 main 的提交消息中带 `[build-apk]`。产物仅为 ARM64 中间壳，不能当作安装包。完整 APK 另行核对提交号、版本号、构建编号、运行时、JNI、对齐和签名证书。不要上传签名材料、手机系统快照或用户数据。

## 独立验证

- 官方 tarball SHA-512 校验及 820 文件比对通过。r20 运行时保留其中 793 个，内容逐字节相同；省略 18 个 TypeScript 文件和 9 个 source map。未给引擎打补丁。
- 本次 ARM64 样本的 rootfs 为 221,607,172 字节，SHA-256 `d61954ee5fc9dc3cb54b907b8e2959b13624ddca1e656bdf4c57348a1732a7a4`。保留原系统 baseId、4 个 JNI 和 14 项受管升级路径，其余 10,966 个系统条目与不可变种子一致。该比对针对 APK 随包系统，不读取手机上的工作区或用户目录。
- 从上述归档重新解包后，SQLite、PTY、koffi、sharp、flock、官方 subprocess、ripgrep、npm 和 pnpm 通过。普通启动、恢复配置启动、用 alpha.4 新建的空白配置启动 RC1，均验证了本地网页、引导对象和脚本资源。每项均使用临时 HOME 和随机回环端口。
- 77 项 Node 网页回归覆盖真实 npm 客户端模块、会话目录、菜单、滑动和设置等。`dsh-client-ui-exec-host` 继续使用原环境行插槽，新增欢迎页选项菜单定位测试。静态检查区分官方布局锚点与手机端自定义滑动退出属性。上述测试不等价于桌面 CDP 或 Android WebView 实机测试。

## 覆盖升级前后

先备份重要数据，停用只兼容旧版或会自动修改引擎的第三方扩展，保留其数据。使用相同包名、相同证书和递增构建号的完整 APK 覆盖安装，不卸载、不清数据。升级提示不兼容时先保留旧环境并排查。旧版 APK 不是完整数据备份。

升级后核对历史对话和工作区、插件兼容性、输入法、长按和菜单、真实 Root/PRoot 启动及电脑连接。使用过远程执行主机的用户请[重新确认执行位置](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.1/docs/persistence-changes/2026-12-07-workspace-root-change-host.zh.md)。未安装测试包前，不将上述实机项目列为通过。
