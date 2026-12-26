<div align="center">

# OpenFicM

**A local-first Android app bringing desktop-grade Agent fiction writing to your phone**

[![Release](https://img.shields.io/github/v/release/tioners/OpenFicM?label=release&color=2e7d5b)](https://github.com/tioners/OpenFicM/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/tioners/OpenFicM/total?color=2e7d5b)](https://github.com/tioners/OpenFicM/releases)
[![Android](https://img.shields.io/badge/Android-9.0%2B-3ddc84?logo=android&logoColor=white)](https://github.com/tioners/OpenFicM/releases/latest)
[![ABI](https://img.shields.io/badge/ABI-arm64--v8a-blue)](https://github.com/tioners/OpenFicM/releases/latest)
[![License](https://img.shields.io/badge/License-Apache--2.0-lightgrey)](LICENSE)

[Download](#download--upgrade) · [Quick start](#quick-start) · [Core capabilities](#core-capabilities) · [User guide (Chinese)](docs/USER_GUIDE.md) · [Changelog](docs/releases) · [Build from source](#build-from-source)

[简体中文](README.md)

</div>

---

OpenFicM is an independent Android adaptation of [OpenFic](https://github.com/syrizelink/OpenFic), built with React Native, Expo SQLite, on-device vector search, and an **on-device Agent runtime**. Once installed, it runs standalone with no PC, FastAPI, Socket.IO, or Metro server required.

> This is an independently maintained derivative project, not an official OpenFic Android client. The app UI and documentation are in Simplified Chinese.

## Why OpenFicM

Most mobile AI writing apps are chat wrappers: you still track chapters, characters, world lore, and outlines by hand and paste them into prompts every turn.

OpenFicM puts the full book data model and Agent toolset directly on your Android phone:

- **Local-first storage** — projects, volumes, chapters, character relationship graphs, world entries, three-level outline notes, style profiles, chat history, and Chinese semantic indexes all live in private app storage.
- **Real Agent execution** — the assistant reads catalogs, inspects canon, searches locally or on the web, plans tasks, delegates to sub-agents, and writes back chapters and lore under your permission rules.
- **Multi-kernel assistant** — choose **Native (default)**, **Codex**, or **AGY** per model.
- **Network only when you call a model** — no relay backend of our own; API keys and custom provider headers stay in Android SecureStore.

## Download & upgrade

Download the latest release APK (`OpenFicM-Android-<version>.apk`) from [Releases](https://github.com/tioners/OpenFicM/releases/latest). **Install over the previous version — do not uninstall first**, as uninstalling deletes local projects.

| Item | Details |
| --- | --- |
| Minimum OS | Android 9.0 (`minSdk 28`) |
| ABI | `arm64-v8a` only |
| APK size | ~68 MB (models and runtime packs are fetched on demand) |
| Package ID | `com.openfic.mobile` |
| Signing certificate SHA-256 | `c5dd7c047dc88fdeee64bd4311cddbe7ebc3ba60ea1485670b7543870dddf863` |

Download only from this repository's Releases. If Android reports a signature conflict, export a backup in Settings → General before replacing the package.

## Quick start

1. **Initialize runtime assets** — on first launch, tap the one-tap setup button to download and verify the base Agent/Skill catalog and local Chinese embedding/reranking models (~225 MB from GitHub and Hugging Face, verified by size and SHA-256), or skip the local models and configure cloud embedding/reranking APIs in Settings → Index.
2. **Configure a provider and model** — open Settings → Models & Providers, enter your Base URL and API Key (**OpenAI-compatible Chat Completions / Responses**, **Google Gemini**, or **Anthropic**, with optional per-provider custom HTTP headers such as `x-opencode-session` for OpenCode Go), or sign in directly under **ChatGPT Subscription** (Native and Codex kernels), then fetch the model list and pick a default model.
3. **Optional kernel switch** — use the default **Native** kernel immediately, or assign **Codex** / **AGY** to specific models and fetch their incremental runtime packs on demand.
4. **Create or import a book** — start a new project on the shelf or import an existing TXT / Markdown / EPUB novel with automatic chapter splitting.

## Core capabilities

### 1. Efficient on-device Agent runtime

- **End-to-end toolset** — reads and edits chapters, manages volumes, characters, relationships, world entries, three-level notes, local semantic/full-text search, chat attachments, plans, optional web search/fetch, style guides, and sub-agent delegation with live execution traces.
- **Cross-turn tool & skill memory** — persists compact tool digests and activated skills across turns and automatically invalidates cached chapter reads when you edit a chapter manually.
- **Low-overhead lookups & pruning** — `list_chapters` and `list_world_entries` include non-whitespace character counts and bounded previews; chapters, characters, and world entries can be read directly by title/name; incremental oldest-first tool output pruning scales with your context window to prevent re-read loops.
- **Configurable budget & LoopGuard** — default 24 tool iterations per turn (configurable 6–60 in Settings → Context) with repeated-call escalation and consecutive-error circuit breaking.
- **Fine-grained permissions & sub-agent presets** — every tool supports `allow / ask / deny`, and delegate groups can be switched between `builtin`, `oh-story`, and `all`.

### 2. Multi-kernel assistant: Native / Codex / AGY

- Bind **Native**, **Codex**, or **AGY** independently per model in Settings → Models & Providers.
- Optional CLI runtime packs stay outside the APK and run inside private app storage after checksum verification.
- Switching kernels inside the same session hands off intermediate turns automatically.

### 3. Book knowledge base & local retrieval

- **Three-level notes** (Book / Volume / Chapter) keep outlines, arcs, and foreshadowing separate from established world canon, with cross-level moves and promote-on-delete protection.
- **Character relationship graph & consistency checks** track character links and flag potential canon updates after chapter edits.
- **Semantic search (local or cloud APIs)** runs `bge-small-zh-v1.5` and `bge-reranker-base` on CPU by default without an external vector database, or connects to custom cloud embedding/reranking APIs (OpenAI-compatible, Cohere, Gemini, Voyage, DashScope, NVIDIA NIM), paired with optional user-configured web search providers and chat attachments (TXT / Markdown / DOCX / EPUB).

### 4. Style pipeline: reference distillation & author evolution

| Concept | Source | Scope |
| --- | --- | --- |
| Reference book | Imported TXT / Markdown / EPUB (UTF-8 / UTF-16 / GBK) | Global library |
| Reference style | Actionable constraints distilled in background rounds (24 chapters/round) | Shared across projects |
| Author style | Learned from diffs between AI drafts and your final edits | Versioned per project |

### 5. Mobile-first editing & full data ownership

- Preview-first chapter editor with autosave, prev/next chapter navigation, keyboard avoidance, iOS-inspired card layout, and light/dark theme support.
- Per-project isolated sessions, count- or token-based context retention with optional auto-summarization, message editing & re-run, and persistent retry with raw error details.
- Full local backup & restore, novel import, and Markdown/JSON export via the Android share sheet.

## Security & privacy boundaries

- API keys and custom provider HTTP headers are stored in Android SecureStore, and ChatGPT subscription credentials are encrypted with Android Keystore (AES-GCM) in `noBackupFilesDir` — never stored in plaintext SQLite or included in backups.
- The APK bundles no GGUF models, Agent/Skill packs, or CLI runtimes; external assets are downloaded on demand and verified by size and SHA-256.
- Remote `oh-story` and `Lorn` resources read allowlisted Markdown files pinned to immutable commits; remote scripts, hooks, and Git configs are never executed.
- HTTP Base URLs are permitted for self-hosted/LAN providers; prefer HTTPS over public networks.
- There is no cloud sync — uninstalling removes all local data.

## Build from source

Requires Node.js 22, Java 17, Android SDK, and PowerShell:

~~~powershell
cd mobile-rn
npm ci
npm run type-check
npm run test:harness
powershell -ExecutionPolicy Bypass -File scripts/build-release.ps1
~~~

For local testing use `npm run android:apk:debug` (debug-signed standalone APK, **never publish**). Release builds require `OPENFICM_RELEASE_STORE_FILE`, `OPENFICM_RELEASE_STORE_PASSWORD`, `OPENFICM_RELEASE_KEY_ALIAS`, and `OPENFICM_RELEASE_KEY_PASSWORD` and reject any bundled `.gguf` files.

## Repository layout

| Path | Purpose |
| --- | --- |
| `mobile-rn` | OpenFicM React Native Android app and regression tests |
| `docs` | User guide, release notes, and project handover records |
| `backend`, `frontend`, `desktop` | Retained upstream OpenFic sources |
| `THIRD_PARTY_NOTICES.md` | Third-party project, content, and model notices |

## Credits

- [syrizelink/OpenFic](https://github.com/syrizelink/OpenFic) — original project, product design, and desktop Agent architecture (Apache-2.0)
- [zenstory-ai/oh-story-claudecode](https://github.com/zenstory-ai/oh-story-claudecode) — writing Skills and sub-agent templates (MIT)
- [lornshrimp/Lorn.NovelWriteSkills](https://github.com/lornshrimp/Lorn.NovelWriteSkills) — reference-style distillation methodology and allowlisted materials (see third-party notices)
- [BAAI/bge-small-zh-v1.5](https://huggingface.co/BAAI/bge-small-zh-v1.5) & [BAAI/bge-reranker-base](https://huggingface.co/BAAI/bge-reranker-base) — on-device semantic retrieval and reranking models
- Community contributors: special thanks to [@shenjiayee](https://github.com/shenjiayee) for contributing ChatGPT subscription provider support and Codex integration design ([#12](https://github.com/tioners/OpenFicM/issues/12), [#14](https://github.com/tioners/OpenFicM/pull/14)), tolerant chapter/note/skill reference lookup ([#16](https://github.com/tioners/OpenFicM/pull/16)), and Android assistant keyboard handling fixes ([#17](https://github.com/tioners/OpenFicM/pull/17)); and to [@mcxianyujun](https://github.com/mcxianyujun) for custom cloud embedding/reranking API support ([#10](https://github.com/tioners/OpenFicM/pull/10)), per-provider custom HTTP headers ([#11](https://github.com/tioners/OpenFicM/pull/11)), and issue reporting ([#13](https://github.com/tioners/OpenFicM/issues/13))

## License

Project code is licensed under [Apache License 2.0](LICENSE). Third-party content and models remain under their respective licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
