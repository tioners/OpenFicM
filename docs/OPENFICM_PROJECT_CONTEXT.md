# OpenFicM 项目交接记录

最后更新：2026-12-26

这份文档用于让新的开发窗口快速恢复项目上下文。继续工作前先阅读本文件、根目录 AGENTS.md、README.md 和 mobile-rn/DESIGN.md。

## 1. 项目定位

OpenFicM 是 OpenFic 的 React Native Android 独立移动端重构，不是把桌面端网页套进 WebView。目标是让用户在 Android 手机上本地管理小说、章节、角色、世界书和 Agent 对话；应用不需要电脑配合运行，也不需要 FastAPI、Socket.IO 或 Metro。

应用不是完全断网产品：作品数据和本地 Agent 运行时在手机上，用户仍可配置任意供应商的模型 API、获取供应商模型列表，并在首次启动时从 GitHub/Hugging Face 获取 Agent、Skill、嵌入和重排资源。API Base URL、Key、模型和供应商均由用户配置。

当前正式版本：0.19.1（2026-12-26）。完成 ChatGPT 订阅接入 Codex 内核（#12，抽取原生共享 `ChatGptCredentialStore`、子进程 `ACCESS_TOKEN` 隔离注入、按账号隔离 `CODEX_HOME` 与轮初 401 强制刷新恢复、接入 Codex `final_answer` 实时 `onTextDelta` 流式预览），并修复正式版 APK 缺少 `assets/harness/codex-model-catalog.json` 模型目录的问题。0.19.0（2026-12-26）合入社区贡献者 `@shenjiayee` 的三项 PR：支持 ChatGPT 订阅供应商（原版 Native 内核，#14）、统一章节/笔记/卷/技能引用宽松解析并补齐 `write_note` 分类名解析（#16）、修复 Android 助手页收起软键盘后输入栏悬空与再次弹出遮挡（#17，由 `@mcxianyujun` 反馈 #13）。0.18.3（2026-12-16）合入 `@mcxianyujun` 的两项 PR：支持自定义云端嵌入/重排序模型 API（#10）与供应商自定义 HTTP 请求头（#11）。0.18.2 修复 AGY 内核 `ask_user` 工具重复注册导致的启动失败；0.18.1 针对原版创作助手运行时完成五项工具调用效率治理并重写 GitHub 主页 README.md / README_EN.md。

0.18.0（2026-12-08）将 `cli-harness-beta`（`0.18.0-cli-beta.1` ~ `beta.8`）的多内核能力转正合入 `main`，同步对接最新 `oh-story-claudecode`（v0.13.2）目录结构，并修复助手子智能体超时循环、写入后向量索引阻塞与 Chat 流式漏 `[DONE]` 假死问题。

0.17.0（2026-11-29）为 iOS 风格界面重构与四项交互修复正式版。0.16.0 处理 GitHub issue #6（设置页二级菜单系统返回键）和 #7（上下文按 Token 上限保留、超出时丢弃或生成摘要），见 docs/releases/v0.16.0.md 与下文“0.16.0 发布记录”。0.15.0-beta.1 曾作为预发布用于验证，0.15.0 正式版同代码、版本号去掉 beta 后缀。

上游对齐基线：保留的 `backend`/`frontend`/`desktop` 停在上游 v0.10.0（2026-08-16）。上游此后已到 v0.13.0，对比上游现状时要用 `gh api repos/syrizelink/OpenFic/...` 读最新代码，不要以本地这三个目录为准。

GitHub 仓库：

- 源码：https://github.com/tioners/OpenFicM
- 正式 Release：https://github.com/tioners/OpenFicM/releases/tag/v0.19.1
- 上游 OpenFic：https://github.com/syrizelink/OpenFic
- Skill/Agent 内容来源：https://github.com/zenstory-ai/oh-story-claudecode（原 worldwonderer/oh-story-claudecode）

仓库是从上游 OpenFic clone 出来的，历史上继承了上游全部 Git 标签（v0.2.0 到 v0.10.0），这些标签指向 syrizelink 的提交，不是 OpenFicM 的发布点。2026-10-02 已按"轻量标签 + `chore(main): release` 主题"精确识别并删除 31 个上游遗留标签（v0.2.0 到 v0.6.2、v0.7.1 到 v0.7.3、v0.9.1、v0.9.2、v0.10.0），本地只保留 OpenFicM 自己的注释标签；相关提交仍在 main 历史里，需要时用 `git tag <版本> <sha>` 即可恢复。远端仍留有 v0.5.0、v0.6.0、v0.7.1（都指向你自己的提交）与 v0.7.3（指向上游 7ea4437），`git fetch --tags` 会把它们拉回本地；打新版本标签前仍要先确认本地是否已有同名标签，否则会像 v0.7.3 那样把 Release 挂到上游代码上。v0.7.3 的 Release 页面因此指向上游提交，APK 资产本身是正确的；该版本已由 0.7.4 取代，不再修复。

## 2. 当前交付状态

- Git 分支：main
- 最新源码提交：本次 0.19.1 发布提交，以 v0.19.1 标签为准
- 本轮审查基线：c7e0619 feat(provider): 支持 ChatGPT 订阅接入 Codex 内核并补齐账号隔离与回归测试 (#12)
- Release 标签：v0.19.1
- Android applicationId：com.openfic.mobile（Kotlin/Manifest namespace 保留 com.openfic.mobile.beta）
- versionCode：37
- versionName：0.19.1
- 最低 Android：9.0，minSdk 28
- ABI：仅 arm64-v8a
- Release APK：仓库根目录 OpenFicM-Android-0.19.1.apk；APK 和密钥均被 Git 忽略
- 正式签名证书 SHA-256：c5dd7c047dc88fdeee64bd4311cddbe7ebc3ba60ea1485670b7543870dddf863

0.16.0 继续使用 0.7.0 的正式证书，可以直接覆盖升级；内容是设置页二级菜单的系统返回键和上下文保留策略，见 docs/releases/v0.16.0.md。0.15.0 是助手能力对齐上游的一版（联网搜索、网页读取、计划、附件、角色关系、笔记分类、技能管理）并修复 Responses 接口的 `reasoning_text` 400，见 docs/releases/v0.15.0.md。0.14.0 的内容是限流治理、`reasoning_content` 400 修复和与上游的一轮对齐，见 docs/releases/v0.14.0.md 与下文"0.14.0 发布记录"。0.13.1 是 0.13.0 的补充加固：用户仍贴出 `properties[N].value = "STRING"` 的 400，用旧算法模拟 build 智能体 22 个工具可完整复现该报错（说明来自旧包），因此新版在请求组装处再加 `sanitizeGeminiSchema` 递归清洗——参数表出现字符串等非对象值就地改写为 `{ type }`，并让失败提示能识别 Gemini 格式错误、直接引导核对版本，详见 docs/releases/v0.13.1.md。0.13.0 的三件事：夜间模式（调色板代理 + 按明暗缓存样式表）、断连执行记录（占位消息落盘 + 重试注入已完成写操作摘要）、Gemini 400 根因修复（`toGeminiSchema` 把 properties 映射当成 schema），见 v0.13.0.md。0.12.1 去掉关键词预判（v0.12.1.md），0.12.0 助手回复改为 Markdown 渲染（v0.12.0.md），0.11.0 见 v0.11.0.md（该版发布时本文件未同步，已补记）。更早：0.10.3 弹层与对话滚动修复（v0.10.3.md）、0.10.2 独占事务外键失效导致的孤儿数据（v0.10.2.md）、0.10.1 文风选择器统一（v0.10.1.md）、0.10.0 蒸馏后台化与供应商接口选择（v0.10.0.md）。

## 3. 功能清单

### 书架和写作

- 本地书架：新建、删除和打开作品。
- 卷管理：新建、重命名、删除；至少保留一卷。
- 章节管理：按卷分组，新建、重命名、删除和切换章节。
- 写作页默认预览模式，点击编辑后才进入正文输入框。
- 自动保存、后台保存、手动保存并返回预览。
- 输入法使用 resize 和焦点滚动，避免底部编辑区域被遮挡。
- 导出当前章节、当前卷或整本小说为 Markdown；导出前先保存草稿，然后从 SQLite 重新读取最新数据，通过 Android 系统分享面板交给用户保存或分享。

### 助手和 Agent

- 助手数据按作品隔离；切换书架作品后只显示该作品的会话和聊天记录。
- 支持新建、切换、删除会话，记录会话标题、模型和消息 Agent trace。
- 助手顶部显示当前作品、当前主智能体和当前模型，可切换模型。
- API 或 Agent 运行失败后保留原用户消息，支持重试；重试删除失败提示并复用原用户消息，不重复插入用户消息。
- 可以编辑历史用户消息；编辑点及其后续消息在 SQLite 独占事务中删除，再以新内容重新运行 Agent，保持线性上下文。
- Agent 具有工具权限、结构化提问、实时 trace、角色/世界书/章节工具和子智能体委派能力，不是只返回文本的聊天窗口。
- 基础 Agent/Skill 不再静态打进 APK；首次启动从 OpenFicM GitHub catalog 拉取并校验，oh-story 和 Lorn 内容也通过运行资源门禁按需安装，不执行远程脚本或 Hook。
- 章节变化后会触发角色和世界书的一致性检查，Agent 可根据创作内容变动更新设定资料；检查是提示词层的建议而不是运行时硬阻塞，未发现变化时不会追加额外模型请求。
- 是否委派子智能体由模型按任务判断，运行时不再强制。默认单次最大工具轮数 24 轮（可在“设置 → 上下文”调整为 6-60 轮），主智能体与其全部子智能体共享 `max(48, 单次轮数 × 2)` 次总模型请求预算，并配备 `LoopGuard` 重复调用与连续报错熔断、跨轮精简工具/技能记忆与子智能体分组预设。

### 设置和模型

移动端已导入桌面端主要设置分类：

- 通用
- 索引
- 上下文
- 工具权限
- 规则
- 技能
- 智能体
- 高级

供应商支持 OpenAI-compatible、Google Gemini 和 Anthropic 风格请求。OpenAI 兼容再分两套接口：`chat/completions`（默认，兼容性最好）与 `responses`（OpenAI 新接口），按供应商保存在 `providers.api_mode`，请求/响应映射在 `src/llm/responses-api.ts`。供应商配置包含 Base URL、API Key、接口与模型，支持从供应商 API 获取模型列表（点一条即添加）、单独删除或调整某个模型。API Key 使用 expo-secure-store，SQLite 不保存明文 Key；编辑供应商时 Key 留空表示保持原值。

### 文风系统

- 独立文风书库支持 TXT、Markdown 和 EPUB，兼容 UTF-8、UTF-16、GB18030/GBK；原文件和规范化正文保存在应用私有目录。
- 参考文风蒸馏按连续窗口分轮进行：每轮读取连续 24 章（无章节标题的书按每约 1,400 字符切段），分 4 批分析加 1 次合并，共 5 次模型请求；完整参考书不上传。
- "继续蒸馏"每次向后随机跳到未读区域再取一个窗口，单向递增不重叠，跳幅受"剩余的一半"和"4 个窗口"双上界约束，必然收敛到书尾；覆盖进度存在 `style.distillation.coverage.<sourceId>`。
- 多轮证据用增量演进合成：以上一版指南为基线并入本轮新证据，不全量重发历史备忘录，因此轮数不受上下文长度限制。
- 参考文风每本参考书只保留一份：`saveReferenceStyleProfile` 就地改写（版本号归一为 1），不再每轮插入新版本；启动迁移会把历史 V1/V2/V3 合并到最新一份，并把 `app_settings` 活跃选择与 `chapter_drafts.style_profile_id` 改指保留的那份。
- **外键陷阱（重要）**：`withExclusiveTransactionAsync` 会在 expo-sqlite 新开的连接上执行事务（`useNewConnection: true`），而 `PRAGMA foreign_keys` 是连接级开关、SQLite 默认关闭，项目只在主连接上打开过它——所以**独占事务里的 `ON DELETE CASCADE` / `ON DELETE SET NULL` 都不会生效**。历史上删参考书/章节/卷/作品因此留下过孤儿数据（表现为选择器里出现"参考书已删除"的文风）。写删除逻辑时必须显式删除子表，并在 `migrate()` 的幂等一致性修复里兜底。
- 断点记录所属窗口，中断续跑会重放同一段正文，不会复用旧备忘录去分析新窗口。
- 参考文风与作品无关，可跨作品选择，且每本参考书只有一份、反复蒸馏就地更新（0.9.0 起）；作者文风按作品隔离，并保存递增版本。
- 助手页和写作页都可选择创作文风；文风会注入主智能体和正文类子智能体。
- `write_chapter`/`edit_chapter` 保存 AI 原稿和所用文风；作者实际修改并保存后，可在预览页进化当前作品的作者文风。
- 完整用户操作和隐私说明见 `docs/USER_GUIDE.md`，0.9.0 发布亮点见 `docs/releases/v0.9.0.md`。

### 本地检索

- APK 不包含中文嵌入 GGUF 和重排 GGUF。首次启动从 Hugging Face 拉取到应用私有目录，临时文件完成大小和 SHA-256 校验后才安装。
- 运行资源完整后自动预热两个模型；高级设置不再提供手动预热/释放按钮，只显示状态和一键修复入口。
- llama.rn 在手机 CPU 上加载模型；本机没有 Hexagon SDK，所以当前构建日志显示 CPU-only，这是预期降级，不是构建失败。
- APK 仍包含 React Native、llama.rn 和应用所需的 arm64 原生库；运行资源层面不应出现 `.gguf`、OpenFicM/Lorn catalog 或 Agent/Skill 静态目录。

## 4. 代码结构

工作目录：C:\Users\hujiawei\OpenFic

### mobile-rn

- src/screens/projects-screen.tsx：书架和作品入口。
- src/screens/writing-screen.tsx：卷章目录、预览/编辑、保存和 Markdown 导出入口。
- src/screens/assistant-screen.tsx：作品级助手会话、模型选择、消息编辑和重试。助手消息用 `MarkdownView` 渲染，用户消息保持纯文本。
- src/markdown/markdown-parser.ts：markdown-it 的纯函数封装（`html: false`、`breaks: true`），解析失败退回单段纯文本；纯 JS 无原生依赖，可脱离 RN 在 Node 里断言。
- src/components/markdown-view.tsx：token → RN 组件。链接只放行 http/https/mailto，图片只显示占位不加载远程资源，代码块与表格横向滚动。
- src/screens/style-library-screen.tsx：参考书导入、文风蒸馏、参考文风与作者文风版本和作品级选择。
- src/screens/settings-screen.tsx、settings-category-screen.tsx：设置分类和设置项。二级页面是用 `activeCategory` 状态切出来的，不在导航栈里，系统返回键由 settings-screen.tsx 里的 `hardwareBackPress` 监听接管；以后新增这种“状态切出来的子页面”也要自己处理返回键。
- src/agent/runtime.ts：Agent 主循环、工具调用、结构化提问、子 Agent 协作和 trace。
- src/agent/context-budget.ts：对话历史的保留策略（纯函数）。按条数或按 Token 上限截取、规划哪一段并入摘要、组装摘要请求、Token 估算；读设置、调模型、写库在 runtime.ts 的 `prepareHistory`。摘要存在 `chat_sessions.context_summary_json`（`{ throughMessageId, content }`），靠 `throughMessageId` 是否还在历史里判断是否作废。
- src/agent/tools.ts：移动端本地工具定义和执行边界。新增工具时必须同步 `src/settings/config.ts` 的 `TOOL_CATALOG`（权限页与默认权限来自它），两边不一致会出现"有工具没权限项"。
- src/agent/tool-selection.ts：每个智能体实际拿到哪些工具（纯函数）。内容包里的 `toolNames` 白名单绑定在固定提交上，所以新增工具按"已有能力推导同类工具"下发：能列章节就能列卷，会写章节才带卷管理和文风工具。
- src/agent/context-pruning.ts：发请求前把较早的只读工具结果换成占位符（纯函数）；只改发出去的那一份，主循环里的 `messages` 保持完整。
- src/lib/text-match.ts：`edit_chapter` 局部替换用的文本匹配（纯函数），精确匹配失败时容忍空白差异。
- src/llm/client.ts：供应商请求、响应归一化、输出截断检测和 Gemini schema 兼容处理。`callModel` 支持 `minOutputTokens` 选项，供结构上必须长输出的步骤抬高预算下限；也支持外部 `signal`，用于取消在途请求（后台蒸馏的取消入口）。流式走 `expo/fetch`（RN 自带 fetch 拿不到响应流），超时按"空闲时长"计。
- src/llm/sse.ts：SSE 解析与四种协议的增量拼装（纯函数）。做法是把增量事件拼回非流式响应的形状，再交给 client.ts 现成的解析逻辑，截断检测等规则只维护一份。
- src/settings/app-update.ts：查询本项目 GitHub 最新 Release 并与 app.json 的版本比较。`compareVersions` 按段做数值比较，不依赖 expo-constants。
- src/data/database.ts：Expo SQLite 初始化、迁移和事务。
- src/data/repositories.ts：作品、卷、章节、角色、世界书、会话、消息、模型和设置仓储。
- src/data/style-repositories.ts、chapter-draft-repositories.ts：参考书/文风版本和 AI 原稿快照仓储。
- src/data/note-repositories.ts：笔记仓储。`volume_id`/`chapter_id` 都为空是整书笔记，只有卷是卷级，有章是章级；`resolveTarget` 会从章反查所属卷，避免归属不一致。
- src/screens/notes-screen.tsx：按整书/各卷/各章分组的笔记页，支持在任意层级新建与跨级移动。
- src/lib/export.ts：Markdown 导出；文件名清理、范围筛选、缓存文件和系统分享。
- src/search：本地全文、嵌入和重排索引。
- src/settings：默认设置、运行时 Agent/Skill 资源安装、Lorn 文风插件和 oh-story 内容更新。
- src/style/source-library.ts：TXT/Markdown/EPUB 安全导入、编码识别、正文规范化，以及章节/段落单元切分与窗口取样。
- src/style/sampling.ts：纯抽样逻辑（`nextSampleWindow`、`spreadIndices`）。不依赖 expo 或数据库，可用 `npx tsc --ignoreConfig` 单独转译后在 Node 里推演窗口走向。
- src/components/ui.tsx：通用 UI 控件。底部弹层一律用 `SheetBackdrop` 包裹，不要退回"Pressable 包住整个弹层 + 内容加 onStartShouldSetResponder"的写法，那会抢走 JS responder 并挡住内部 ScrollView。
- src/components：移动端通用 UI、错误提示、Agent trace 和输入控件。
- assets/models：运行时模型来源、许可证和哈希说明；大 GGUF 不应被 Git 追踪。
- android/app/build.gradle：Android 版本、签名环境变量和 Release 配置。
- scripts/build-release.ps1：清理旧 app 构建输出、拒绝内置 GGUF、执行正式签名、版本命名、可选 lineage 签名和 SHA-256 输出。

### 保留的上游目录

backend、frontend、desktop 是保留的 OpenFic 上游源码和兼容修复，移动端运行不依赖这些目录。除非用户明确要求修复桌面端，否则不要把移动端功能改动扩散到上游目录。

## 5. 关键设计决策

1. 本地优先：作品、章节、角色、世界书、索引和对话默认存手机；只有用户发起模型请求时才把必要上下文发给外部供应商。
2. 作品级会话：chat_sessions.project_id 是聊天隔离边界；助手不能因为切换作品而看到另一部书的历史。
3. 线性消息编辑：编辑历史消息会删除该条及后续消息，这是为了避免保留不再成立的 Agent 分支上下文。
4. 可恢复 Agent：失败消息作为 assistant 侧的任务未完成记录保存，RetryRequest 在界面内保存原消息和历史快照；重试不产生重复 user 行。
5. 预览优先：手机触屏容易误触，章节进入时先读预览，点击编辑后才显示输入控件。
6. 系统分享导出：导出文件写入 Expo cache，不申请外部存储权限，由 Android 分享/文件管理器决定最终保存位置。
7. Gemini schema：function declaration 的每个参数必须有 type；React Native 侧递归补齐缺失类型并清理不支持的 additionalProperties，修复 chapter_ref 导致的 400；工具回合还必须原样带回 Gemini thoughtSignature。
10. 输出截断不做静默降级：思考型模型的推理 Token 也计入 max_tokens，正文可能一个字都没返回。三个供应商分支都检查截断状态并抛出可操作的报错，不再让调用方只看到"内容为空"。
11. 重试以当前选中的模型为准：失败消息里记录的 modelId 只作兜底，否则用户换了可用模型后仍会打回出错的旧模型。
12. 应用版本读自 app.json，不引入 expo-constants 运行时依赖；该文件就是构建 APK 时使用的同一份配置。
8. 供应链限制：OpenFicM 基础 catalog 与 Lorn 移动目录绑定不可变提交 186e7b0f04a7b183161784262c3259d6b42785ea 并校验 SHA-256；oh-story 只按白名单读取 Markdown 并绑定 Release commit/tree/blob SHA，远程 Hook、脚本和 Git 配置不会执行。
9. 文风边界：参考书是全局本地资料，参考文风可跨作品，作者文风只属于单部作品；蒸馏只向用户供应商发送有界样本，完整原文件不上传。

## 6. 构建与验证

### 普通开发检查

在 mobile-rn 目录执行：

~~~powershell
npm ci
npm run type-check
~~~

当前 type-check 已通过。项目没有为本轮移动端功能新增自动化 UI 测试；继续开发时优先补仓储事务和导出纯函数测试，不要把测试写进没有既有测试基础的页面快照体系。

### 正式构建

正式签名文件不在仓库：

- C:\Users\hujiawei\.android\OpenFicM-release.p12
- C:\Users\hujiawei\.android\OpenFicM-release-credential.xml

credential.xml 是当前 Windows 用户可解密的本地凭据序列化文件。不要读取其密码并打印，也不要提交 p12、credential.xml、debug.keystore 或 APK。

安全构建方式：

~~~powershell
cd C:\Users\hujiawei\OpenFic\mobile-rn
$credential = Import-Clixml "$HOME\.android\OpenFicM-release-credential.xml"
$password = $credential.GetNetworkCredential().Password
$env:NODE_ENV = "production"
$env:OPENFICM_RELEASE_STORE_FILE = "$HOME\.android\OpenFicM-release.p12"
$env:OPENFICM_RELEASE_STORE_PASSWORD = $password
$env:OPENFICM_RELEASE_KEY_ALIAS = $credential.UserName
$env:OPENFICM_RELEASE_KEY_PASSWORD = $password
powershell -ExecutionPolicy Bypass -File .\scripts\build-release.ps1
~~~

脚本会先删除仓库内受路径校验保护的 android/app/build 生成目录，避免增量构建复用旧资源；生成 APK 后还会拒绝任何 .gguf 条目。成功时在仓库根目录生成 OpenFicM-Android-0.8.0.apk 并打印 SHA-256。没有四个 OPENFICM_RELEASE_* 变量时，app/build.gradle 会拒绝 assembleRelease；这是防止误用调试证书发布的有意保护。没有正式密钥时只运行 npm run android:apk:debug，并明确标为本地测试包。

### 已完成的校验

- npm run type-check：通过。
- 抽样算法验证：把 `src/style/sampling.ts` 用 `npx tsc --ignoreConfig` 转译后在 Node 里跑了 1000 次随机全流程，确认窗口无重叠、无回退、必然收敛到书尾；1200 章的书走向为第 1-24、100-123、180-203、293-316 章……共约 17 轮。
- Gradle assembleRelease：BUILD SUCCESSFUL。
- Release 脚本正式签名：成功。脚本末尾的 Get-FileHash 在从 Git Bash 嵌套调用 PowerShell 时会因 PSModulePath 丢失而报 CommandNotFoundException；APK 本身已生成并签名，改用 sha256sum 或在原生 PowerShell 会话中重跑即可。
- apksigner verify --verbose：Verifies，v2 签名方案通过，正式证书为 c5dd7c047dc88fdeee64bd4311cddbe7ebc3ba60ea1485670b7543870dddf863。
- aapt2：package com.openfic.mobile，versionCode 15，versionName 0.8.0，minSdk 28，targetSdk 36。
- APK ZIP：1220 个条目，内置 index.android.bundle，仅 arm64-v8a；不含 GGUF、OpenFicM/Lorn catalog 或 Agent/Skill 目录。
- APK 大小：132,543,620 字节（126.40 MiB）。
- APK SHA-256：CD7BE582655CC6A9D732BA0B186228A7EFF3513771AABF135AF9F5CC666A7486。
- 真机验证（红米 25102RKBEC，从 0.7.7 覆盖升级）：安装成功、数据保留、启动无 FATAL；笔记页三级分组正确渲染，整书级新建成功，跨级移动（整书 → 章）成功且分组即时更新。
- 真机验证（0.7.6 新功能）：高级设置的应用版本检查跑通，查到远端 v0.7.5、本机 0.7.6，正确显示"已是最新"而不是误报可更新；模型列表"查找模型"过滤正常（输入 grok 从 5 个筛到 2 个，计数显示 2/5）；参考书详情页正确显示当前默认模型名。
- 真机验证（蒸馏链路）：用《斗破苍穹》（540 万字）跑通 4/4 批次分析，断点带窗口正确续跑未重头开始，批次标签显示真实章号。汇总步骤仍未跑通，但失败模式已从误报的"模型返回的文风指南不能为空"变成 HTTP 层的准确报错，说明截断误判确实被修掉了。
- 未完成的真机验证：一次完整成功的蒸馏（含汇总落库和"继续蒸馏"轮次推进）。两套中转都在汇总这一步失败：公益中转 429 限流，openrouter 的 stealth/ox-alpha 返回 HTTP 200 + 非 JSON 响应体。都是服务端行为，不是应用缺陷；0.7.6 新增的响应体片段回显可以在下次复现时直接看到中转返回了什么。
- npm audit：报告 Metro 构建链的 image-size 高危 DoS 和 Xcode 构建链的 uuid 中危问题；它们不进入 APK，且 image-size 截至 2026-08-20 无上游修复版本。不要运行会把 Expo 57 降到 53 的 npm audit fix --force，等待 Expo/Metro 上游升级。

本轮未重跑 expo-doctor 与 0.7.1 时的 catalog 下载校验、verify-change/quality/security 检查；改动只涉及文风抽样、蒸馏流程、文风书库界面和文档，未触及供应链常量或原生依赖。

### 0.8.1 发布记录

- 修复 Issue #1：内容包 `resources/openficm-agent-catalog.json` 里内置智能体的 `toolNames` 白名单停留在笔记功能之前生成的版本，设置里开放笔记权限后仍无工具可调。修复提交 `186e7b0`（补齐白名单并重新生成目录）、`8dfeda4`（固定提交与两处校验值）、`edee329`（同步文档）。
- 标签 `v0.8.1` 为注释标签，指向 `edee329`；Release 资产 `OpenFicM-Android-0.8.1.apk`，132,543,476 字节（126.40 MiB），SHA-256 `AE9F7D7E141627ECEE0E9A5AFB942CAC5D3E84BA3003B131EB08AA0DA78159BD`。重新下载线上资产核对，与本地构建字节一致。
- 校验：Gradle assembleRelease BUILD SUCCESSFUL（2m16s，无 GGUF 条目）；apksigner v2 签名通过，证书 SHA-256 与 0.8.0 相同（`c5dd7c047dc88fdeee64bd4311cddbe7ebc3ba60ea1485670b7543870dddf863`），可覆盖升级；aapt2 报 package `com.openfic.mobile`、versionCode 16、versionName 0.8.1、minSdk 28、targetSdk 36、仅 arm64-v8a。
- `assets/index.android.bundle` 内含新固定提交 `186e7b0` 与两个新校验值，确认修复确实进了包。
- 未做真机安装验证。

### 0.9.0 发布记录

- 用户需求：参考文风每蒸一轮就多一个版本文件，希望每本参考书只保留一份、反复蒸馏在同一份上持续改进。行为变更提交 `685a4b8`（`saveReferenceStyleProfile` 就地更新、启动迁移合并旧版本、参考文风不再显示版本号、"重新开始"二次确认）。
- 迁移 SQL 用影子 SQLite 库实测：V1/V2/V3 合并为保留最新一份并把版本号归一为 1，`style.activeProfile.*` 与 `chapter_drafts.style_profile_id` 改指保留的那份，作者文风版本与无关设置不受影响，重复执行结果不变、外键检查通过。
- 标签 `v0.9.0` 为注释标签；Release 资产 `OpenFicM-Android-0.9.0.apk`，132,548,068 字节（126.41 MiB），SHA-256 `6DB5C618B1E17276C4465B7FAD5CD41FAEFAA8DA0AA3F912F3D59D8D99D5C0FA`。
- 校验：Gradle assembleRelease BUILD SUCCESSFUL（1m48s，无 GGUF 条目）；apksigner v2 通过，证书仍为 `c5dd7c04…`，可覆盖升级；aapt2 报 versionCode 17、versionName 0.9.0、minSdk 28、targetSdk 36、仅 arm64-v8a。
- `assets/index.android.bundle` 里能查到 `saveReferenceStyleProfile`/`styleProfileLabel`，新文案（"重新开始蒸馏""参考文风已更新"）在、旧文案（"保存为 V""参考文风版本"）已消失。Hermes 包内中文以 UTF-16LE 存储，按 UTF-8 搜会全部落空。
- 未做真机验证：升级后合并效果、续蒸是否就地更新、重新开始确认框都还只在代码与包级校验层面确认过。

### 0.10.0 发布记录

- 用户需求三条：蒸馏时界面被锁住要能后台继续；模型与供应商页要能选 OpenAI 新旧接口、获取模型后别再滚下去点保存、单个模型要能删。行为变更提交 `a5d0aad`。
- 验证（Responses 映射）：`npx tsc --ignoreConfig src/llm/responses-api.ts` 转译后在 Node 跑断言——input 条目（含丢弃无 call_id 的工具结果）、请求体字段（instructions/input/max_output_tokens/tools，且不混入 max_tokens 与 system 消息）、reasoning 与 output_text 解析、function_call 的字符串/对象两种 arguments、截断与 error 分支，全部通过。
- 验证（数据库）：影子 SQLite 库确认 providers 补列后旧行落到 `chat-completions`、重复执行跳过 ALTER、切换生效；deleteModel 只清指向被删模型的默认选择、只置空引用它的会话、供应商与其它模型不受影响、外键检查通过。
- 静态检查：`npm run type-check` 通过；额外用 `--noUnusedLocals --noUnusedParameters` 确认无未使用代码与参数。
- 构建：Gradle assembleRelease BUILD SUCCESSFUL（1m54s，无 GGUF 条目）；apksigner v2 通过、证书仍为 `c5dd7c04…`；aapt2 报 versionCode 18、versionName 0.10.0、minSdk 28、仅 arm64-v8a。
- Release 资产 `OpenFicM-Android-0.10.0.apk`，132,574,080 字节（126.43 MiB），SHA-256 `5DF7A7DCA5D994F04489F4DBE127AD634178E67892257F84D8F27B86C6028AD2`。
- 包内核对：中文文案（"正在蒸馏《""已取消本次请求""编辑供应商""点一条就加进该供应商"）按 UTF-16LE 命中，纯 ASCII（`/responses`、`max_output_tokens`、`function_call_output`、`incomplete_details`、`Responses API`）按 1 字节命中——Hermes 只对含非 ASCII 的串用 UTF-16，搜 APK 时两种编码都要试，否则会误判成"没打进包"。旧文案"正在保存参考文风版本"已消失。
- 未做真机验证：后台蒸馏与取消、断点续跑、Responses 接口真实连通、模型一键添加/删除/改参数都还只在代码与包级校验层面确认过。

### 0.10.1 发布记录

- 用户反馈：写作页选择文风时出现多条同名项，怀疑是没合并干净的 V1/V2/V3；且选择器不显示内容，无法判断是否同一份。修复提交 `009f27e`。
- 排查结论（下次不必重复怀疑）：`listStyleProfiles` 直接返回数据库行，没有客户端拼接；`style_profiles` 自 0.7.4 引入，`series_id` 一直是 `reference-<sourceId>`（0.7.4/0.7.5/0.8.0/0.9.0 一致）；导入按文件字节 SHA-256 判重且 `style_sources.content_hash` 有 UNIQUE 约束，同一个文件重复导入会被拒绝。所以多条同名项只能是内容不同的多份文件，各自一份参考文风。
- 修复：写作页与助手页内联选择器收敛为 `src/components/style-profile-picker.tsx`，每行显示来源格式/字数、蒸馏轮次与覆盖进度、指南预览，并提供“全文”只读预览；`src/style/profile-options.ts` 统一装载文风+参考书+覆盖进度；文风书库标注“同名 N 份”并解释来源。
- 静态检查：`npm run type-check` 与 `--noUnusedLocals --noUnusedParameters` 均通过。
- 构建：Gradle assembleRelease BUILD SUCCESSFUL（1m55s，无 GGUF 条目）；apksigner v2 通过、证书仍为 `c5dd7c04…`；aapt2 报 versionCode 19、versionName 0.10.1、minSdk 28、仅 arm64-v8a。
- Release 资产 `OpenFicM-Android-0.10.1.apk`，132,580,032 字节（126.44 MiB），SHA-256 `DE810DDC3F525A1A6E8564425738E1AC585135B82394197D6E79ED451626AB9E`。
- 包内核对：新文案（“份同名参考文风，来自多次导入的不同文件”“只读预览”“还没有可选文风”）按 UTF-16LE 命中；旧内联选择器的专属文案“当前作品作者文风”“仅遵循作品设定和本轮要求”已消失，可确认两个页面都换成了共用组件。
- 未做真机验证：选择器在真机上的排版（三行元信息 + 预览）、同名提示与“全文”预览都还只在代码与包级校验层面确认过。

### 0.10.2 发布记录

- 用户反馈：删掉参考书后参考文风还在，选择器里出现多条同名项（其中几条标注“参考书已删除”）。修复提交 `49135a2`。
- 根因（已用 expo-sqlite 源码与影子库双向确认）：`withExclusiveTransactionAsync` 通过 `Transaction.createAsync` 用 `useNewConnection: true` **新开一条连接**执行事务（node_modules/expo-sqlite/src/SQLiteDatabase.ts:787），整包（JS 与 Android 源码）都没有设置过 `PRAGMA foreign_keys`，而它是连接级开关、SQLite 默认关闭。主连接上的 `PRAGMA foreign_keys = ON` 管不到这条新连接，于是独占事务里的 `ON DELETE CASCADE` / `SET NULL` 全部失效。
- 影子库验证（外键显式关闭模拟那条连接）：旧 SQL 删参考书后留下 `style_profiles` 孤儿与悬空草稿引用；旧 SQL 删章节留下草稿与悬空的 `notes.chapter_id`；旧 SQL 删作品留下卷/章/草稿/笔记/角色/世界书/对话/向量块/作者文风共 12 类残留。新 SQL 全部清零，且保留 `__none__`、保留跨作品的参考文风。
- 一致性修复验证：构造“健康数据 + 用户机器上的孤儿”混合库，一次执行后孤儿全清、健康数据未动、笔记按设计上浮（章级→卷级→整书级）、活跃选择只清悬空项、重复执行结果不变。
- 静态检查：`npm run type-check` 与 `--noUnusedLocals --noUnusedParameters` 通过。
- 构建：Gradle assembleRelease BUILD SUCCESSFUL（1m51s，无 GGUF）；apksigner v2 通过、证书仍为 `c5dd7c04…`；aapt2 报 versionCode 20、versionName 0.10.2、minSdk 28、仅 arm64-v8a。
- Release 资产 `OpenFicM-Android-0.10.2.apk`，132,589,940 字节（126.45 MiB），SHA-256 `2BA81DC02C09101549B38108E1C81FA1EF73AE260CB12500F42B97EB59A0442B`。
- 未做真机验证：升级后首次启动的清理结果（用户机器上那两条“参考书已删除”的文风应消失）、删参考书/卷/章/作品是否确实不留残留，都要在真机上确认一次。

### 0.10.3 发布记录

- 用户反馈（GitHub issue #2、#3）：世界书条目编辑内容变长后“保存”按钮消失、无法保存；助手对话页进入、发送、任务完成、切页回来时频繁跳回顶部。修复提交 ce4442b。
- 根因与修法：只有 maxHeight 的弹层里滚动容器默认 flexShrink 为 0，长内容被顶出可视区且滚不动，世界书、角色、结构化提问、助手页选择器、设置页模型/供应商弹层、写作页目录统一补 flexShrink: 1（笔记页与文风库此前已修）；助手页 load() 每次聚焦与 revision 变化都进整屏 loading、卸载重建 FlatList 导致滚动归零，改为仅切换作品时显示 loading，进入定位最新、仅底部跟随、切页保留位置，并新增“回到最新消息”悬浮按钮。
- 静态检查：npm run type-check 与 --noUnusedLocals --noUnusedParameters 通过。
- 构建：Gradle assembleRelease BUILD SUCCESSFUL（1m52s，583 个任务，无 GGUF 条目）；apksigner v2 通过、证书仍为 c5dd7c04…；aapt2 报 versionCode 21、versionName 0.10.3、minSdk 28、targetSdk 36、仅 arm64-v8a。
- Release 资产 OpenFicM-Android-0.10.3.apk，132,591,768 字节（126.45 MiB），SHA-256 C519D1E444425614669F7782E63C9E4647F35C1099E9780F1AC2EDFA2A8CB47E。
- 包内核对：Hermes bundle（4,817,492 字节）按 1 字节命中全部 7 个新标识（jumpToBottom、sheetListScroll、questionScroll、formScroll 两处、modelSheetScroll、editSheetScroll、directoryListScroll），确认修复已进包。
- 未做真机验证：进入定位最新、仅底部跟随、切页保留位置、悬浮按钮、长世界书条目保存、设置页与写作页弹层滚动都要在真机上确认一次。

### 0.19.1 发布记录（2026-12-26，正式版）

- 目标：落地 Issue #12（ChatGPT 订阅接入 Codex 内核，设计稿由 `@shenjiayee` 贡献），同时修复此前正式版 APK 漏打 `assets/harness/codex-model-catalog.json` 导致手机端下载完 Codex 增量包后仍无法启用的问题。
- 合入内容：
  1. 固化 `codex-model-catalog.json` 入包（`9df41fa`）：从固定上游 `openai/codex@3d86e43b`（`rust-v0.172.0`）提取 `models.json` 经 `buildCodexMobileCatalog` 清洗入库并解除 `.gitignore` 忽略，在 `test-cli-experimental-release.mjs` 增加资产与 `tool_mode === "direct"` 门禁校验；新增 `HarnessModule.ensureSubscriptionModelInCatalog` 为不在静态目录内的新订阅模型动态注入 `use_responses_lite: true` 目录项。
  2. 原生共享凭据与子进程隔离注入（`9df41fa`、`c7e0619`）：新增 `ChatGptCredentialStore.kt` 在 `MainApplication` 单例注入 `OpenFicMPackage` 与 `HarnessPackage`，支持按账号 `ref` 分桶串行刷新、应用内代理继承、退出登录代数（`generation`）校验与强杀关联 Codex 进程，以及 `forceRefresh` 轮初 401 强制刷新；`HarnessModule.start` 直接向子进程注入 `ACCESS_TOKEN` 并纳入 `Session.secrets` 整行脱敏。
  3. JS 内核策略、运行时隔离与流式增量（`c7e0619`）：放行 `chatgpt_subscription` + `codex`，生成 `[model_providers.openai_chatgpt_plan]` 配置（锁定官方地址、关闭 WebSocket、拒绝自定义请求头）；订阅 `scope` 纳入 `provider.id` 实现跨账号隔离；接入 Codex `final_answer` 实时 `onTextDelta` 流式回显并过滤 `commentary` 草稿。
- 正式版标识：从 `feat/chatgpt-subscription-codex` 快进合入 `main`，`versionCode` 升至 `37`，`versionName` 为 `0.19.1`，包名保持 `com.openfic.mobile`。
- 验证：`npm run type-check`、`npx tsc --noEmit --noUnusedLocals --noUnusedParameters`、`npm run test:harness`（11 组 155 项断言全绿）及桌面端真实 `codex app-server` 本地回环三场景冒烟测试全部通过。手机端 `rust-v0.172.0` ARM64 增量包直连 OpenAI 线上预览接口待真机确认。
- 构建：PowerShell 执行 `scripts/build-release.ps1`，Gradle `assembleRelease` BUILD SUCCESSFUL（1m52s，584 个任务，无 GGUF 条目）；`apksigner` v2 通过、正式证书仍为 `c5dd7c04…`；`aapt2` 报 package `com.openfic.mobile`、versionCode 37、versionName `0.19.1`、application-label `OpenFicM`、targetSdk 36、仅 `arm64-v8a`。
- Release 资产 `OpenFicM-Android-0.19.1.apk`，71,073,001 字节（67.78 MiB），SHA-256 `92CEAD43B9D321C0D651F589736F3FF57E26DBF25D741BFF03201420A44BC0C8`。
- 包内核对：包内 1227 个条目，含 `assets/harness/codex-model-catalog.json`（648,610 字节）；Hermes bundle（5,373,388 字节）命中 `openai_chatgpt_plan`、`chatgptSubscription`、`ACCESS_TOKEN`、`forceSubscriptionRefresh`、`0.19.1`；DEX 命中 `ChatGptCredentialStore`、`ChatGptAccessTokenLease`、`ensureSubscriptionModelInCatalog`、`stopSessionsForCredential`。

### 0.19.0 发布记录（2026-12-26，正式版）

- 目标：合入社区贡献者 `@shenjiayee` 的三个 PR（#14 ChatGPT 订阅 Provider Native 内核、#16 章节/笔记/卷/技能引用宽松解析、#17 Android 助手页软键盘避让修复，#13 由 `@mcxianyujun` 反馈），补齐 `write_note` 分类名解析，并保持 Issue #12 开启以继续追踪 Codex 内核订阅适配。
- 合入内容：
  1. PR #17（`24d4158`）：`assistant-screen.tsx` 新增 Android 专用 `AssistantKeyboardArea`，按软键盘顶部坐标与聊天区外层容器实测底边计算重叠占位高度，收起键盘归零（已真机验证通过）。
  2. PR #16（`dca6d47`）+ 补齐提交（`8c46ddb`）：新增 `src/agent/record-lookup.ts`、`lookupReferenceCandidates` 与 `findSkillByReference`，统一章节、笔记、卷和笔记分类（含 `write_note` 的 `category_id`）的 ID 优先 + 标题回退与引号剥离解析，原版与 CLI 内核 `activate_skill` 支持忽略大小写/空白差异并返回可用技能清单。
  3. PR #14（`84664e2`）：新增 Android 原生 `ChatGptSubscriptionModule.kt`（系统浏览器 OAuth + PKCE、`127.0.0.1` 回调 `state` 校验、JWKS RS256 `id_token` 验签、Keystore AES-GCM `noBackupFilesDir` 凭据存储、官方 `/v1/responses` 流式转发与额度错误分类）与 `chatgpt_subscription` 供应商界面及流式正文增量展示；`assertKernelCompatibility` 限定订阅当前仅支持 Native 内核；顺手修复 `edit_chapter` 空串可选参数误判。
- 正式版标识：`versionCode` 升至 `36`（同步 `app.json` 与 `build.gradle`，移除 `openficmParallelInstall` 重复写死的 `versionCode 36`），`versionName` 为 `0.19.0`，包名保持 `com.openfic.mobile`。
- 验证：`npm run type-check`、`npx tsc --noEmit --noUnusedLocals --noUnusedParameters`、`npm run test:harness`（11 组 148 项断言全绿）全部通过。PR #17 已由社区真机验证，PR #14 登录链路未在本地重跑真机实测。
- 构建：PowerShell 执行 `scripts/build-release.ps1`，Gradle `assembleRelease` BUILD SUCCESSFUL（2m02s，584 个任务，无 GGUF 条目）；`apksigner` v2 通过、正式证书仍为 `c5dd7c04…`；`aapt2` 报 package `com.openfic.mobile`、versionCode 36、versionName `0.19.0`、application-label `OpenFicM`、targetSdk 36、仅 `arm64-v8a`。
- Release 资产 `OpenFicM-Android-0.19.0.apk`，70,885,564 字节（67.60 MiB），SHA-256 `34543EA4B7256466CE499F0192F514686F33840FEB050177F261AA1AA44EFDD1`。
- 包内核对：Hermes bundle（5,368,184 字节）命中 `OpenFicMChatGptSubscription`、`chatgpt_subscription`、`additional_tools`、`OpenFicMChatGptDelta`、`resolveChapterReference`、`resolveNoteCategoryReference`、`lookupReferenceCandidates`、`findSkillByReference`、`AssistantKeyboardArea`；`classes2.dex` 命中 `ChatGptSubscriptionModule`。

### 0.18.3 发布记录（2026-12-16，正式版）

- 目标：合入社区贡献者 `@mcxianyujun` 的两个 PR，支持自定义云端嵌入/重排序模型 API（#10）与供应商自定义 HTTP 请求头（#11），并同步发布说明与主页鸣谢。
- 合入内容：
  1. PR #10（`7b86404`）：新增 `src/search/remote-models.ts`、`src/screens/retrieval-models-section.tsx`、`src/settings/index-requirements.ts`，支持 OpenAI 兼容 / Cohere / Gemini 云端嵌入与通用 / Voyage / DashScope 原生 / NVIDIA NIM 云端重排，新增 `index.embeddingSignature` 隔离模型向量与按需拉取本地模型（启动页可跳过本地 GGUF）。
  2. PR #11（`a40a323`）：新增 `src/llm/custom-headers.ts`，供应商自定义 HTTP 请求头存 Android SecureStore，接入原生四条模型调用链路、拉取模型列表及 Codex CLI `http_headers`。
- 正式版标识：`versionCode` 升至 `35`（同步 `app.json` 与 `build.gradle`），`versionName` 为 `0.18.3`，包名保持 `com.openfic.mobile`。
- 验证：`npm run type-check`、`npx tsc --noEmit --noUnusedLocals --noUnusedParameters`、`npm run test:harness`（11 组测试全绿，含 `test-cloud-retrieval.mjs` 13 项与 `test-custom-headers.mjs` 6 项）全部通过。未做真机实测。
- 构建：PowerShell 执行 `scripts/build-release.ps1`，Gradle `assembleRelease` BUILD SUCCESSFUL（1m58s，584 个任务，无 GGUF 条目）；`apksigner` v2 通过、正式证书仍为 `c5dd7c04…`；`aapt2` 报 package `com.openfic.mobile`、versionCode 35、versionName `0.18.3`、application-label `OpenFicM`、targetSdk 36、仅 `arm64-v8a`。
- Release 资产 `OpenFicM-Android-0.18.3.apk`，70,850,388 字节（67.57 MiB），SHA-256 `CC9FF5E75DB06CBDB7F0CA24C4426F8F1CAC98E2EC074061D523D80C9DBAF9E7`。
- 包内核对：Hermes bundle（5,353,940 字节）命中 `embedTexts`、`rerankDocumentsRemote`、`index.embeddingSignature`、`openfic.provider.headers.`、`mergeRequestHeaders`、`http_headers`。

### 0.18.1 发布记录（2026-12-08，正式版）

- 目标：解决原版手机助手相较上游 OpenFic 工具调用次数过多、易撞上限、跨轮失忆重查的问题，并重写 GitHub 主页 `README.md` / `README_EN.md`。
- 五项运行时效率治理：
  1. `src/agent/tool-helpers.ts` & `src/agent/tools.ts`：`list_chapters` / `list_world_entries` 增加非空白字符字数（`character_count`）与有预算上限的预览；`read_chapter` / `read_character` / `read_world_entry` 支持按名称/标题直读并在同名冲突时返回候选 ID。
  2. `src/agent/context-pruning.ts` & `src/agent/context-budget.ts`：`pruneToolOutputs` 阈值升至 100k（按 Token 模式动态放大至最高 300k）、保留最近 10 条、跳过 <600 字符短结果、改为最旧起逐条增量裁剪并使用中性不诱导重读的占位符；`fitToolOutputs` 改为 `10 → 6 → 3 → 1` 渐进降级。
  3. `src/agent/agent-policy.ts`、`src/settings/oh-story-updater.ts`、`src/agent/runtime.ts`、`src/screens/settings-category-screen.tsx`：剥离只读探索类子智能体的写作技能与 `activate_skill`；收敛激进提示词；新增“委派子智能体分组”设置（`agent.subagentPreset`：`builtin` / `oh-story` / `all`，默认 `builtin` 并保留自定义子智能体）；无可用技能或子智能体时不暴露对应工具 schema。
  4. `src/agent/loop-guard.ts`、`src/agent/runtime.ts`、`src/screens/settings-category-screen.tsx`：单次最大工具轮数默认 24（支持 `6-60` 配置 `agent.maxIterations`），总模型请求预算按 `max(48, maxIterations × 2)` 扩展，子智能体独立封顶 15 轮；新增 `LoopGuard` 对同参数只读重复调用逐级“放行 → 告警 → 拦截 → 熔断”并检测连续报错/拦截空转。
  5. `src/agent/turn-memory.ts`、`src/types.ts`、`src/agent/runtime.ts`、`src/screens/assistant-screen.tsx`：消息元数据持久化 `turnMemory`（工具摘要 + 激活技能），跨轮注入系统提示词并在预算内重放最近激活技能，外部修改章节触发一致性标记时自动提示对应缓存失效。
- 正式版标识：`versionCode` 升至 `33`，`versionName` 为 `0.18.1`，包名保持 `com.openfic.mobile`。
- 验证：`npm run type-check`、`npx tsc --noEmit --noUnusedLocals --noUnusedParameters`、`npm run test:harness`（9 个测试脚本共 122 项断言，含新增 `test-agent-efficiency.mjs` 8 项测试）全部通过。未做真机实测。
- 构建：PowerShell 7 执行 `scripts/build-release.ps1`，Gradle `assembleRelease` BUILD SUCCESSFUL（1m58s，584 个任务，无 GGUF 条目）；`apksigner` v2 通过、正式证书仍为 `c5dd7c04…`；`aapt2` 报 package `com.openfic.mobile`、versionCode 33、versionName `0.18.1`、application-label `OpenFicM`、targetSdk 36、仅 `arm64-v8a`。
- Release 资产 `OpenFicM-Android-0.18.2.apk`，70,783,604 字节（67.50 MiB），SHA-256 `2D2DE583E9BD8CA99B4480BF564AA24EE131C558239D68AD98814041D28350EF`。
- 包内核对：Hermes bundle（5,287,164 字节）命中 `turnMemory`、`agent.maxIterations`、`agent.subagentPreset`、`character_count`、`resolveAgentIterationBudget`、`formatCrossTurnMemoryForPrompt`。

### 0.18.0 发布记录（2026-12-08，正式版）

- 目标：将 `cli-harness-beta`（`0.18.0-cli-beta.1` ~ `beta.8`）的多内核创作助手转正合入 `main`；移除助手页与供应商页的 CLI 实验版提示，仅保留可更换内核说明；修复最新 `oh-story-claudecode`（v0.13.2）拉取失败；修复助手运行到“Explore 正在协作”反复超时与写入后卡死无响应。
- `oh-story-claudecode` 适配：上游仓库已迁移至 `zenstory-ai/oh-story-claudecode`，且 `v0.13.2` 删除了 `skills/story-setup/references/opencode/agents/*.md`，统一使用 `skills/story-setup/references/templates/agents/*.md`。`src/settings/oh-story-updater.ts` 更新 `REPOSITORY` 并新增 `resolveOhStorySourcePaths`，优先匹配 `templates/agents/`、兼容回退 `opencode/agents/`，同时保留 `package.source = "oh-story-claudecode"` 兼容本地已安装包。
- 超时与卡死治理四项：
  1. `src/agent/runtime.ts`：`delegate_agent`（及 `evolve_author_style`）内部的模型超时/网络/限流/用户取消不再被父级 `catch` 吞成普通工具错误喂回主智能体，直接终止并暴露真实报错，避免无限循环重派 `Explore`；任意工具在 `signal.aborted` 时也不再吞掉取消信号。
  2. `src/search/indexer.ts` & `src/agent/tools.ts`：`searchProjectKnowledge` 检索前触发的 `indexProject` 增加 8 秒 / 24 块预算与 `AbortSignal` 取消检查，跳过超大单源避免阻塞其他变更源，解决写入或导入章节后同步 CPU 嵌入长时间无响应（手动“重建当前作品索引”不设预算，仍完整重建）。
  3. `src/llm/sse.ts`：`openai-chat` 收到非空 `finish_reason` 后开启 3 秒宽限期，若中转站漏发 `[DONE]` 且保活连接，宽限期后直接收束并返回已完成回复/工具调用，不再白等 120 秒请求超时。
  4. `src/data/database.ts` & `src/screens/assistant-screen.tsx`：主连接补上 `PRAGMA busy_timeout = 5000`，`persistTrace` 改为串行队列落盘，避免与写入工具的独占事务争锁。
- 正式版标识：`applicationId` 恢复为 `com.openfic.mobile`（Kotlin/Manifest `namespace` 保留 `com.openfic.mobile.beta`），`versionCode` 升至 `32`（高于 `0.17.0` 的 `31`），`versionName` 为 `0.18.0`，应用名恢复为 `OpenFicM`；移除 `cli-experimental-notice.tsx` 和 `cli-experimental.ts`。
- 验证：`npm run type-check`、`npx tsc --noEmit --noUnusedLocals --noUnusedParameters`、`npm run test:harness`（8 个脚本共 114 项离线回归测试，含新增的 `test-oh-story-updater.mjs` 4 项与 `test-llm-streams.mjs` 漏 `[DONE]` 宽限测试）全部通过。未做真机实测。
- 构建：PowerShell 7 执行 `scripts/build-release.ps1`，Gradle `assembleRelease` BUILD SUCCESSFUL（2m15s，584 个任务，无 GGUF 条目）；`apksigner` v2 通过、正式证书仍为 `c5dd7c04…`；`aapt2` 报 package `com.openfic.mobile`、versionCode 32、versionName `0.18.0`、application-label `OpenFicM`、targetSdk 36、仅 `arm64-v8a`。
- Release 资产 `OpenFicM-Android-0.18.0.apk`，70,754,304 字节（67.48 MiB），SHA-256 `83D614EB862BB1C9DF6558A269D90D276EFD4F447CAC80859CD23EC55028D633`。
- 包内核对：Hermes bundle（5,257,860 字节）命中 `zenstory-ai/oh-story-claudecode`、`templates/agents`、`grace-expired`、`busy_timeout`（UTF-16LE）；`CliExperimentalNotice` 与 `CLI_EXPERIMENT_WARNING` 已消失。

### 0.17.0 发布记录（2026-11-29，正式版）

- 同代码的 0.17.0-beta.1 经用户真机试用通过后发布：只把版本号改为 `0.17.0`、versionCode 31，无其它代码改动。工作分支 `feat/beta-0.17` 快进合入 main 后在 main 上打标签 `v0.17.0`。
- 构建：直接 `assembleRelease --no-daemon`（没有 clean），BUILD SUCCESSFUL（1m33s，583 个任务，无 GGUF）；apksigner v2 通过、证书 `c5dd7c04…`；aapt2 报 versionCode 31、versionName 0.17.0、仅 arm64-v8a。
- Release 资产 `OpenFicM-Android-0.17.0.apk`，132,957,652 字节（126.80 MiB），SHA-256 `FAA710B61B2BB9D3C8EC11E9BD5DEA92F088BBEB11ABEF26C5401D6BE6145A03`；包内 1220 个条目，Hermes bundle（5,183,376 字节）命中本版新增字符串。
- 仍待跟进：“助手输入框偶尔被键盘挡住”未找到确定触发路径，本版未改；用户若再反馈，按发布说明里的方式收集操作步骤。

### 0.17.0-beta.1 发布记录（2026-11-29，预发布）

用户反馈四点：进助手页不显示最新消息；笔记/助手输入框被键盘遮挡；笔记、世界书、角色输入框在深色下是黑字、浅色下反而变白；写作预览缺少上一章/下一章。并要求"如有必要按 iOS 风格重构 UI"。

根因与修法：

- 助手不定位到最新：FlatList 在内容没布局完时 `scrollToEnd`，长对话里被估算高度骗到一半。改为 `inverted` 倒序列表——偏移 0 就是最新消息，进入、切换、新消息天然在底部；按 `activeSession.id` 设 `key`，换对话整表重建。`handleListScroll` 里距底 = `-contentOffset.y`。
- 输入框颜色：`Field` 之前让调用方的 `style` 整体覆盖默认样式，笔记内容、世界书说明/条目、角色设定这些传了 `style` 的输入框根本没有文字颜色，跟随系统默认色。现在合并样式并显式给 `color`。另外页面根组件都不订阅主题，切换模式后整页停在旧颜色——现在每个 Screen 与 `Header`、`Field`、`MarkdownView` 都调用 `useResolvedScheme()`；`MarkdownView` 的 `useMemo` 依赖加入明暗（解析结果里带着渲染期颜色）。
- **不要**给 `NavigationContainer` 加 `key={scheme}` 来重挂：主题一换就会被弹回书架标签、设置页二级菜单全部丢失（之前工作区里那版未提交改动就是这么写的，已改掉）。
- 键盘遮挡：笔记编辑弹层原先只是一个普通 ScrollView，没有任何避让。改为与角色/世界书相同的结构：`KeyboardAvoidingView behavior="height" automaticOffset` 包住弹层，内部用 `KeyboardAwareScrollView`。编辑弹层不再支持点遮罩关闭，避免打字时误触丢内容。
- 上一章/下一章：`orderedChapters`（卷序→章序拍平）算出相邻章节，预览底部常驻导航条（上一章标题 / 目录 / 下一章标题），走与目录选章相同的 `selectChapter`，保存规则一致；切章后预览回到顶部。
- iOS 风格重构的范围是**设计令牌 + 共享组件 + 六个主要页面**：`theme.ts` 调色板改为 iOS 分组色系、圆角梯度 `radius.xs/sm/md/lg/xl = 6/8/12/16/22`；`ui.tsx` 重做 `Header`（大标题 + 副标题 + "返回"）、新增 `IconButton`/`Card`/`SectionTitle`/`Sheet`/`SheetHeader`（抓手条）、`Button` 支持 `size="small"`/`icon`/`style`；书架、助手、写作、笔记、角色、世界书六个页面重排为分组卡片。设置、文风库、联网搜索三个页面只补了主题订阅，沿用原布局，只继承新调色板和共享组件——**尚未按新布局重做**。
- 助手页头部由"作品 / 智能体 / 文风 / 对话"四条横栏合并为一条三个胶囊（对话、模型、文风）。

验证：`npx tsc --noEmit --noUnusedLocals --noUnusedParameters` 通过。**未做真机验证**——键盘避让、倒序列表在 Android 上的实际表现、以及"助手输入框偶尔被遮"（未能从代码里复现出确定的失败路径，本次只修了确定性的笔记弹层）都需要装机确认。

- 发布形态：预发布（`--prerelease`），从工作分支 `feat/beta-0.17` 打标签 `v0.17.0-beta.1`，versionCode 30、versionName `0.17.0-beta.1`；应用内更新检查读 `/releases/latest`，稳定版用户不会被提示升级。真机确认无误后同代码去掉 beta 后缀发 0.17.0 正式版，并把分支快进合入 main。
- 构建：按第 7 节的方式内联设置签名变量后直接调 `gradlew.bat -I gradle\mirrors.init.gradle assembleRelease --no-daemon`，BUILD SUCCESSFUL（5m57s，583 个任务，无 GGUF）；apksigner v2 通过、证书 `c5dd7c04…`；aapt2 报 versionCode 30、versionName 0.17.0-beta.1、targetSdk 36、仅 arm64-v8a。
- Release 资产 `OpenFicM-Android-0.17.0-beta.1.apk`，132,957,668 字节（126.80 MiB），SHA-256 `DF1C4E83B893DBBC0A571F6C497CAEB588BFBD7ABB86AFF78AE410D80B7BC62C`；包内 1220 个条目，Hermes bundle（5,183,376 字节）命中本版新增字符串。
- **不要对这套工程跑 `gradle clean`**：它会把 node_modules 里各库的 `android/build` 生成产物一起清掉，而清理阶段里 `:app:externalNativeBuildCleanDebug` 会在代码生成之前重跑 CMake，直接 BUILD FAILED（缺 `react_codegen_*` / `appmodules` 的 jni 目录）。发布前只删 `android/app/build`（发布脚本的做法），或什么都不删直接 `assembleRelease`。
- 仓库根目录另有一个调试证书的本地测试包 `OpenFicM-Android-0.16.0-ui-preview.apk`（构建于改动完成后、升版本号之前，未发布、未入库），可以删除。

### 0.16.0 发布记录

- 用户反馈（GitHub issue #6、#7，提交者 XKPU）：设置页二级菜单按系统返回键直接退到桌面；上下文只能按消息条数保留，希望能按模型的上下文 Token 数限制，并在达到上限时可选丢弃或 LLM 摘要。提交 `afa1b90`（返回键）、`12e7325`（上下文）、`8c393fc`（版本号）。
- 返回键根因：设置的二级页面是 `activeCategory` 状态切出来的，导航栈里没有可回退的路由，系统返回落到默认行为。RN 0.86 在 targetSdk 36 下由 `ReactActivity` 的常开 `OnBackPressedCallback` 把预测性返回转给 JS，所以 `BackHandler` 的 `hardwareBackPress` 在开启 `enableOnBackInvokedCallback` 时仍然有效（已读 node_modules 里的 ReactActivity.java 确认）；代价是这类页面没有预测性返回的预览动画。
- 上下文：新增 `context.limitMode`（`count`/`tokens`）、`context.tokenLimit`（4000 到 2000000，默认 128000）、`context.overflow`（`drop`/`summarize`），默认值与旧行为一致。按 Token 时消息额度 = (上限 − 模型输出上限) × 0.9 − 工具定义；历史额度再扣系统提示词、已激活技能指令和摘要预留。主循环里每次发请求前用 `fitToolOutputs` 兜底。摘要接在系统提示词末尾，不占 user/assistant 轮次。
- 顺手的行为修正：`pruneToolOutputs` 不再把比占位说明还短的工具结果换成占位符（换了反而变长）；设置页的三段选择器抽成 `OptionRow`，夜间模式、限制方式、超出处理共用。
- 验证：`npm run type-check` 与 `--noUnusedLocals --noUnusedParameters` 通过；`context-budget.ts`、`context-pruning.ts` 用 `npx tsc --ignoreConfig` 转译后在 Node 里跑 11 组断言全部通过（按条数截取与旧实现在 3000 组随机对话上逐一比对一致）。转译时会报 `@/llm/types` 找不到，那是脱离 tsconfig 后别名解析不到，只是类型导入，不影响产物。测试脚本放在仓库外的临时目录，跑完即删，未入库。
- 构建：这次在原生 PowerShell 7 会话里直接 `& .\scripts\build-release.ps1`（不再嵌套 `powershell -File`），脚本末尾的 Get-FileHash 正常输出，没有再遇到 PSModulePath 的问题。Gradle assembleRelease BUILD SUCCESSFUL（1m45s，583 个任务，无 GGUF 条目）；apksigner v2 通过、证书仍为 `c5dd7c04…`；aapt2 报 versionCode 29、versionName 0.16.0、minSdk 28、targetSdk 36、仅 arm64-v8a。
- Release 资产 `OpenFicM-Android-0.16.0.apk`，132,956,112 字节（126.80 MiB），SHA-256 `106BD0C6650E1816EA03834B301127CCCB0D6E82EDA89AFF7E67C205271FF1F4`。
- 包内核对：Hermes bundle（5,181,836 字节）按 1 字节命中 `context.limitMode`、`context.tokenLimit`、`context.overflow`、`context_summary_json`、`hardwareBackPress`、`throughMessageId`。
- 未做真机验证：返回键的实际表现、设置页新选项的排版、摘要请求在真实供应商上的效果都只在代码与包级校验层面确认过；摘要生成没有对真实模型跑过。
- 构建时工作区里有两处与本次 issue 无关的未提交改动（`mobile-rn/App.tsx`、`src/components/ui.tsx`，夜间模式下输入框文字颜色），构建前暂存、发布后恢复，**没有进入 0.16.0**。

### 0.15.0-beta.1 记录

- 用户需求：发布一版，包含上游对齐的联网搜索、网页读取、角色关系图谱、笔记分类、计划工具、技能管理、附件读取，吸收社区补丁（作品重命名、书籍导入、备份恢复），并修复 DeepSeek Responses 接口的 `reasoning_text` 400。
- `reasoning_text`：0.14.0 只修了 chat/completions 的 `reasoning_content`；Responses 路径需要把 `output` 里 `type: "reasoning"` 的条目原样带回、并排在对应 function_call 之前。`AgentMessage.reasoningItems` 保存条目，`responsesInputItems` 按顺序插入；流式时优先用 `response.output_item.done` 里的 reasoning 条目，只有增量文本时补一条标准形状的条目。
- 数据层：`migrateWorkspaceFeatures` 新增 `search_providers`、`chat_attachments`、`character_relationships`、`note_categories` 四张表，并给 `notes` 加 `category_id`、给 `chat_sessions` 加 `plan_json`；全部幂等，并兜底清理孤儿行。`closeDatabase` / `inspectDatabaseFile` 供备份恢复使用。
- 联网搜索：`web/search-providers.ts`（请求组装与解析，纯函数）+ `web/web-tools.ts`（发送请求、网页读取）+ `screens/web-search-settings.tsx`。搜索服务与模型供应商同构：类型 + 自填 Base URL + Key 存 SecureStore，`web.activeSearchProviderId` 记录当前使用项。没有配置服务时 `web_search` 不下发。
- 网页读取：重定向手动逐跳跟随并重新校验地址；拒绝本机、局域网、IPv6 本地地址和纯数字主机名；限制 5 MB、30 秒。
- 附件：内容存进 `chat_attachments.content`，只在读取工具里按需分段取出；支持 TXT/Markdown/DOCX/EPUB，单文件 10 MB、200 万字符上限。
- 工具下发：`agent/tool-selection.ts` 按能力推导，并按条件（搜索服务、附件、技能管理开关）追加；`web_search`/`web_fetch` 只给主智能体和 explorer/researcher 类子智能体；`write_plan` 只给主智能体；技能管理工具默认关闭。
- 社区补丁（作者：打包一份凉皮）：作品重命名直接吸收；书籍导入改为 `lib/book-split.ts` 纯函数拆分 + `createProjectFromImport` 单事务写入；备份恢复重写为“校验 → 换名替换 → 失败还原”，并修正参考书路径。补丁附带的签名密钥库与口令未使用、未入库。
- oh-story：技能从 7 个增加到 12 个，子智能体从 6 个增加到 7 个（新增 story-researcher）；`isOhStoryPackageComplete` 允许同版本补装。
- 验证：16 组纯逻辑断言通过（含工具与权限项 59 个一一对应）；类型检查含严格模式通过；未做真机验证。
- 构建：Gradle assembleRelease BUILD SUCCESSFUL（2m14s，无 GGUF）；apksigner v2 通过、证书 `c5dd7c04…`；versionCode 28、versionName 0.15.0-beta.1。
- 测试版 0.15.0-beta.1 以 `--prerelease` 发布过，资产 `OpenFicM-Android-0.15.0-beta.1.apk`，SHA-256 `CE63A2579F4EBAD4875A713204346C26E066239342E53E14841B072DFF6D2610`；正式版 0.15.0 同代码、只改版本号后重新构建，资产 `OpenFicM-Android-0.15.0.apk`，132,939,104 字节，SHA-256 `80B452CD3E6C0F15C0B1F7F2ED4011DB91BE89840AD27A0E4511480537C2935E`，versionCode 28、versionName 0.15.0、apksigner v2 通过、证书 `c5dd7c04…`。

### 0.14.0 发布记录

- 用户反馈：助手请求多时被 API 限流；另报思考型模型 `HTTP 400: The reasoning_content in the thinking mode must be passed back to the API`。
- 限流排查结论（下次不必重复怀疑并发）：请求一直是串行的，主智能体与子智能体都是 `await` 跑完再下一个。真正的原因是三件事叠加——本地工具瞬间返回导致 24 次请求首尾相接、每轮重发全部工具结果导致单次请求越滚越大、429 默认只尝试 1 次直接判失败。另有一条按代码路径推断、未在真机复现的空转来源：默认输出上限 4096 时写章节的工具参数被截断，解析成空参数后工具报"缺少参数"，模型重发同一调用。
- 修法：429 默认重试 3 次并拉长退避（额度不足不重试）；带工具调用的输出截断与非法 JSON 参数直接报错；新模型默认输出上限 8192；发请求前裁剪较早的只读工具结果；只读子智能体不带文风工具；`edit_chapter` 支持局部替换；流式接收与空闲超时。
- `reasoning_content`：OpenAI 兼容 chat/completions 路径在 `AgentMessage`/`ModelTurn` 上保留该字段并在下一轮带回，空串也带回；Responses 接口未处理。
- 新增 6 个卷/章节管理工具，`moveChapterToVolume` 会同步章级笔记的归属卷。
- `compareVersions` 现在把预发布后缀（`-beta.N`）判为低于同号正式版；此前 `0.14.0` 会被判成小于 `0.14.0-beta.1`。
- 验证方式：纯函数模块用 `npx tsc --ignoreConfig` 转译后在 Node 里断言；请求层对本地假模型服务器跑端到端场景，`expo/fetch` 用 Node 全局 `fetch` 顶替、`@/data/repositories` 打桩。测试脚本放在仓库外的临时目录，跑完即删，未入库。
- 未做真机验证：流式在手机上走 `expo/fetch` 的原生实现，Node 里的验证不能代表它。出问题先关"设置 → 连接 → 流式接收回复"。
- 已有模型的 `max_tokens` 不会被迁移，仍是用户原来的值（多为 4096），需要用户手动调高。
- 构建：Gradle assembleRelease BUILD SUCCESSFUL（1m44s，583 个任务，无 GGUF 条目）；apksigner v2 通过、证书仍为 `c5dd7c04…`；aapt2 报 versionCode 27、versionName 0.14.0、minSdk 28、targetSdk 36、仅 arm64-v8a。
- Release 资产 `OpenFicM-Android-0.14.0.apk`，132,796,036 字节（126.64 MiB），SHA-256 `6A7E0744077A50E4D3A03E204C758615298B88581391C7B00C5231DA3BBC3FE7`。
- 包内核对：Hermes bundle 按 1 字节命中 `streamGenerateContent`、`reasoning_content`、`move_chapter_to_volume`、`old_content`、`connections.streamResponses`、`context.pruneToolOutputs`。
- 构建方式的坑：从 Git Bash 用 `powershell -File build-release.ps1` 时，脚本末尾的 Get-FileHash 仍会因 PSModulePath 丢失而失败（APK 已生成）。本次改为 `powershell.exe -NoProfile -Command` 内联设置签名环境变量后直接调 `gradlew.bat -I gradle\mirrors.init.gradle assembleRelease --no-daemon`，再在 Bash 里做 GGUF 检查、复制改名和 `sha256sum`；不需要 `-ExecutionPolicy Bypass`。
- 本次发布从工作分支 `feat/agent-rate-limit-alignment` 快进合入 main 后打标签。后续联网搜索、网页读取、角色关系图谱、笔记分类、计划工具、技能管理、附件读取按用户要求走测试版（`0.15.0-beta.N`，GitHub 预发布）。

## 7. 发布流程

源码推送：

~~~powershell
$env:http_proxy = "http://127.0.0.1:10808"
$env:https_proxy = "http://127.0.0.1:10808"
git push origin main
~~~

正式 Release 使用 GitHub CLI。打标签前必须先确认本地没有同名标签：上游 OpenFic（Syrize）的 release-please 标签已在 2026-10-02 清理（见第 1 节），但 `git fetch --tags` 会把远端仍有的 v0.5.0、v0.6.0、v0.7.1、v0.7.3 拉回来（前三个指向你自己的提交，v0.7.3 仍指向上游代码），与上游仓库同步过标签时也可能再次引入。`git tag -a` 遇到同名标签会直接失败，此时 `git push origin <tag>` 会把那个上游标签推上去，Release 就会指向无关的上游提交——0.8.1 和 0.9.0 发布时都踩到过，删掉标签重新打才修好。注释标签与 0.7.4 起的做法保持一致：

~~~powershell
git for-each-ref refs/tags/v0.9.0        # 先看是否已有同名标签
git tag -d v0.9.0                        # 有上游遗留标签时先删除
git tag -a v0.9.0 -m "OpenFicM 0.9.0"
git push origin v0.9.0
gh release create v0.9.0 .\OpenFicM-Android-0.9.0.apk --repo tioners/OpenFicM --title "OpenFicM 0.9.0" --notes-file docs/releases/v0.9.0.md --verify-tag
~~~

不加 `--latest`：GitHub 会把最新发布的非草稿非预发布版本自动标为 latest，`/releases/latest` 已确认返回 v0.9.0。

测试版要加 `--prerelease`：应用内检查更新读的是 `/releases/latest`，它不返回预发布版本，所以正式版用户不会被提示升级到测试版。测试版从工作分支打标签，推送时先推分支再推标签。

不要把 APK 或签名文件加入 Git。发布前先用 apksigner、aapt2、Get-FileHash 检查资产；发布后用 gh release view v0.9.0 和 gh release list 验证标签及资产。

## 8. 已知限制和后续重点

- 文风蒸馏已由用户在真机跑通完整一轮：薄荷中转 + grok-4.6，《斗破苍穹》（540 万字，识别出 1646 章），生成参考文风 V1，界面正确切到"继续蒸馏"并显示"覆盖到第 24/1646 章"。
- 蒸馏对供应商的要求偏高，换中转/模型时容易踩坑。单次请求约 20,600 字符：Lorn 方法论占 12,000（`STYLE_MODEL_INSTRUCTION_CHARACTERS`），样本占 8,400（`ANALYSIS_BATCH_SIZE` 6 × `ANALYSIS_PASSAGE_CHARACTERS` 1,400），中文约合 15K-20K tokens，是普通聊天请求的 5-7 倍，按 TPM 计费的中转容易限流。已实测：公益中转小请求成功、蒸馏请求立刻 429；openrouter 的 stealth/ox-alpha 在汇总步骤返回 HTTP 200 + 非 JSON 响应体。
- 方法论正文在一轮 4 个批次里被重复发送 4 次，累计约 48,000 字符。若要降低单请求体量，可调 `STYLE_MODEL_INSTRUCTION_CHARACTERS` 或 `ANALYSIS_BATCH_SIZE`，但两者分别影响方法论保真度和每轮请求次数，属于需要用户拍板的取舍，尚未修改。
- 上下文窗口与蒸馏问题无关，不要混淆：429 是 TPM 限流（每分钟吞吐），截断是输出 token 上限，两者都不随上下文窗口变大而缓解。0.16.0 起“设置 → 上下文”可以按 Token 上限保留对话（`context.limitMode` = `tokens`、`context.tokenLimit`），但它只管助手对话，蒸馏不读这组设置；蒸馏的单请求体量仍由上面两个常量和 `MAX_TOOL_TEXT_CHARACTERS`（工具返回字符数）决定。1M 上下文对蒸馏唯一的用武之地是加大每批样本数，但那会让单请求更大，在限流严的中转上适得其反。
- 上下文的 Token 数是按字符估算的（非 ASCII 1 个、ASCII 0.3 个，留 10% 余量），不是真实分词；上限是全局一个值，不按模型区分。如果用户反馈“明明没到上限却被供应商报超长”，先看是不是写入类工具结果占满了（它们不会被清理），再考虑调估算比例或做成按模型配置。
- 摘要模式每次压缩多发一个模型请求，不计入 24 次预算；压缩后保留段缩到上限的一半，所以要再涨半个上限才会触发下一次。
- 0.7.4 的 APK 仅在助手侧做过真机验证，复杂创作任务是否仍触发 429、一致性检查状态是否如实显示，仍需在真我 GT7 和红米 K90 PRO MAX 上实测，同时观察长期创作、升级、分享导出和本地模型内存表现。
- 24 次模型请求预算是按主智能体 12 轮加一层子智能体 12 轮估算的上限。如果实测中正常任务频繁撞上限，应先确认是不是模型陷入了工具调用循环，再考虑调整 MAX_TOTAL_MODEL_REQUESTS，不要直接放大预算。
- CPU-only 是当前环境的构建结果；旗舰手机性能足够，但首次加载 GGUF 仍可能需要时间和较多内存。
- API 不可达时现在支持重试，但没有离线替代的云模型回答；本地作品编辑和本地检索仍可用。
- Release 只提供 arm64-v8a；不应为了兼容旧 32 位设备引入额外 ABI，除非重新评估两个 GGUF 带来的体积。
- 远程 oh-story 更新必须由用户主动操作；不要自动执行远程 Hook，也不要把远程 Markdown 当作可执行代码。
- Android 系统分享能力由设备 ROM 决定；导出文件写入 cache，用户应在分享面板选择文件管理器或目标应用。
- 继续修改 Agent 时必须确认工具权限、询问流程、trace、失败恢复和角色/世界书一致性都仍然有效，不能只增加 UI 假控件。

## 9. 新窗口接手步骤

1. 读取本文件、AGENTS.md、README.md、mobile-rn/DESIGN.md 和最近的 git log。
2. 执行 git status --short --branch，确认远程是否有新提交；不要 reset --hard 或覆盖用户未提交改动。
3. 从 mobile-rn/src/screens 找到 UI 入口，再沿 repositories、agent/runtime、agent/tools 和 llm/client 追踪调用链。
4. 修改前先搜索现有仓储和组件，优先复用，不要在 screen 内复制 SQLite 或模型请求逻辑。
5. 修改后至少执行 npm run type-check、git diff --check；涉及发布时再执行正式构建和 APK 校验。
6. 发布前确认 git status 干净、APK/密钥被忽略、版本号和 CHANGELOG/README/DESIGN 一致。

## 10. 不要做的事

- 不要恢复 Socket.IO、FastAPI 或电脑后端依赖；移动端定位是本地运行。
- 不要硬编码任何 API Key、签名密码、GitHub Token 或代理凭据。
- 不要把 debug.keystore 当正式包签名，也不要把私钥放进仓库或 Release 资产。
- 不要为了处理单个 UI 问题重写数据库、Agent runtime 或整个导航架构。
- 不要删除用户已有的未提交改动或本地数据；删除卷章、聊天记录和导出文件都要有明确用户动作。
