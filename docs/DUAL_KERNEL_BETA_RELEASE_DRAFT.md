# OpenFicM 0.18.0-cli-beta.1 — CLI 缝合实验版（独立版本）

> **本版本将 Codex / AGY CLI 接入创作助手，主要用于特殊 API 接入需求。非特殊情况不建议使用，日常创作优先使用普通版。**
>
> **不替代普通版，不覆盖原安装。** 使用独立分支、版本号及应用 ID，作品和设置互不共享。安装前请用应用的导出/导入功能迁移需要测试的作品，不要卸载普通版。

> **GitHub 本次公开范围为源码预览，暂不提供 APK。** 公告正文见 releases/0.18.0-cli-beta.1.md；以下保留本地双内核 APK 的构建验证记录。

## 更新说明

这是独立的 CLI 缝合实验版，对创作助手进行了大幅重构，引入 **Codex 与 Antigravity CLI（AGY）作为创作助手功能内核**，支持按模型选择内核。

这一调整为后续兼容更多不同形式的 API 接入打下基础，让只支持 Coding CLI 调用、且符合对应内核原生协议与接入规则的 API，也能在 OpenFicM 中获得接入路径。它不是通用协议转换器，不保证所有 API 都兼容。

- **手机本地运行**：CLI 子进程在手机上执行，不要求连接电脑或远程服务器。
- **按模型选择内核**：Codex 使用 Responses；AGY 使用 Gemini 兼容接口。保留原有助手内核选项，不会静默转换协议或回退。
- **保留作品工作流**：章节、角色、世界书及作品工具通过本地 MCP 桥接，作品写入仍须应用内授权。
- **创作技能**：接入已安装且启用的 oh-story Markdown 技能指导，尚未移植完整 Python/Bash/Node 工作流。
- **API Key 接入**：密钥仅在启动时进入瞬时进程环境，不嵌入会员登录流程。
- **醒目的实验版提示**：桌面名称、助手页与模型/供应商设置均标注实验性质。

## 独立版本信息

- 分支：cli-harness-beta。
- 版本：0.18.0-cli-beta.1；Android versionCode：2。
- CLI 基础应用 ID：com.openfic.mobile.beta.cli。
- 本地预览应用 ID：com.openfic.mobile.beta.cli.harnesspreview。
- 普通版仍在 main 分支维护，本次不会把 CLI 改动推入 main。
- 本地预览包使用测试签名，与正式普通版签名不同，但因包名不同不需要覆盖/卸载普通版。

## 构建与验证状态

2026-12-02 已成功构建并校验本地双内核预览包：

- 文件：OpenFicM-Android-0.18.0-cli-beta.1-local-preview.apk（仅本地测试，尚未公开上传）。
- 大小：215,698,073 字节，约 205.7 MiB。
- SHA-256：c7ec8addc42a60d79a6b2a44e300c494fa656e32cf091d17e2151681e117be36。
- Codex：0.172.0-openficm-android；AGY：1.5.21。
- 两个真实 Android ARM64 内核、SHA-512、Codex 模型目录与 LICENSE/NOTICE、Bionic 解释器、16 KiB LOAD 对齐、native library 提取全部通过 APK 检查。
- 独立包名、实验版名称、版本及正确 Android 入口类已核验；apksigner v2 签名验证通过。
- 88 项 Node 回归测试与 TypeScript 类型检查通过。

此前已完成真实 Codex 官方 CLI Android ARM64 编译、AGY 1.5.21 运行包校验和双内核 APK 构建。配置/协议离线测试、Kotlin MCP HTTP 测试、TypeScript 类型检查及真实 Windows Codex CLI 回环工具调用已通过。

**尚未连接 Android 设备，未进行手机端启动、真实模型 API 调用或完整作品写入权限验收。构建成功不代表所有手机/API 已可用。** ARM64 / Android 9 及以上；当前 Codex 为未优化构建，实验包体积较大。

## 公开分发状态

项目自身的适配源码与 Codex 构建补丁可以独立公开；已保留 Codex LICENSE 与 NOTICE，并随本地 APK 打包。

AGY 二进制的公开再分发授权尚未确认，因此含该二进制的本地双内核 APK **暂不上传公开 GitHub Release**。本文件是发布说明及验证记录，不表示公开安装包已经发布。若改为手机上从官方来源单独安装 AGY，须先确认方案；不会悄悄改成依赖电脑、Termux 或远程服务器。
