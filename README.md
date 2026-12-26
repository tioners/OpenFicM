<div align="center">

# OpenFicM

**把桌面级小说 Agent 创作工作流装进手机的本地优先 Android 应用**

[![Release](https://img.shields.io/github/v/release/tioners/OpenFicM?label=%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC&color=2e7d5b)](https://github.com/tioners/OpenFicM/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/tioners/OpenFicM/total?label=%E4%B8%8B%E8%BD%BD%E9%87%8F&color=2e7d5b)](https://github.com/tioners/OpenFicM/releases)
[![Android](https://img.shields.io/badge/Android-9.0%2B-3ddc84?logo=android&logoColor=white)](https://github.com/tioners/OpenFicM/releases/latest)
[![ABI](https://img.shields.io/badge/ABI-arm64--v8a-blue)](https://github.com/tioners/OpenFicM/releases/latest)
[![License](https://img.shields.io/badge/License-Apache--2.0-lightgrey)](LICENSE)

[下载安装](#下载与升级) · [快速上手](#快速上手) · [核心能力](#核心能力) · [使用说明](docs/USER_GUIDE.md) · [更新日志](docs/releases) · [从源码构建](#从源码构建)

[English](README_EN.md)

</div>

---

OpenFicM 是基于 [OpenFic](https://github.com/syrizelink/OpenFic) 独立重构的 Android 小说创作应用。它基于 React Native、Expo SQLite、端侧向量检索与**运行在手机上的 Agent 运行时**构建，安装即用，不依赖电脑、FastAPI、Socket.IO 或 Metro 服务。

> 本项目为独立维护的衍生项目，并非 OpenFic 官方 Android 客户端。

## 为什么做 OpenFicM

手机上大多数 AI 写作工具本质上只是聊天框：章节结构、人物关系、世界设定、大纲伏笔都得作者自己维护，每次写新章都要反复复制粘贴上下文。

OpenFicM 把完整的作品数据模型和 Agent 工具链都搬到了手机本地：

- **资料在本地**：书架、卷章、角色与关系图谱、世界书、三级大纲笔记、文风库、会话记录和中文语义索引全部保存在手机应用私有目录。
- **Agent 真能干活**：助手可以直接读目录、查设定、检原文、调联网搜索、拆任务计划、委派子智能体，并在你授权后直接写回章节与设定。
- **多内核可选**：按模型自由切换 **原版内核（默认）**、**Codex 内核** 或 **AGY 内核**，适配不同模型和供应商习惯。
- **只在调用模型时联网**：作品数据不经过任何第三方中间服务器，API Key 与自定义请求头保存在 Android SecureStore。

## 下载与升级

前往 [Releases](https://github.com/tioners/OpenFicM/releases/latest) 下载最新正式版 APK（`OpenFicM-Android-<version>.apk`）。**升级时直接覆盖安装即可，切勿先卸载**——卸载会清除手机上的本地作品数据。

| 项目 | 说明 |
| --- | --- |
| 系统要求 | Android 9.0 及以上（`minSdk 28`） |
| 支持架构 | 仅 `arm64-v8a`（主流 64 位 Android 设备） |
| 安装包体积 | 约 68 MB（模型与扩展资源首次启动按需拉取） |
| 应用包名 | `com.openfic.mobile` |
| 正式签名证书 SHA-256 | `c5dd7c047dc88fdeee64bd4311cddbe7ebc3ba60ea1485670b7543870dddf863` |

请只从本仓库 Releases 下载安装包。若安装时提示签名冲突，说明手机上安装的是不同证书签名的包；处理前请先在“设置 → 通用”导出整库备份。

## 快速上手

1. **初始化运行资源**：首次启动点击“一键拉取并预热”，从 GitHub 与 Hugging Face 拉取并校验基础 Agent/Skill 目录和本地中文嵌入/重排模型（约 225 MB，校验大小与 SHA-256）；也可以跳过本地模型，在“设置 → 索引”接入云端嵌入/重排 API。
2. **配置模型与供应商**：进入“设置 → 模型与供应商”，填写 Base URL 与 API Key（支持 **OpenAI-compatible Chat Completions / Responses**、**Google Gemini**、**Anthropic**，并可自定义 HTTP 请求头如 OpenCode Go 的 `x-opencode-session`），或直接使用 **ChatGPT 订阅**登录（支持原版与 Codex 内核）；点击获取模型列表即可一键添加并设为默认模型。
3. **可选切换助手内核**：默认使用**原版内核**即可直接开写；如需为某个模型启用 **Codex** 或 **AGY** 内核，可在对应模型项里切换并按需下载对应运行包。
4. **新建或导入作品**：在书架新建作品，或直接导入已有 TXT / Markdown / EPUB 小说自动分章，进入助手页开始协作创作。

详细操作与故障排查见 [Android 使用说明](docs/USER_GUIDE.md)。

## 核心能力

### 1. 高效的手机端 Agent 运行时（含跨轮记忆与防空转）

- **完整工具闭环**：支持读写章节、卷管理、角色与关系图谱、世界书、三级笔记、语义/全文检索、附件分段读取、任务计划、联网搜索与网页抓取、文风切换和子智能体委派；执行过程以实时 Trace 展示每一步工具调用与耗时。
- **跨轮工具与技能记忆**：每轮结束后持久化精简工具摘要与已激活技能，后续轮次自动复用上下文，外部手动修改章节时自动失效提醒，告别每轮“失忆重查”。
- **省轮次设计**：`list_chapters` / `list_world_entries` 直接携带字符字数与预览；章节、角色、世界书支持按名称/标题直读；工具结果按上下文窗口动态增量裁剪，避免旧资料被过早清空诱发反复重读。
- **可控预算与防死循环（LoopGuard）**：单次最大工具轮数默认 24 轮（可在“设置 → 上下文”调整为 6-60 轮），自动识别同参数只读重复调用与连续报错并分级拦截/熔断。
- **细粒度权限与分组委派**：每项工具均支持 `允许 / 每次询问 / 禁止` 三档权限（写入类建议保持“每次询问”）；支持在“设置 → 智能体”按 **内置 / oh-story / 全部** 切换可委派子智能体分组，减少重叠委派。

### 2. 多内核创作助手：原版 / Codex / AGY

- **按模型独立绑定内核**：可在“设置 → 模型与供应商”中为每个模型分别指定 **原版内核**、**Codex 内核** 或 **AGY 内核**。
- **增量运行包**：Codex 与 AGY 运行包不内置于 APK，按需下载并校验后运行在应用私有目录，不影响安装包体积与默认原版体验。
- **跨内核无缝衔接**：同一会话切换不同内核继续对话时，自动补齐中间新增轮次；遇到上游瞬时 502/503 等网络波动时支持安全重发。

### 3. 作品资料库：卷章、角色关系、世界书与三级笔记

- **清晰区分“已发生”与“待发生”**：正文、角色库、世界书记录已确立的既定设定；**三级笔记**（整书 / 卷 / 章）专门承载总纲、卷纲、单章目标与伏笔清单。笔记支持跨级移动，删章/删卷时可选择保留并自动上浮到上一级。
- **角色关系图谱与一致性检查**：支持记录角色之间的关系网；章节变动后可在助手流程中提示核对角色与世界书设定一致性。
- **语义检索 + 可选云端检索模型**：默认基于 `bge-small-zh-v1.5` 与 `bge-reranker-base` 在手机 CPU 上完成中文嵌入与重排，无需外接向量库；也可以在“设置 → 索引”自定义接入 OpenAI 兼容、Cohere、Gemini、Voyage、DashScope、NVIDIA 等云端嵌入/重排 API。同时支持配置自定义联网搜索服务商与网页正文读取。
- **对话附件读取**：支持在助手会话中附加 TXT / Markdown / DOCX / EPUB 参考资料（单文件上限 10 MB），按需分段读取。

### 4. 文风闭环：参考文风蒸馏 + 作者文风进化

| 概念 | 来源 | 作用范围 |
| --- | --- | --- |
| 参考书 | 本地导入的 TXT / Markdown / EPUB（支持 UTF-8 / UTF-16 / GBK） | 全局文风书库 |
| 参考文风 | 按 Lorn 方法从参考书分轮抽样蒸馏出的可执行写作约束 | 跨作品复用 |
| 作者文风 | 对比“AI 原稿”与“作者定稿”的真实修改差异提炼出的个人笔法 | 当前作品按版本演进 |

- **后台增量蒸馏**：每轮读取连续 24 章并支持多轮向后推进、断点续跑；同一本参考书始终就地演进为一份文风指南，不会只传整书原文。
- **写作页与助手页统一选择**：生成正文前按需注入所选文风，修改定稿后可随时进化作者文风。

### 5. 为手机打磨的阅读、写作与数据掌控

- **防误触移动端体验**：iOS 风格分组卡片与深浅色主题自适应；章节默认预览模式防误触、点击进入编辑、支持上下章快速切换、自动保存与键盘避让。
- **完整会话控制**：作品级会话隔离、按会话切模型、上下文支持按消息条数或 Token 上限保留（超限时可选丢弃或自动摘要）、历史消息编辑重跑、失败任务持久化重试与原始错误展开。
- **数据完全归你**：支持导入整本小说、导出单章 / 单卷 / 整本 Markdown、单条或批量导出角色与世界书（JSON / Markdown），以及整库备份与恢复。

## 完整功能一览

<details>
<summary>展开查看全部模块</summary>

**书架与写作**

- 本地作品管理：新建、重命名、删除、导入 TXT/Markdown/EPUB 自动分卷分章
- 卷章目录管理：分卷整理、新建/重命名/删除、章节跨卷移动
- 预览优先编辑器：自动保存、后台保存、上下章导航、Markdown 导出与系统分享

**助手与多内核运行时**

- 作品级多会话、按会话切模型、历史消息编辑重跑、失败任务重试与错误详情
- Markdown 渲染回复（标题、列表、表格、代码块、引用）、结构化提问、实时工具 Trace
- 跨轮工具与技能记忆、列表元数据字数预览、按名直读、动态增量工具裁剪
- 可调单次迭代上限（6-60 轮）、LoopGuard 死循环防护、子智能体分组开关
- 原版 / Codex / AGY 三内核按模型切换与跨内核对话衔接
- 对话附件上传与分段读取、任务计划（`write_plan`）

**设定、笔记与检索**

- 角色库、角色关系图谱、世界书（支持 JSON / Markdown 导出）
- 三级笔记（整书 / 卷 / 章）与笔记分类，支持跨级移动与删除上浮保留
- 本地全文检索 + 本地 GGUF 或云端 API 中文语义嵌入与重排索引
- 自定义联网搜索服务商 + 安全边界受控的网页读取

**文风系统**

- 全局参考书库、多轮后台蒸馏与断点续跑、覆盖进度追踪
- AI 原稿快照与作者定稿对比、作品级作者文风版本进化

**协议、设置与数据安全**

- OpenAI-compatible（Chat Completions & Responses）、Google Gemini、Anthropic 全协议支持
- 完整保留思考型模型 `reasoning_content` / `reasoning` / `thought_signature` 与输出截断检测
- 通用、连接、索引、上下文、工具权限、规则、技能、智能体、高级九大设置分区
- 应用内整库备份与恢复、应用更新检查、`oh-story-claudecode` 内容包更新

</details>

## 安全与隐私边界

- **凭据隔离**：所有模型与搜索 API Key、供应商自定义请求头均存储在 Android SecureStore，ChatGPT 订阅令牌通过 Android Keystore（AES-GCM）加密保存在 `noBackupFilesDir`，均不以明文写入 SQLite 或进入备份包。
- **运行资源可校验**：APK 不内置 GGUF 模型、Agent/Skill 目录或 CLI 运行包；按需从固定来源下载并校验文件大小与 SHA-256。
- **远程内容白名单**：`oh-story` 与 `Lorn` 资料只按白名单读取 Markdown 并绑定不可变提交 SHA，绝不执行远程脚本、Hook 或 Git 配置。
- **网络传输**：为兼容本地或局域网自建模型服务，允许 HTTP Base URL；跨公网访问强烈建议使用 HTTPS。
- **本地存储提醒**：应用无云端同步，卸载会删除全部本地作品，重要创作请定期在“设置 → 通用”备份或导出 Markdown。

## 从源码构建

需要 Node.js 22、Java 17、Android SDK 和 PowerShell：

~~~powershell
cd mobile-rn
npm ci
npm run type-check
npm run test:harness
powershell -ExecutionPolicy Bypass -File scripts/build-release.ps1
~~~

本地真机测试可使用 `npm run android:apk:debug`，生成内置 JS、无需 Metro 的 `standalone` 调试签名包（**禁止用于正式发布**）。

<details>
<summary>正式签名与密钥轮换说明</summary>

Release 构建要求配置以下四个环境变量：

- `OPENFICM_RELEASE_STORE_FILE`
- `OPENFICM_RELEASE_STORE_PASSWORD`
- `OPENFICM_RELEASE_KEY_ALIAS`
- `OPENFICM_RELEASE_KEY_PASSWORD`

缺少任一项时 `android/app/build.gradle` 会主动拒绝 `assembleRelease`，防止误用调试证书发布。`scripts/build-release.ps1` 会先清理 `android/app/build`，并在输出前检查 APK 不包含任何 `.gguf` 条目。

如进行签名密钥轮换，除 `OPENFICM_RELEASE_LINEAGE_FILE` 外，还需同时提供旧签名者的四项 `OPENFICM_RELEASE_LEGACY_*` 环境变量。

GGUF、APK、签名密钥与 `local.properties` 均不入库；全部固定资源地址与校验值见 `mobile-rn/src/settings/remote-resources.ts`。构建产物输出为仓库根目录下的 `OpenFicM-Android-<version>.apk`。

</details>

## 仓库目录

| 路径 | 说明 |
| --- | --- |
| `mobile-rn` | OpenFicM React Native Android 应用源码与回归测试 |
| `docs` | 使用说明、各版本发布说明与项目交接文档 |
| `backend`、`frontend`、`desktop` | 保留的上游 OpenFic 源码与参考记录 |
| `THIRD_PARTY_NOTICES.md` | 第三方项目、内容包与开源模型声明 |

## 鸣谢

- [syrizelink/OpenFic](https://github.com/syrizelink/OpenFic) — 原项目、产品设计与桌面端 Agent 体系（Apache-2.0）
- [zenstory-ai/oh-story-claudecode](https://github.com/zenstory-ai/oh-story-claudecode) — 写作 Skill 与子智能体内容来源（MIT）
- [lornshrimp/Lorn.NovelWriteSkills](https://github.com/lornshrimp/Lorn.NovelWriteSkills) — 参考文风蒸馏方法与白名单资料来源（详见第三方声明）
- [BAAI/bge-small-zh-v1.5](https://huggingface.co/BAAI/bge-small-zh-v1.5) 与 [BAAI/bge-reranker-base](https://huggingface.co/BAAI/bge-reranker-base) — 端侧中文语义检索与重排模型
- 社区贡献者：感谢 [@shenjiayee](https://github.com/shenjiayee) 贡献 ChatGPT 订阅供应商支持与 Codex 接入设计（[#12](https://github.com/tioners/OpenFicM/issues/12)、[#14](https://github.com/tioners/OpenFicM/pull/14)）、助手章节/笔记/技能引用宽松解析（[#16](https://github.com/tioners/OpenFicM/pull/16)）与 Android 助手页键盘避让修复（[#17](https://github.com/tioners/OpenFicM/pull/17)）；感谢 [@mcxianyujun](https://github.com/mcxianyujun) 贡献自定义云端嵌入/重排序 API（[#10](https://github.com/tioners/OpenFicM/pull/10)）、供应商自定义 HTTP 请求头支持（[#11](https://github.com/tioners/OpenFicM/pull/11)）及问题反馈（[#13](https://github.com/tioners/OpenFicM/issues/13)）

## 社区

- [Linux Do](https://linux.do)

## 许可证

项目代码按 [Apache License 2.0](LICENSE) 发布。第三方内容与模型继续适用各自许可证，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
