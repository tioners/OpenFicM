# Android 端 ChatGPT 订阅 Provider 接入方案

状态：Native 订阅 Provider 已在 `v0.19.0` 合入发布（PR #14）；Codex 内核适配已在分支 `feat/chatgpt-subscription-codex` 完成实现并通过离线回归与真实 Codex 本地回环验证（待 Android 真机验收），详细设计见 [ChatGPT 订阅接入 Codex 内核设计](CHATGPT_SUBSCRIPTION_CODEX_DESIGN.md)。扩展自[上游 Issue #12](https://github.com/tioners/OpenFicM/issues/12)。

## 用户体验

用户在「模型供应商」中添加「ChatGPT 订阅」，通过系统浏览器登录并授权一次，再选择模型和创作内核。默认使用 Native，无需下载 Codex。已安装 Codex 的用户可以切换到 Codex，沿用同一账号和工作区。首版不接入 AGY，保留现有 API Key 配置。

首次使用时说明哪些请求会消耗套餐额度，以及所选章节、人物设定等上下文会发送至 OpenAI。显示当前账号、工作区和授权状态，提供切换账号、退出和查看官方用量入口。模型目录只用于选择，实际权限以请求结果为准。没有官方数据时不显示剩余百分比。

## 共享边界

Provider 管理身份、模型可用性和请求限制。内核负责组织上下文、执行工具和恢复会话。两个内核共享授权，不自动迁移会话历史。

| 层次 | 实现职责 |
| --- | --- |
| 模型配置 | 在 `mobile-rn/src/types.ts` 与数据层增加 `chatgpt_subscription` 类型，只保存账号引用、工作区和模型 ID。旧配置继续走 API Key 路径，订阅模式不要求填写密钥或地址。 |
| Android 认证模块 | 通过系统浏览器完成 OAuth + PKCE，校验 state、nonce、身份和套餐授权范围。用 Android Keystore 保护加密密钥，凭据排除在备份、导出和日志之外。按账号与工作区合并并发刷新请求。 |
| Native 适配 | 在 `mobile-rn/src/llm/client.ts` 按 Provider 分流，复用 `responses-api.ts` 的消息转换。由 Kotlin 发起仅限官方端点的请求，向 RN 返回流式事件并支持取消。 |
| Codex 适配 | 修改 `mobile-rn/src/agent/harness/` 的校验、配置、桥接和线程启动逻辑。由 `HarnessModule.kt` 解析账号引用并向 app-server 注入短期访问令牌，刷新令牌留在认证模块。 |

### Native 请求

订阅模式使用专用请求构造器，固定 `stream: true` 和 `store: false`，通过 `instructions` 和 `input` 传递指令及必要历史。按官方允许的字段构造请求，省略现有构造器可能附加的 `temperature` 等参数。验证书籍工具声明、工具结果回传和正文增量事件，保留原有写入授权。普通 API Key 请求保持原样。

### Codex 请求

沿用本地 stdio 和 Book Bridge。在订阅配置中固定官方 Responses 地址，关闭 WebSocket，使用 `ACCESS_TOKEN`。启动及恢复线程时根据认证方式选择 Provider，移除对 `openficm` 的硬编码依赖。按账号、工作区和书籍隔离线程及运行目录。令牌更新后重启 app-server，再通过 `thread/resume` 恢复原线程。验证工具子进程无法读取订阅凭据。

## 失败处理

- 浏览器回调仅监听 `127.0.0.1`，取消、超时或进程回收后废弃该次登录。新账号验证成功前保留原账号。
- 授权失效时提示重新登录。额度耗尽时保留草稿，允许用户手动切换供应商，禁止自动转为 API 计费。
- 若已输出正文或执行过工具，请求中断后不自动重放。退出账号时停止关联任务和进程，清除凭据，防止其他账号恢复其线程。
- 原生层拒绝自定义地址、跨域重定向和覆盖认证头。不得将令牌传入 JS 配置、工具参数或诊断报告。

## 实施与验收

1. **真机验证**。完成一次浏览器授权，在不安装 CLI 的设备上通过 Native 流式续写。安装现有 Android Codex 运行时后，使用同一授权再完成一次创作，验证无需二次登录。分别记录两条路径的兼容性问题。
2. **交付共享 Provider 和 Native**。验证重启后恢复登录、并发刷新、取消生成、拒绝授权和额度不足。确认普通版无需依赖 CLI 模块，旧 API Key 配置仍可用。
3. **交付 Codex 适配**。验证读取章节、流式续写、授权写入、刷新后恢复线程及跨账号隔离。若当前二进制不兼容，单独禁用 Codex 订阅选项，保留 Native。

## 官方参考

开发前核对[开源应用授权流程](https://developers.openai.com/siwc/token-sharing-open-source)、[Codex app-server 配置](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)和[预览限制](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)。如转为商业或远程托管服务，需重新确认适用条件。
