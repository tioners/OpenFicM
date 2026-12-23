# OpenFicM 手机本地双 CLI 内核接入

相关提案：[Native 与 Codex 共用 ChatGPT 订阅 Provider](CHATGPT_SUBSCRIPTION_PROVIDER.md)。该方案允许 Native 独立运行，无需安装 CLI；Codex 内核适配细节见 [ChatGPT 订阅接入 Codex 内核设计](CHATGPT_SUBSCRIPTION_CODEX_DESIGN.md)。

> **独立 CLI 缝合实验版：将 Codex / AGY CLI 接入创作助手，主要用于特殊 API 接入需求；非特殊情况不建议使用，日常创作优先使用普通版。** 本次改动仅在 cli-harness-beta 分支，不替代普通版。

核对日期：2026-12-01。本文为开发状态说明，不是已发布公告。

## 目标

创作助手进行内核级重构，引入 Codex 和 Antigravity CLI（AGY）的真实进程及协议接入层，让用户按模型选择助手内核。目标是在 Android 手机上完成全部操作，不依赖电脑、SSH 或远程宿主；为更多 API 接入形式以及要求 Coding CLI 的服务提供原生接入路径。

这不是通过改请求头、伪造 CLI 身份或隐式协议转换实现的兼容。最终是否支持某个服务，还取决于其原生 API 协议、认证方式、接入政策与设备验证。

## 当前实现

- 模型数据库 ID 独立绑定内核，供应商、模型协议与内核分别设置。保留原有内置助手以兼容已有配置。
- 已接入模型行的终端按钮、内核选择和启动探测 UI；缺失的 CLI 运行包明确报错，不静默回退。
- 原生 `HarnessModule.kt` 仅启动 APK 安装目录内的固定 CLI，使用独立 HOME、工作区及进程组。
- Codex 调用真实 `codex app-server --listen stdio://`；AGY 使用官方 headless NDJSON 协议。
- `HarnessMcpServer.kt` 提供带鉴权的回环 Streamable HTTP 工具桥，限定当前作品、工具白名单、请求大小及并发数。
- 作品写入仍走 OpenFicM 的作者审批与业务工具；取消后不执行延迟批准的写入。
- 不自动授权 shell、任意外部 MCP、登录 URL 或数据收集请求。只确认固定作品桥白名单内的一次 MCP 工具调用，实际写入仍由应用审批。
- 已启用的 oh-story Markdown 技能可通过 `activate_skill` 取得完整指导。不要求用已禁用的 shell 读取技能；完整上游 Python/Bash/Node 工作流尚未移植。
- stdout 只解析协议，stderr 只输出有界、脱敏的诊断。收到结束事件即可完成，不等待 HTTP 或进程 EOF。

## 无登录 API 配置

### Codex

独立 CODEX_HOME 下的 `config.toml` 配置模型、供应商和基础地址，使用 `wire_api = "responses"`、`requires_openai_auth = false`、`env_key = "OPENFICM_CODEX_API_KEY"`。只支持 Responses，不把其他协议偷偷转换成 Responses。

移动模型目录从固定官方源码生成，仅调整工具暴露为 direct MCP，并关闭 Code Mode、内建 shell、原生 patch、Web 搜索和内建子代理；保留模型 ID、上下文与上游传输格式元数据。

### AGY

独立 HOME 的 `.gemini/antigravity-cli/settings.json` 设置 `modelProvider: "gemini"`，通过 `GEMINI_API_KEY` 提供 Key，通过 `GOOGLE_GEMINI_BASE_URL` 提供 Gemini 兼容基础地址。不能把 OpenAI Responses 请求地址当作 Gemini 基础地址。

CLI 对版本前缀的实际地址拼接仍需设备/API 实测，不保证所有自定义地址都已验证。

### 密钥与网络

Key 在启动时才从 SecureStore 读取并构造瞬时进程环境，不写配置文件、argv、日志或版本库。两个内核不继承对方的认证变量。

按保存的设置透传 HTTP 代理，并让本地 MCP 绕过代理。CLI 出站与 React Native 网络路径不同；不能把 JS 代理测试视作 CLI 的设备网络验收。未支持的代理形式明确报错。

## Codex Android 构建

- 固定官方源码 `rust-v0.172.0`，commit `3d86e43b075adeba2193ec5c22ac92f55afd82e6`。
- 使用局部 Rust `1.99.1-x86_64-pc-windows-gnu`、Android NDK `27.1.12297006`，目标 `aarch64-linux-android` / API 28 / Bionic PIE / 16 KiB LOAD 对齐。
- `scripts/build-codex-android.ps1` 负责源码补丁校验、交叉编译、SHA-512 校验及运行包 staging。
- `android/harness/codex-android.patch` 不升级外部依赖：移除不被 CLI 依赖的独立 V8 host 实验工作区；Android HTTP 使用 rustls，保留 HTTP2 等其他默认能力；仅 Windows 使用的 MXC SDK 改为 Windows 构建依赖，保留开发测试依赖。
- Windows host 使用薄 Rust 原生 wrapper 指定 NDK `llvm-dlltool` 和 Rust 自带 LLD，避免 cmd.exe 的长命令行限制与旧 GNU 链接器生成程序的访问异常；Android rustc 参数不改。
- 二进制和生成的模型目录均进入 gitignore，不能用普通 Linux glibc/musl 包冒充 Android 内核。

Codex 的完整官方 CLI 已于本次构建成功：384,298,528 字节，SHA-512 `6e459642ca0cebfcf9f8395b1e090c559ca5da53f8e5f8e05f00b5aa170c0b48df72d8f396e0a06b1e44ef70278992179975cf5b8bb54c4e13563956ae35028d`；已 stage。动态依赖仅 `libdl.so`、`libm.so`、`libc.so`，Bionic 解释器与 16 KiB 对齐检查通过。此 dev-small 构建未优化，运行包体积较大。

AGY 官方 Android 二进制 `1.5.21` 已验证并 stage。2026-12-02 独立 CLI 实验版双内核 APK 已构建成功，应用 ID 为 `com.openfic.mobile.beta.cli.harnesspreview`。双内核、模型目录、许可证、16 KiB 对齐、native 提取、版本/名称/入口类与 apksigner v2 验证通过。旧的 `OpenFicM-AGY-local-preview-20261201.apk` 只有 AGY，不是当前候选版本。手机端启动/API 验收仍未完成。

## 测试

```sh
node scripts/test-codex-catalog.mjs
node scripts/test-harness-config.mjs
node scripts/test-harness-runtime.mjs
node scripts/test-harness-workspace.mjs
node scripts/test-agy-protocol.mjs
node scripts/test-llm-streams.mjs
npm run type-check
```

- 88 项 Node 配置、协议、工作区、运行时与独立版本回归测试通过。
- 12 项实际 Kotlin MCP 类 JVM HTTP smoke tests 通过。
- 真实 Windows Codex CLI 回环集成测试通过：两次 Responses 请求、一次 CLI→MCP→工具回传、不等待 HTTP EOF。
- TypeScript 类型检查和之前的 Android Kotlin 编译通过。
- 没有已连接 Android 设备；上述不是手机端到端验证，也不是实际供应商验收。

APK 验证：`node scripts/inspect-harness-apk.mjs <APK> --require-both --require-experimental`，同时核验独立包名、版本、实验版名称、入口类及 Codex 许可通知。公开双内核安装包必须同时具备真实二进制、目录 hash、Android ELF 与安装提取检查，缺任一项不能算完成。

## AGY 再分发与发布状态

2026-12-01 读取的官方 AGY README 指向 Google Antigravity 条款；其条款同时适用 Google 通用条款。公开仓库元数据没有声明开源许可证，不能据此认定其二进制可以随第三方 APK 再分发。通用条款的软件部分限制复制、修改及分发，并说明明确的开源许可可覆盖相关条款；目前没有找到 AGY 二进制的此类授权。

因此当前 staging 只允许 `--personal-test`，未经明确再分发授权，不把含 AGY 二进制的 APK 上传到公开 GitHub Release。可继续公开项目自己的适配代码；公开运行包方案须先取得授权，或经用户同意改为由用户在手机本地从官方来源安装运行时。

GitHub 项目发布权限已确认可用。适配源码通过独立 cli-harness-beta 分支维护，不改动 main。公开双内核 APK 仍受 AGY 再分发授权未确认限制。本地候选版本已提升为 `0.18.0-cli-beta.1`（Android versionCode 2），本次仅公开源码预览、未公开 APK；发布说明草稿单列在 `DUAL_KERNEL_BETA_RELEASE_DRAFT.md`，不叙述特定服务商故障。

实验分支基础应用 ID 为 `com.openfic.mobile.beta.cli`，本地预览为 `com.openfic.mobile.beta.cli.harnesspreview`；Java namespace 与入口类保持原值。所有构建类型均不覆盖普通版，可并排安装。两版数据隔离，迁移测试作品请用导出/导入，不要卸载原应用。

## 官方参考

- Codex 供应商与 app-server：`https://developers.openai.com/codex/config-advanced/`、`https://developers.openai.com/codex/app-server/`
- AGY 安装/API Key：`https://antigravity.google/docs/install.md`
- AGY headless：`https://antigravity.google/docs/cli/headless.md`
- AGY 官方仓库：`https://github.com/google-antigravity/antigravity-cli`
- AGY 条款：`https://antigravity.google/terms`
- Google 通用条款：`https://policies.google.com/terms?hl=en`
- Android 可写目录执行限制：`https://developer.android.com/about/versions/10/behavior-changes-10#execute-permission`
