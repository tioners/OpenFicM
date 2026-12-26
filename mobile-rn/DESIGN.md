# 移动端设计说明

## 架构

- `screens` 负责移动端交互和生命周期处理。
- `data` 使用 Expo SQLite 保存作品、卷、章节、消息和模型配置。
- `expo-secure-store` 保存供应商 API Key 与自定义请求头，SQLite 只保存 SecureStore 引用。
- `llm/client.ts` 将 OpenAI-compatible、Gemini 和 Anthropic 的请求/响应格式归一为 Agent turn。
- `agent` 只调用本地仓储工具，不依赖桌面端后端。
- `markdown/` 与 `components/markdown-view.tsx` 负责把助手回复渲染成移动端友好的 Markdown：`markdown-it`（纯 JS，无原生依赖）解析成 token，渲染层再转成 RN 组件。`html: false`，链接只放行 http/https/mailto，图片不加载远程资源。
- `search` 为章节、角色和世界书建立向量索引；嵌入和重排可以按索引设置选择本地 GGUF 模型或云端 API（OpenAI 兼容、Cohere、Gemini、Voyage、DashScope、NVIDIA 等协议）。
- `settings` 保存索引、上下文、工具权限、规则、技能和智能体配置。

## 网络边界

应用本身没有本地 HTTP 服务，也没有 Socket.IO 连接。网络请求只由模型客户端发往用户配置的 Base URL；索引设置选择云端嵌入/重排后，相应请求也只会发往用户为该能力配置的 API 地址。Base URL 和 API Key 都在调用前经过校验；模型响应按 HTTP 状态和 JSON 格式处理，并设置 120 秒超时（云端嵌入/重排单次请求默认 30 秒超时，嵌入按批量拆分）。

供应商可以配置自定义 HTTP 请求头（每行 `名称: 值`，保存在 SecureStore，不进备份）。请求时自定义头合并到默认请求头之后，同名（大小写不敏感）时覆盖默认值；`src/llm/client.ts` 的四条模型调用路径和 `src/llm/model-catalog.ts` 获取模型列表共用 `src/llm/custom-headers.ts` 的校验与合并逻辑；Codex CLI 内核会把请求头写入独立配置的 `http_headers`。Host、Content-Length、Connection 等由 fetch/OkHttp 管理的请求头会被拒绝。

运行资源下载是显式网络入口：OpenFicM 基础 catalog 与 Lorn 移动目录绑定不可变 commit `186e7b0f04a7b183161784262c3259d6b42785ea` 并校验固定 SHA-256，oh-story 通过正式 Release 获取，Lorn 原版蒸馏 Skill 绑定固定 commit `5acd34586d5d241193bd36ceed9341f7f482ea3b`，两个 GGUF 模型从固定 Hugging Face 仓库获取。所有下载都限制大小；模型写入 `.download` 临时文件，完成大小和 SHA-256 校验后才移动到正式路径。远程仓库中的脚本、Hook、Git 配置、浏览器自动化与其他文件均不会下载或执行。

## 语义检索

- bge-small-zh-v1.5-q4_k_m.gguf 负责生成中文查询和资料向量。
- bge-reranker-base-q4_k_m.gguf 对召回候选进行本地重排。
- 两个模型均通过 llama.rn 在 CPU 上运行，首次启动资源完整后自动预热加载；高级设置只显示状态和一键修复入口，不再提供手动预热/释放按钮。
- 在“设置 → 索引”中可以把嵌入或重排切换为云端 API：按协议适配 OpenAI 兼容 `/embeddings`、Cohere `/embed`、Gemini `batchEmbedContents`、通用 `/rerank`、Voyage、DashScope 原生 text-rerank 和 NVIDIA NIM。云运营商只是模板，Base URL 与模型可自由修改；API Key 保存在 SecureStore。
- 只要求当前实际使用的本地模型：云端嵌入/重排不需要下载对应 GGUF；首次启动页可跳过本地模型，高级设置的“一键拉取缺失资源”只下载当前需要的资源。
- `index.embeddingSignature` 记录嵌入协议、地址、模型和维度；变化后自动清空全部旧向量，避免不同模型的向量混用。SQLite 只保存向量分块和来源元数据，索引可单独清除或重建。

## Android 适配

- 仅构建 arm64-v8a；APK 不包含 GGUF、Agent 或 Skill，首次启动按需下载到应用私有目录。
- `standalone` 使用调试证书但关闭开发服务器模式并内置 JS，供手机脱离电脑手动测试；普通 `debug` 仍保留 Metro 开发体验。
- softwareKeyboardLayoutMode=resize、Manifest adjustResize 与 react-native-keyboard-controller 共同处理厂商输入法。
- 长表单使用焦点感知滚动容器；写作和助手页面按键盘高度缩短，底部编辑区域不会被遮挡。带输入框的底部弹层统一用 `KeyboardAvoidingView behavior="height" automaticOffset` 包住弹层、内部 `KeyboardAwareScrollView`，不要只放普通 ScrollView。
- Android 原生目录随项目交付并直接构建；修改 app.json、Expo 插件或原生依赖后必须重新运行 prebuild，并复核本地 SDK 路径、Gradle 镜像脚本、ABI 和权限。

## 写作与导出

- 章节默认以预览模式打开，显式点击编辑后才显示输入框；保存成功后返回预览，减少触屏误改。预览底部常驻上一章 / 目录 / 下一章导航条。
- 导出前先持久化当前草稿，再从 SQLite 读取最新卷章数据，支持当前章节、当前卷和整本小说三种范围。
- 导出内容在应用缓存目录生成 Markdown，文件名剔除 Android/Windows 非法字符，然后交给系统分享面板；应用不自行申请外部存储权限。

## 助手消息分支

- API 调用失败时保留原用户消息和当次历史快照；重试只删除失败提示并重新运行 Agent，不重复插入用户消息。
- 编辑历史用户消息会在 SQLite 独占事务中删除该条及其后续消息，再保存修改内容并重新运行 Agent，确保线性对话上下文与界面一致。
- 对话切换会清除仅属于当前界面的编辑和重试状态，避免跨作品或跨会话误操作。
- 助手完成消息提供复制与重新生成操作；失败消息把状态、友好错误、原始错误和原运行模型/Agent 写入消息 metadata，重进会话后仍可重试。

## Lorn 文风插件

- 插件源码位于仓库根目录 `plugins/lorn-style-evolution`，与内置 catalog 和 oh-story 更新内容隔离。
- “蒸馏文风”“分析小说文风”“提取文笔DNA”自动激活文风蒸馏 Skill；“更新我的文风”“保存并进化文风”自动激活文风进化 Skill。
- `style_sources` 保存参考书元数据，原文件和规范化正文位于应用私有目录；支持 TXT、Markdown、EPUB，并兼容 UTF-8、UTF-16 和 GB18030/GBK 文本。
- 蒸馏只向用户配置的默认模型发送最多六段分布式抽样，不上传完整参考书；EPUB 解压条目、总文本和最终字符数均有上限。
- 蒸馏任务的状态放在 `src/style/distillation-store.ts`（zustand）+ `distillation-runner.ts`：页面只发起、不 await，关窗口与离开页面都不影响任务；进度、取消与完成提示由顶部横幅和参考书弹层订阅同一份状态。取消通过外部 AbortSignal 一路传到 `callModel`/`requestJson`，已完成的批次备忘录留在断点里可续跑。仅保证应用内后台，App 被系统回收时不继续。
- OpenAI 兼容供应商在 `providers.api_mode` 上区分 `chat/completions` 与 `responses` 两套接口；请求与响应映射是 `src/llm/responses-api.ts` 里的纯函数，便于脱离 RN 断言。切换接口会同时影响普通对话、Agent 与蒸馏。
- 危险点：`withExclusiveTransactionAsync` 会在 expo-sqlite 新开的连接上执行事务（`useNewConnection: true`），而 `PRAGMA foreign_keys` 是连接级开关、SQLite 默认关闭，应用只在主连接上打开过它。**独占事务里的 `ON DELETE CASCADE` / `ON DELETE SET NULL` 不会生效**，删除子表必须显式写出；数据库不可达的残留由启动时的一致性修复兜底。
- `style_profiles` 保存参考文风与作品级作者文风：参考文风每本参考书只有一份，反复蒸馏就地更新（历史遗留的 V1/V2/V3 在启动迁移里合并到最新一份并把引用改指过去）；作者文风按作品保存版本链。作品通过显式设置选择一份文风或“不使用文风”。
- `chapter_drafts` 关联 Agent 生成的 AI 原稿、当时使用的文风和作者定稿。只有最新 AI 原稿存在真实作者修改时才允许进化，撤回到原稿会清除待进化状态。
- 文风进化直接使用当前模型比较 AI 原稿与作者定稿，不存在服务地址或 FastAPI 运行依赖。
- 助手生成或修改正文前会在尚未选择时结构化询问文风；选中指南只注入正文类请求和写作 Agent，不能覆盖事实一致性、安全边界或用户本轮明确要求。
- 完整 Lorn 资料保存在本地资源包，运行时按主 Skill、模板、16 维、轻量模式和 DNA 审计分块加载并限制提示长度，避免挤占模型上下文。
- 插件工具读取、保存、选择或进化文风时继续服从现有工具权限；数据不会写入 oh-story 包，也不会被远程内容更新覆盖。
- Lorn 原版 Skill 固定到 commit `5acd34586d5d241193bd36ceed9341f7f482ea3b`；原仓库根目录未声明 LICENSE，分发和再利用时需遵守上游作者公布的适用条款并自行确认授权。

## 角色与世界书导出

- 角色和世界书支持单条与当前作品全部条目导出，格式为 JSON 或 Markdown。
- JSON 包含 schema 版本、作品 ID、导出时间和完整数据字段；Markdown 每个条目使用二级标题。
- 文件名清洗非法字符并写入 Expo cache，再交给 Android 系统分享，不新增外部存储权限。

## Gemini Schema

Gemini function declaration 使用大写 Schema 类型，并移除不受支持的 `additionalProperties`。React Native 客户端递归补齐缺失类型，并在后续工具回合原样带回 Gemini 返回的 thought signature；桌面端在绑定 Google 工具前展开本地 `$defs` 引用，并将可空 `anyOf` 折叠为带 `nullable` 的单一类型，避免 `chapter_ref` 缺少 `type` 导致 400。

## 数据安全

- API Key 与自定义请求头不进入 SQLite、聊天消息或调试日志。
- SQL 使用参数绑定；章节内容在保存边界限制为最多 2,000 行或 100,000 字符。
- 用户可配置 HTTP API，因此 Android 允许明文流量；生产供应商建议使用 HTTPS。

## oh-story 供应链边界

- 威胁模型：Release 标签可被移动、远程 Markdown 可包含越权指令、下载内容可能异常膨胀、安装中断可能造成版本状态不一致。
- 安全决策：检查结果绑定 Git commit/tree SHA，文件通过不可变 commit 路径获取并核对 tree 白名单；同版本 commit 变化拒绝覆盖；单文件、整包、文件路径和文件数量均采用本地白名单与上限。
- 执行边界：远程内容只作为模型指令数据；运行时工具集合由本地代码生成，子智能体不能自行增加工具，写工具继续遵循允许/询问/禁止权限。
- 状态一致性：当前包与回滚包在 SQLite 独占事务中一起切换，SHA-256 用于本地安装记录和问题追踪。
- 已知风险：应用信任 GitHub HTTPS 返回的数据和上游仓库维护者发布的 Markdown 语义；因此更新必须由用户手动确认，不做后台静默安装。
- 上游构建工具风险：npm Audit 当前标记 Metro 使用的 `image-size@1.2.1` 和 iOS 工程生成链的 `uuid@7.0.3`；两者不进入 Android 运行时数据路径，且自动修复会把 Expo 57 错误降级到 53，因此本版本不强制覆盖，等待 Expo SDK 上游升级。

## 变更记录

### 2026-12-26 - ChatGPT 订阅接入 Codex 内核（#12）

抽取原生共享凭据组件 `ChatGptCredentialStore`（在 `MainApplication` 单例注入 `OpenFicMPackage` 与 `HarnessPackage`），使 `chatgpt_subscription` 供应商在保持原版（Native）默认可用的同时支持切换至 **Codex 内核**：原生层按账号 `ref` 串行刷新并将短期令牌直接写入 Codex 子进程 `ACCESS_TOKEN` 环境变量（纳入 `Session.secrets` 整行脱敏，退出登录时按代数校验并立即终止关联子进程）；固化清洗后的 `assets/harness/codex-model-catalog.json` 入包资产，并为不在静态目录中的新订阅模型动态补齐 `tool_mode: "direct"` + `use_responses_lite: true` 目录项；JS 层新增 `openai_chatgpt_plan` CLI Profile（固定官方地址、关闭 WebSocket、禁止自定义请求头）、按账号 `provider.id` 隔离订阅 `CODEX_HOME` 与会话线程、接入 Codex `final_answer` 实时 `onTextDelta` 流式预览，并支持轮初 401 单次强制刷新恢复。

### 2026-12-26 - ChatGPT 订阅供应商（Native 内核，#14）

新增 Android 原生 `ChatGptSubscriptionModule` 与 `chatgpt_subscription` 供应商类型：通过系统浏览器完成 OAuth + PKCE 授权、`127.0.0.1` 随机端口回调 `state` 校验、JWKS RS256 `id_token` 验签与 `chatgpt.tokens.use.direct` scope 校验；凭据以 Android Keystore（`AES/GCM/NoPadding`）加密保存在 `noBackupFilesDir`，不进入 JS、SQLite 或备份。请求固定发往官方 `https://api.openai.com/v1/responses`（强制 `store: false`、`stream: true`，工具走 `additional_tools`）并向助手页推送流式文本增量；`assertKernelCompatibility` 当前限定订阅供应商仅支持 Native 内核。

### 2026-12-25 - Android 助手页键盘避让（#13）

助手页在键盘弹出和布局变化时测量聊天区域底边，仅为键盘与聊天区域重叠的部分留出空间。收起键盘时清空占位，让输入栏回到底部导航上方。

### 2026-12-23 - 章节、笔记与技能引用的统一解析

助手偶尔报「未找到章节」「未找到笔记」或「技能不在可用列表中」：原因是 `edit_chapter`、`delete_chapter`、`move_chapter_to_volume` 与所有笔记工具原先只按原始 ID 查库，`requiredString` 也不去空白，而模型常把标题当作 ID、或在 ID/技能名前后带上引号、换行与大小写差异。新增 `src/agent/record-lookup.ts` 统一先按 ID、再按标题/名称解析章节、笔记、卷与笔记分类（`lookupReferenceCandidates` 依次尝试 trim 与剥掉成对引号/反引号的候选），`write_note`/`move_note` 的归属目标也接受标题；`agent-policy.ts` 的 `findSkillByReference` 忽略技能名大小写与空白差异，Native 与 CLI 内核的 `activate_skill` 在未命中时区分「技能未启用」「不在当前智能体范围」并在错误里列出可用技能。

### 2026-11-28 - iOS 风格界面重构与四个反馈的修复

- 助手消息列表改为 `inverted` 倒序：偏移 0 即最新消息，进入/切换对话、新消息到达天然停在底部，不再依赖"等内容布局完再 scrollToEnd"（长对话里会被估算高度骗到一半）。
- `Field` 的 `style` 改为合并而不是覆盖：此前传了 `style` 的输入框（笔记内容、世界书说明/条目、角色设定）没有文字颜色，跟随系统默认色，表现为深色下黑字、浅色下白字。
- 主题订阅规则固化：每个页面根组件、`Header`、`Field` 调用 `useResolvedScheme()`；`MarkdownView` 的解析缓存把明暗算进依赖。禁止用 `NavigationContainer` 的 `key` 重挂导航树来切主题（会丢失导航状态）。
- 设计令牌改为 iOS 分组色系；`ui.tsx` 新增 `IconButton`、`Card`、`SectionTitle`、`Sheet`、`SheetHeader`，`Button` 支持 `size="small"`、`icon`、`style`。书架/助手/写作/笔记/角色/世界书改为分组卡片布局；设置类页面只继承令牌与共享组件。
- 笔记编辑弹层补上键盘避让（与角色/世界书相同结构）。
- 写作预览底部增加上一章 / 目录 / 下一章导航条。

### 2026-08-17 - React Native Android 核心移植

新增本地 SQLite 写作数据层、模型供应商适配、离线可启动的移动 UI 和 Gemini schema 兼容处理。

### 2026-08-17 - 移动端完整设置与本地检索

新增角色、世界书、供应商模型发现、桌面端对应设置分类、本地嵌入与重排模型，并完善 Android 键盘避让和 arm64 打包配置。

### 2026-08-17 - 作品级会话、协作智能体与 oh-story 更新

新增作品隔离的聊天会话、PC 内置技能/智能体、子智能体委派、章节变动后的角色与世界书双重一致性检查，以及绑定 Git tree/blob SHA、可事务回滚的 oh-story Markdown 内容更新。

### 2026-08-17 - OpenFicM 0.4.0 卷章管理与开源发布

写作页目录按卷分组，增加卷与章节的新建、重命名和删除；删除事务同步清理 FTS、向量索引并触发设定一致性检查。正式签名密钥移出仓库，GGUF 改为校验下载，公开 CI 只验证移动端依赖与类型。

### 2026-08-18 - OpenFicM 0.5.0 稳定性与发布校验

角色与世界书删除事务同步清理向量索引；助手离开作品或页面时取消未完成的结构化提问；设置页持久化失败时保留可见错误并避免未处理 Promise。正式构建脚本要求 lineage 同时提供旧、新签名者。

### 2026-08-19 - OpenFicM 0.6.0 导出与可恢复编辑

写作页改为预览优先并支持章节、卷、全书 Markdown 导出；助手增加失败请求重试和历史用户消息编辑，编辑点之后的线性上下文通过事务统一重建。

### 2026-11-11 - Gemini 工具定义再兜一道底

0.13.0 修掉 `toGeminiSchema` 的根因后，用户仍贴出 `properties[N].value = "STRING"` 的 400。用旧算法对 build 智能体的 22 个工具做模拟，报错位置与用户贴出的完全一致，说明那是旧包的表现；本版再补两层，让这类问题不再可能静默发生：

- 请求组装时对每个工具参数做递归清洗 `sanitizeGeminiSchema`：只要参数表里出现字符串等非对象值就改写成 `{ type }`。此前依赖"转换函数本身正确"，遇到插件或将来接入的远程工具定义就没有保护。
- 失败提示里增加一条专识别 Gemini 格式错误的分支，直接提示去"设置 → 高级"核对版本，而不是笼统的"供应商拒绝（400）"。

验证方式：把旧缺陷产物（混入字符串、伪参数、两层嵌套数组）喂给清洗函数，全部被修正；34 个真实工具走完整链路后无一处非对象值。

### 2026-11-11 - 夜间模式

新增浅色/深色/跟随系统三种模式。难点在于项目里 `.colors.x` 有 487 处、14 个文件都在模块顶层调用 `StyleSheet.create`，而样式在模块加载时就把颜色定死了，运行时切换不会生效。

做法：`theme.ts` 导出两套调色板和一个读取"当前配色"的代理 `colors`；`themed-styles.ts` 提供 `themedStyles((colors) => StyleSheet.create({...}))`，按明暗分别缓存样式表。样式工厂的参数会遮蔽模块级同名导入，所以 14 个文件的样式块只需把 `StyleSheet.create` 包一层，487 处引用一处都不用改。渲染期的 `colors.x` 通过代理实时解析。

同时把 8 处写死的十六进制颜色收进调色板（`primarySoft`、`primarySoftStrong`、`dangerSoft`、`dangerBorder`、`onPrimary`、`shadow`），否则暗色下会出现白底绿框不协调的问题。导航容器和状态栏也跟随配色，避免切页闪白。选择保存在 `general.themeMode`。

### 2026-11-11 - 断连后的执行记录

网络超时时 `runAgentLoop` 里的 messages 是局部数组，工具调用结果只存在于内存；重试只回放用户消息，模型以为"什么都没干"，会重复写章节、重复改设定。

现在：执行前先落一条 `taskStatus: "running"` 的占位 assistant 消息，工具状态变化时节流写库（断连/被杀后仍能看到"哪些写操作已执行、哪些结果未知"）；失败时把占位消息改写成失败记录，而不是再插一条。重试时 `execution-record.ts` 从 trace 里提取已完成的**写操作**（读操作跳过，重跑无副作用），压成一条摘要作为 assistant 消息注入历史，并明确告知"不要重复执行"；断连时仍在执行的步骤会提示"可能已写入，先核对"。连续重试会把前几轮的记录累加（`priorExecutionRecord`），不会因为第二次失败丢掉第一次的进度。

### 2026-11-11 - 修复 Gemini 工具 schema 导致 HTTP 400

Gemini 官方 API 一调用就 400。根因在 `toGeminiSchema`：它把 `properties` 那个"参数名 → schema"的**映射本身**也当成 schema 递归了一遍，末尾 `if (!output.type) output.type = "STRING"` 于是给映射补了个 `type: "STRING"`。结果每个工具的 `properties` 里都多出一个叫 `type` 的伪参数，值是字符串，而 Gemini 要求 `properties.*` 的值必须是对象。

修复：拆出 `toGeminiProperties` 专门处理映射（只负责把每个值转成 schema，绝不给映射补 `type`），并剔除 Gemini 不支持的 JSON Schema 关键字（`additionalProperties`、`$schema`、`default`、`title`、`oneOf` 等），空 `required` 数组不再发送，`enum` 统一为字符串数组，无参数工具不发空 `parameters`。用真实 34 个工具定义跑断言验证：53 个属性节点全部合法、最大数组嵌套 2 层正确、无伪参数。

### 2026-11-09 - 去掉关键词预判，让模型自行决定何时提问

用户反馈助手"一发消息就调工具、不大沟通"，与上游差异明显。对比上游 `efcfd94` 的 `build.yaml` 后发现提示词逐字节相同且已打进内容包，问题出在运行时：移动端有一组关键词正则，在调用模型**之前**就替模型做了决定——`requiresAgentCollaboration` 决定"建议协作"、`requiresKnowledgeSynchronization` 决定"需要同步设定"并注入"确认的新事实应写入"、`requiredSkillForRequest` 按关键词直接锁定技能。同时系统提示首段连发 6 条"去调用工具"的指令，把上游 `<tone>`/`<proactive>`/`<execute_tasks>` 里"先澄清再动手"的优先级盖了过去。

本版移除两个预判函数与其注入，`requiredSkillForRequest` 只保留用户明确说出"蒸馏文风/更新我的文风"时的技能激活，系统提示首段改为只陈述环境事实（作品存在本机、联网边界、写操作受权限约束）。是否提问、是否委派、是否同步设定，交回模型依据智能体定义判断。章节写入后的一致性提示保留——那是事后触发，不会抢先驱动模型。

### 2026-11-09 - 助手回复支持 Markdown 渲染

助手回复此前是一条 `<Text>`，`**粗体**`、`## 标题`、代码块和表格都原样露出。新增 `src/markdown/markdown-parser.ts`（markdown-it 纯函数封装）与 `src/components/markdown-view.tsx`（token → RN 组件），支持标题、粗斜体、删除线、嵌套列表、引用块、分隔线、行内代码、围栏代码块（等宽 + 横向滚动 + 语言名）与表格（保留对齐、横向滚动）。安全取舍：`html: false` 且不回显原始 HTML，链接只放行 http/https/mailto（markdown-it 自身还会挡掉 `javascript:`/`data:`/`vbscript:`），图片只显示 `[图片：说明]` 占位而不加载远程资源。用户消息保持纯文本，避免把用户输入擅自解析成列表。解析结果按消息内容 `useMemo` 缓存，流式刷新时不重建。

### 2026-10-06 - 弹层滚动与助手对话滚动修复（issue #2、#3）

两个 GitHub issue 的根因修复。弹层侧：只有 `maxHeight` 的底部弹层里，ScrollView/FlatList 默认 flexShrink 为 0，长内容会把“保存/提交”按钮顶出可视区且无法滚动，世界书、角色、结构化提问、助手页选择器、设置页模型/供应商弹层、写作页目录统一补 `flexShrink: 1`（笔记页与文风库此前已修）。助手侧：`load()` 每次聚焦与任务完成后的 revision 变化都进入整屏 loading，FlatList 被卸载重建导致滚动位置归零；改为仅切换作品时显示 loading，进入对话定位到最新消息，运行中与完成时仅在用户停留底部（距底 120px 内）才跟随滚动，切页回来保留原位置，并新增“回到最新消息”悬浮按钮。

### 2026-10-02 - 修复独占事务里外键不生效导致的孤儿数据

用户报告“删了参考书，参考文风还在”。根因是 `withExclusiveTransactionAsync` 在新连接上执行事务，那条连接没有打开 `PRAGMA foreign_keys`，导致删参考书、删章节、删卷、删作品时的 CASCADE 与 SET NULL 全部失效。本版把依赖级联的删除改成显式删除，并在启动时加一段幂等的一致性修复清理历史孤儿（笔记按设计上浮）。教训写进数据模型一节。

### 2026-10-02 - 文风选择器统一并显示来源与内容

写作页与助手页原本各自内联一份文风选择器，只显示名字，同名参考文风（多次导入的不同文件）完全分不出来。两处收敛为 `src/components/style-profile-picker.tsx`：每行显示来源格式与字数、蒸馏轮次与覆盖进度、指南开头预览，并提供“全文”只读预览；`src/style/profile-options.ts` 负责一次性把文风、参考书与覆盖进度装好，供两个页面共用。文风书库同时标注“同名 N 份”并提示删除多余参考书。

### 2026-10-02 - 蒸馏后台化与供应商接口选择

文风蒸馏改成应用内后台任务：发起后可以关掉参考书窗口、离开文风书库，进度在书库顶部横幅显示并可取消，取消走 AbortSignal 中断在途请求、保留断点。模型与供应商页补齐三处：OpenAI 兼容供应商可选 Chat Completions 或 Responses 接口（并支持编辑已有供应商，API Key 留空即不改）、获取到的模型列表点一下即入库（不再需要滚到底部按添加）、单个模型可删除并单独调整温度与最大输出 Token。

### 2026-10-02 - 参考文风改为单文件持续演进

参考文风不再每轮蒸馏新增一个版本：每本参考书只保留一份，继续蒸馏直接改写它，指南在多轮样本上持续变准。启动迁移会合并已有的 V1/V2/V3，保留最新指南并把活跃选择与章节草稿引用改指过去；参考文风标签不再拼版本号（作者文风仍按版本累积），“重新开始”改为二次确认，因为它会替换现有指南。

### 2026-08-20 - 文风插件、消息操作与资料导出

新增隔离的 Lorn 文风蒸馏/进化插件、作品级文风指南和正文动态注入；助手补齐复制、重新生成、持久化失败重试与错误详情；角色库和世界书增加 JSON/Markdown 单条与批量导出。

### 2026-08-20 - 参考书库与作者文风闭环

文风功能改为独立参考书库，支持 TXT、Markdown、EPUB 导入、参考文风版本管理、助手与写作页选择；Agent 原稿和作者定稿建立本地关联，作者修改后可进化作品级文风。移除 Android 端服务地址与 FastAPI 路径，并限制 Lorn 运行时指令长度。

### 2026-08-20 - OpenFicM 0.7.0 发布审查

运行资源地址改为绑定不可变提交；历史用户消息的删除与替换合并为单一 SQLite 独占事务；自动保存会在并发保存结束后重新调度未保存草稿；Gemini 工具回合保留 thought signature，并在失败记录中保留原始网络错误详情。正式构建会先清理 android/app/build，并在复制产物前拒绝任何 GGUF 条目，避免旧增量资源重新进入 APK。
