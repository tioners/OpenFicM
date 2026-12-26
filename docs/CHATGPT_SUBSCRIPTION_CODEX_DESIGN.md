# ChatGPT 订阅接入 Codex 内核设计

最后更新：2026-12-26

状态：已在分支 `feat/chatgpt-subscription-codex` 完成代码实现、全套离线回归测试（11 组 155 项断言）与桌面端真实 Codex app-server 本地回环冒烟验证，待 Android 真机实测验收。基于 OpenFicM 0.19.0（已合入 Native 订阅 PR #14）与 [ChatGPT 订阅 Provider 方案](CHATGPT_SUBSCRIPTION_PROVIDER.md)。

相关代码：
- [kernel-policy.ts](../mobile-rn/src/agent/harness/kernel-policy.ts)
- [api-profile.ts](../mobile-rn/src/agent/harness/api-profile.ts)
- [harness/runtime.ts](../mobile-rn/src/agent/harness/runtime.ts)
- [native-bridge.ts](../mobile-rn/src/agent/harness/native-bridge.ts)
- [ChatGptCredentialStore.kt](../mobile-rn/android/app/src/main/java/com/openfic/mobile/beta/ChatGptCredentialStore.kt)
- [ChatGptSubscriptionModule.kt](../mobile-rn/android/app/src/main/java/com/openfic/mobile/beta/ChatGptSubscriptionModule.kt)
- [HarnessModule.kt](../mobile-rn/android/app/src/main/java/com/openfic/mobile/beta/HarnessModule.kt)
- [codex-model-catalog.json](../mobile-rn/android/app/src/main/assets/harness/codex-model-catalog.json)

## 1. 目标与范围

目标：已登录 ChatGPT 订阅的用户在为某个模型选择 **Codex 内核** 时，复用 Native 已有的同一份 OAuth 授权，通过本地 Codex app-server 消耗套餐额度完成创作，无需填写 API Key。

范围：

- Codex 内核支持 `chatgpt_subscription` 供应商，与 Native 共用账号登录状态。
- 订阅令牌只由原生层管理并注入 Codex app-server 子进程，不下发 JS、不写配置文件和数据库。
- 订阅场景的线程、运行目录按账号 + 作品隔离；退出登录和删除供应商时停止关联任务。
- 保持现有 API-Key Codex、AGY、Native 与普通供应商行为不变。
- 保留应用既有工具权限、写入审批、流式输出能力。

不在本期范围：

- AGY 接入 ChatGPT 订阅（AGY 仍只支持 Gemini 原生协议与 API Key）。
- 自动从订阅额度切换到单独计费的 API Key。
- 迁移或共享 Native 与 Codex 之间的会话历史。
- 额度查询 API 或准确剩余额度显示（仍只提供官方用量页入口）。

## 2. 官方要求与约束

依据 [OpenAI 开源应用授权流程](https://developers.openai.com/siwc/token-sharing-open-source)、[Codex app-server 接入](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server) 与 [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)：

- app-server 配置中的订阅 provider：

  ```toml
  model_provider = "openai_chatgpt_plan"

  [model_providers.openai_chatgpt_plan]
  name = "ChatGPT plan"
  base_url = "https://api.openai.com/v1"
  env_key = "ACCESS_TOKEN"
  wire_api = "responses"
  requires_openai_auth = false
  supports_websockets = false
  ```

- 宿主应用通过 **`ACCESS_TOKEN`** 环境变量把 OAuth 返回的短期 `access_token` 交给 app-server 子进程。
- 令牌刷新由应用负责：取得新 token 后重启 app-server、重新 `initialize`，再 `thread/resume` 已保存的线程 ID。
- 仍走本地 stdio 与 HTTP/SSE，不使用 WebSocket。
- 只有 `turn.status == "completed"` 表示成功，`failed` / `interrupted` 都不算。
- 模型列表只是目录不是权限检查，实际权限以请求结果为准。
- 当前为预览行为：部分 Responses 字段不可用、配置触发 Responses `tool_search` 会失败；这些限制可能随上游调整。
- 官方只面向开源与本地运行的应用；如转为收费或远程托管需重新确认适用条件。

项目内嵌的 Codex 源码固定为 `rust-v0.172.0`（见 `scripts/build-codex-android.ps1`）；实施前需确认该构建支持 `openai_chatgpt_plan`、`env_key`、`supports_websockets` 等配置，且订阅模型不在内置 model catalog 中时能正常 `thread/start`。若不兼容，按原方案只保留 Native 的订阅选项。

## 3. 当前实现与差距

| 层次 | 当前实现 | 需要补齐 |
| --- | --- | --- |
| 内核策略 | `assertKernelCompatibility` 拒绝 `chatgpt_subscription` + 非 `native` | 允许订阅 + `codex`，仍拒绝订阅 + `agy` |
| CLI Profile | `buildCliApiProfile` 固定 `model_provider = "openficm"`、`env_key = "OPENFICM_CODEX_API_KEY"` | 增加订阅 Codex profile：`openai_chatgpt_plan` + `ACCESS_TOKEN` + 固定官方地址 + 关闭 WebSocket |
| 敏感信息环境 | `buildCliSecretEnvironment(profile, apiKey)`；`HarnessModule.start` 要求 `apiKey` 非空并写 `OPENFICM_CODEX_API_KEY` | 订阅模式不经过 JS 密钥环境；由原生认证层解析 `ref` 得到 access token 并写 `ACCESS_TOKEN` |
| 认证模块 | `ChatGptSubscriptionModule` 内部持有加密凭据与私有 `accessToken(ref)` 刷新逻辑 | 抽出包内共享的凭据存储/刷新组件供 `HarnessModule` 使用；暴露“按 ref 停止相关会话”的联动 |
| 线程启动 | `runtime.ts` 的 `thread/start`、`thread/resume` 硬编码 `modelProvider: "openficm"` | 改用 profile 返回的 `modelProvider` |
| 会话范围 | `scope = projectId:sessionId:modelId`，决定 `CODEX_HOME` 与 `conversationKey` | 只对订阅模式追加 `provider.id` 实现账号隔离，现有 key/目录保持不变 |
| 生命周期 | 退出登录只清原生凭据并取消 Native 请求 | 同步停止该账号关联的 Codex 会话进程 |
| 设置页 | 订阅模型选择 Codex 会被策略拒绝 | 允许选择并给出登录/内核包状态提示 |

## 4. 总体设计

### 4.1 信任边界

- `access_token` / `refresh_token` 只存在于原生层的 Keystore 加密凭据文件和原生内存中。
- JS 层不获取也不传递令牌。`HarnessModule.start` 只接收 `chatgptSubscriptionRef`，在原生层向共享凭据组件取当前有效 access token，直接写入 Codex 子进程环境变量。
- 令牌不进入：SQLite、应用设置、`config.toml`、`CODEX_HOME` 下任何文件、workspace 文件、MCP 桥接请求、工具参数、trace、错误文案、stdout/stderr 日志。
- MCP 桥接 token 仍为独立随机值，与订阅 token 无关。
- 订阅模式固定官方地址，拒绝自定义 Base URL 与自定义请求头。

### 4.2 数据流

```text
设置页登录 -> ChatGptSubscriptionModule.signIn -> 加密凭据（native）
                                      │
        ┌─────────────────────────────┴─────────────────────────────┐
        │                                                           │
Native 请求                                             Codex 内核
ChatGptSubscriptionModule.respond                       HarnessModule.start(auth=chatgptSubscription, ref)
  -> 共享凭据组件.accessToken(ref)                         -> 共享凭据组件.accessToken(ref)
  -> POST /v1/responses (OkHttp/SSE)                        -> 子进程 env ACCESS_TOKEN
  -> 流式事件回 JS                                           -> codex app-server --listen stdio://
                                                             -> 本地 [mcp_servers.openficm] -> app 工具桥
                                                             -> https://api.openai.com/v1/responses
```

- 每轮 `runCliAgent` 都新起一个 app-server 进程。启动时由原生层取当前有效 token（距过期 ≤60 秒自动刷新），所以跨轮天然拿到刷新后的令牌，符合“刷新后重启 app-server 再恢复线程”的要求。
- 同一轮内如果运行时间超过令牌有效期：由 Codex 的认证错误触发失败分类；仅在本轮尚未产生正文输出、也未执行过工具时，允许自动重启一次并 `thread/resume`；否则直接报错让用户重试，避免重复写入或重复副作用。

## 5. 详细设计

### 5.1 原生共享凭据组件

从 `ChatGptSubscriptionModule` 抽出包内共享组件（类名暂定 `ChatGptCredentialStore`），持有：

- 加密记录读写（沿用现有 `chatgpt-<ref>`、Android Keystore AES-GCM、`noBackupFilesDir`）；
- `accessToken(ref)`：读取记录、提前 60 秒刷新、写回新 token；按 `ref` 串行化刷新请求（不同账号互不阻塞；同一账号并发刷新合并成一次网络请求）；
- `signIn` / `signOut` / `models` 等现有逻辑；
- 认证失败区分“未登录 / 刷新被拒 / 权限不足”，返回稳定错误码供两个模块映射文案。

模块分工：

- `ChatGptSubscriptionModule`：保留现有 React 方法（`signIn`、`cancelSignIn`、`signOut`、`isSignedIn`、`models`、`respond`、`cancel`），全部委托共享组件，行为与当前一致。
- `HarnessModule`：注入同一个共享组件实例（在 `OpenFicMPackage` 创建并传给两个模块）。
- 退出登录时，`signOut` 清除 refresh token、取消该 ref 的在途请求，并通知 Harness 停止使用该 ref 的会话进程；不依赖 JS 层是否正在某个页面。

### 5.2 内核策略与兼容矩阵

`assertKernelCompatibility(kernel, profile)` 调整为：

| 内核 | openai-compatible | google-genai | anthropic | chatgpt_subscription |
| --- | --- | --- | --- | --- |
| native | 允许 | 允许 | 允许 | 允许 |
| codex | 仅 `apiMode === "responses"` | 拒绝 | 拒绝 | 允许（固定 Responses） |
| agy | 拒绝 | 允许 | 拒绝 | 拒绝（提示仅支持 Gemini 接口） |

- `assertKernelCompatibility("codex", { providerType: "chatgpt_subscription", ... })` 通过；
- `assertKernelCompatibility("agy", { providerType: "chatgpt_subscription", ... })` 抛出明确错误；
- 现有 `openai-compatible` / `google-genai` / `anthropic` 的判断结果保持逐项一致。

### 5.3 CLI Profile（`api-profile.ts`）

常量：

```ts
const CHATGPT_SUBSCRIPTION_BASE_URL = "https://api.openai.com/v1";
const CHATGPT_SUBSCRIPTION_MODEL_PROVIDER = "openai_chatgpt_plan";
```

`CliApiProfile` 增加两个字段，供 runtime 与 Harness 使用：

```ts
interface CliApiProfile {
  // 现有字段...
  modelProvider: "openficm" | "openai_chatgpt_plan";
  authKind: "apiKey" | "chatgptSubscription";
}
```

- **现有 API-Key profile**：`modelProvider = "openficm"`、`authKind = "apiKey"`，`settingsContent`、`arguments`、`apiKeyEnvironmentName` 与当前输出**逐字节保持一致**（无 `http_headers` 时）。
- **订阅 Codex profile**（`kernel === "codex" && providerType === "chatgpt_subscription"`）：
  - `modelProvider = "openai_chatgpt_plan"`、`authKind = "chatgptSubscription"`；
  - `baseUrl` 必须严格等于官方常量（设置层本就保存该固定值；profile 层再校验，不接受其他地址）；
  - 拒绝非空 `customHeaders`（订阅设置层本就不允许配置）；
  - 生成配置要点：

    ```toml
    model_provider = "openai_chatgpt_plan"
    approval_policy = "on-request"
    sandbox_mode = "read-only"
    web_search = "disabled"

    [model_providers.openai_chatgpt_plan]
    name = "ChatGPT plan"
    base_url = "https://api.openai.com/v1"
    env_key = "ACCESS_TOKEN"
    wire_api = "responses"
    requires_openai_auth = false
    supports_websockets = false

    [agents]
    enabled = false

    [features]
    # 与现有移动端限制相同：关闭 shell/code_mode/tool_search/多代理等
    ```

  - `arguments` 仍为 `["app-server", "--listen", "stdio://"]`；
  - 不需要 `buildCliSecretEnvironment` 生成 JS 侧密钥环境；该函数继续只服务 API-Key Codex 与 AGY。订阅任务若误用 `buildCliSecretEnvironment` 应直接拒绝。

HarnessModule 继续按现有方式写入 `model_catalog_json`、`config.toml` 与 `[mcp_servers.openficm]` 桥接段；订阅 profile 的 `settingsContent` 只追加 provider 与限制项，不包含任何令牌。

### 5.4 Harness 启动协议与原生注入（`native-bridge.ts` / `HarnessModule.kt`）

`HarnessStartOptions` 的凭据字段改为显式认证方式（或等价结构）：

```ts
type HarnessStartAuth =
  | { kind: "apiKey"; apiKey: string; baseUrl: string }
    // 用于 API-Key Codex / AGY（AGY 的 baseUrl 含义不变）
  | { kind: "chatgptSubscription"; ref: string };
```

`HarnessModule.start`：

1. 校验 `runId`、`kernel`、`scope`、文件、工具与现有相同。
2. 凭据：
   - `kind === "apiKey"`：保留当前校验与行为（`OPENFICM_CODEX_API_KEY` / `GEMINI_API_KEY`）。
   - `kind === "chatgptSubscription"`：仅允许 `kernel === "codex"`；校验 `ref` 为合法 UUID；调用共享组件 `accessToken(ref)`：
     - 成功：`env["ACCESS_TOKEN"] = token`，**不设置** `OPENFICM_CODEX_API_KEY`；
     - 未登录/刷新失败：以 `CHATGPT_AUTH_REQUIRED` 拒绝启动，不回退 API Key、不静默切内核。
3. `settingsContent` 校验不包含实际凭据（两类认证都保留），并把实际凭据加入 `Session.secrets` 脱敏列表。
4. `Session` 记录 `credentialRef`（仅订阅）；提供按 ref 停止所有关联会话的入口，供 `signOut` 调用。
5. 其余流程（写 `config.toml`、`model-catalog.json`、启动 `codex app-server --listen stdio://`、MCP 桥、stdout/stderr 管道）不变。

### 5.5 Harness Runtime（`harness/runtime.ts`）

`runCliAgent`：

1. 组装 `KernelModelProfile` 并调用 `buildCliApiProfile`。
2. 订阅模式：
   - `assertKernelCompatibility` 已保证内核为 codex；
   - 不再调用 `getProviderApiKey` / `buildCliSecretEnvironment`；
   - 启动参数传 `auth = { kind: "chatgptSubscription", ref: provider.id }`，其他 API-Key/AGY 路径继续传原有凭据。
3. `initialize` / `initialized` 之后：
   - `thread/start` 或 `thread/resume` 的 `modelProvider` 改为 `profile.modelProvider`（普通供应商仍是 `"openficm"`，订阅为 `"openai_chatgpt_plan"`）；
   - 其余参数（`model`、`cwd`、`approvalPolicy: "on-request"`、`sandbox: "read-only"`）不变。
4. 会话范围与隔离：
   - 非订阅供应商：`scope` 与 `conversationKey` 保持当前格式，老用户的线程与 `homes/`、`workspaces/` 目录继续可用；
   - 订阅：`scope = ${projectId}:${provider.id}:${sessionId ?? "unsaved"}:${model.id}`，参与 `home`/`workspace` 哈希与 `conversationKey`，从而按账号 + 作品 + 模型隔离 `CODEX_HOME`、线程记录和工作区。
5. 令牌刷新：
   - 每轮重新启动进程时由原生层自动取有效 token；
   - 轮内认证失败：若本轮无输出且未调用工具，最多自动重启一次（取新 token、initialize、thread/resume 原 `threadId`）后重发本轮输入；已有输出或工具调用则直接失败，不重放；
   - 认证错误不进入 `classifyTransientModelError` 的瞬时重试（`runCliAgentWithRetry` 不会对其重发）。
6. 成功结束继续保存 `threadId` 到现有 `conversationKey`。

### 5.6 退出、重新授权与跨账号

- **重新授权同一 provider**：原生 `signIn(existingRef)` 已要求 subject 一致，只更新同一账号的令牌；已有订阅线程同账号可继续 `thread/resume`。
- **退出登录**：清除 refresh token，停止该 ref 关联的 Codex 会话，取消在途 Native 请求。模型配置仍保留，但运行时会提示重新登录。
- **另一个账号**：通过“通过 ChatGPT 登录”创建新 provider（新 `ref`、新模型）；订阅 scope 含 `provider.id`，不会读到旧账号的 `CODEX_HOME` 或线程记录。旧账号重新登录后仍可用自己的 ref 恢复原线程。
- **删除供应商**：现有流程先 `signOut` 再删除，连同关联 Codex 进程一起停止。

### 5.7 设置页与内核选择

- `ModelKernelPicker` 对订阅模型显示 Codex 可选（由更新的兼容策略驱动）。
- 文案提示：Codex 内核仍需要已安装的 Codex 增量包；订阅账号需先登录 ChatGPT；默认仍为 Native。
- 未登录时可提示“请先在模型与供应商页登录 ChatGPT”，最终运行前由原生层强校验，不依赖 UI 状态。
- `HarnessStatusPanel` 保持现有“Codex 运行包需下载校验”的说明；订阅登录与运行包安装相互独立。

## 6. 错误处理

| 场景 | 行为 |
| --- | --- |
| 未登录 / 本机无该 ref 凭据 | 启动前拒绝，提示到“设置 → 模型与供应商”登录 ChatGPT |
| refresh token 失效、401/403 | 提示重新授权；不自动转 API Key；不当作服务器瞬时错误重试 |
| 套餐额度用尽（`subscription_sharing_usage_limit_exceeded` 等） | 提示额度受限并保留草稿，可由用户手动切换供应商；禁止自动改用计费 API Key |
| 频率限制（429） | 沿用现有重试策略，仅在本轮无输出、无工具调用时整轮重发 |
| 上游 5xx / 网络抖动 | 沿用现有 `runCliAgentWithRetry`，有输出或已调用工具不重放 |
| Codex 进程提前退出 / 协议错误 | 沿用现有失败路径，诊断文本经脱敏后展示 |
| Codex 二进制不兼容订阅配置 | 单独禁用订阅模型的 Codex 选项（策略层拒绝并提示），Native 仍可用 |

## 7. 安全边界

- 订阅令牌只在原生层与 Codex 子进程环境变量中短暂存在；JS、配置、文件、日志、trace、MCP 均不可见。
- 固定官方地址 `https://api.openai.com/v1`；拒绝自定义地址、自定义请求头与凭据覆盖。
- 子进程环境最小化（沿用现有清空 env 后按白名单注入，额外只加 `ACCESS_TOKEN`）；关闭 shell、code patch、tool_search、多代理等会派生额外能力的配置。
- 校验项：
  - `config.toml`、workspace、`CODEX_HOME` 文件不含 access/refresh token；
  - stdout/stderr、trace、错误提示、诊断详情不含 token（`Session.secrets` 脱敏覆盖 access token）；
  - MCP 桥与工具子进程无法读取订阅凭据；
  - 退出登录后原进程立即终止，其他账号无法恢复其线程或复用其运行目录。

## 8. 对现有功能的影响与兼容性

- Native 内核、普通 API-Key 配置、云端检索、文风系统等不变。
- 现有 API-Key 的 Codex profile 输出与 argv 不变；AGY 不变；仅订阅分支新增。
- 既有 `assistant.cli.conversation.*` 设置键、`homes/`、`workspaces/` 哈希目录不变（scope 只对订阅追加字段），老用户升级后仍可恢复已有 CLI 对话。
- 无需数据库迁移，也不改动工具权限、审批与 trace 结构。
- 回滚：撤回策略放开与订阅 profile 分支即可恢复“订阅仅 Native”；原生共享组件的抽取需保证既有 Native 方法行为不变。

## 9. 测试与验收

### 9.1 离线测试（需扩展 `mobile-rn/scripts`）

- 订阅 Codex profile：
  - 含 `model_provider = "openai_chatgpt_plan"`、`env_key = "ACCESS_TOKEN"`、`base_url = "https://api.openai.com/v1"`、`supports_websockets = false`、`requires_openai_auth = false`；
  - 不含 `OPENFICM_CODEX_API_KEY`、`openficm` provider 段、`http_headers`；
  - 设置内容与 argv 不含令牌；
  - 非官方 `baseUrl`、非空 `customHeaders` 被拒绝。
- 兼容策略：订阅 + codex 通过；订阅 + agy 拒绝；原有 API-Key/Gemini 组合结果不变。
- 现有 API-Key Codex profile 输出保持不变的回归断言。
- runtime/scope：
  - 非订阅 scope 与旧格式一致；
  - 订阅 scope 含 provider.id；
  - 订阅启动传 `chatgptSubscription` 凭据引用而不要求 `apiKey`；
  - `thread/start` 与 `thread/resume` 使用 profile 的 `modelProvider`。
- 原生层：构建通过；若后续引入 Kotlin 单测，覆盖按 ref 刷新合并、退出时取消与脱敏。

### 9.2 真机验收

1. 不安装 Codex 时，Native 订阅流程回归通过。
2. 安装 Codex 运行时后，同一 ChatGPT 授权为订阅模型选择 Codex 内核：
   - 调用书籍工具读取章节；
   - 流式生成续写正文；
   - 触发写入工具审批并获批写入；
   - 重启应用后同一会话能 `thread/resume` 继续。
3. 令牌过期/刷新后重新运行任务，确认原生自动取新 token 并恢复线程。
4. 登录第二个 ChatGPT 账号，确认不共享 `CODEX_HOME`、线程记录，不能恢复第一个账号的线程。
5. 退出登录：进行中的 Codex 任务被停止，凭据清除，配置与日志中不残留令牌。
6. 若内嵌 Codex `rust-v0.172.0` 不兼容订阅配置，记录兼容问题并仅禁用订阅模型的 Codex 选项。

## 10. 实施顺序与文件清单

1. **原生共享凭据组件与 Harness 注入**：`ChatGptSubscriptionModule.kt`、新增共享组件、`HarnessModule.kt`、`OpenFicMPackage.kt`、`native-bridge.ts`。
2. **内核策略与 CLI profile**：`kernel-policy.ts`、`api-profile.ts`，补齐离线测试。
3. **Runtime 与线程**：`harness/runtime.ts`（认证分支、`modelProvider`、订阅 scope、认证错误处理）。
4. **UI 文案与提示**：`harness-settings.tsx`（内核选择提示）。
5. **验证**：`npm run type-check`、`npm run test:harness`、正式/调试构建、真机验收。

## 11. 落地进展与待真机验证项

- **已落地核验（2026-12-26）**：
  - 已从 `openai/codex@3d86e43b`（`rust-v0.172.0`）固化清洗后的 `mobile-rn/android/app/src/main/assets/harness/codex-model-catalog.json` 入包资产，并在 `HarnessModule.ensureSubscriptionModelInCatalog` 中为不在静态目录内的新订阅模型动态注入 `tool_mode: "direct"` + `use_responses_lite: true` 目录项（确保工具经 `additional_tools` 暴露且关闭 WebSocket / `service_tier`）。
  - 已在 `MainApplication.kt` 初始化单一 `ChatGptCredentialStore` 实例并跨 `OpenFicMPackage` / `HarnessPackage` 共享，支持按账号 `ref` 串行刷新、退出登录代数（generation）校验与强杀关联 Codex 进程，以及轮初 401 时通过 `forceRefresh: true` 自动刷新并重启恢复一次线程。
  - 全套离线回归测试（11 组 155 项断言）与桌面端真实 `codex app-server` 本地回环冒烟（API-Key 模式、目录内订阅模型 `gpt-6-luna`、目录外新订阅模型及刷新 token 后 `thread/resume`）均已通过。
- **待 Android 真机实测确认**：
  - 手机端 `rust-v0.172.0` ARM64 增量包直连 OpenAI 线上 SIWC 预览接口的端到端续写、工具审批与重启恢复表现。
  - 套餐额度耗尽 / 频率受限在真实上游返回并经 Codex app-server 包装后的具体错误码与文案核对。
  - 是否需要在设置页进一步展示当前工作区/账号明细（当前以 provider 名称中的邮箱与登录状态为主）。
