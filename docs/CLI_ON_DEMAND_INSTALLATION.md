# CLI 按需获取与三个创作内核

适用范围：`cli-harness-beta` 分支的独立实验版，从 `0.18.0-cli-beta.2` 起。普通版 `main` 不变。

## 用户操作

- 在每个模型的“助手内核”选择原版（默认）/ Codex / AGY。原版无需任何组件安装。
- 使用 CLI 时，到模型设置中的内核管理面板，先允许此应用安装内核组件。
- 获取所需内核，等待下载、SHA-512 校验、解压、Android ARM64/Bionic/16 KiB ELF 检查和本机签名。
- 在系统安装页确认安装，返回 OpenFicM 后重新探测。下载失败、协议不匹配、组件签名不匹配均会明确报错，不换成其他内核。
- 检查更新不会自动安装；重新获取 / 更新仍须用户确认。创作任务与内核管理互斥。
- 卸载组件不删除作品。卸载主应用后，AndroidKeyStore 密钥通常不能延续；旧组件如不再受信任，需先卸载它，再由新安装的主应用重新获取。

## 下载来源

AGY：固定 Google 官方 Android ARM64 manifest，运行包仅允许 Google 官方 `antigravity-public/antigravity-cli/.../android-arm/cli_android_arm64.tar.gz` 路径。主 APK 和项目发布附件均不包含 AGY 二进制。第三方条款仍适用，不宣称技术方案本身授予授权。

Codex：本项目基于官方 `rust-v0.172.0` 代码编译的 Android ARM64 构建。官方源码 commit `3d86e43b075adeba2193ec5c22ac92f55afd82e6`；可移植性修改位于 `mobile-rn/android/harness/codex-android.patch`，构建脚本和 Apache-2.0 LICENSE/NOTICE 与运行包一并提供。这不是 OpenAI 官方 Android 发行版，当前为未做性能优化的 dev-small 构建。下载清单位于 `mobile-rn/android/harness/codex-runtime-release.json`。

下载不使用模型 API Key。应用内代理通过既有代理设置提供；系统 VPN 路径保留。不接受用户提供的任意可执行文件 URL。

## 本机安装实现

- `RuntimeInstaller.kt`：可信来源下载、哈希校验、流式 tar 提取与 ELF 检查、组件组装与签名、PackageInstaller 会话。
- `RuntimeInstallReceiver.kt`：系统安装确认和安装结果，非导出 receiver。
- `HarnessModule.kt`：验证本机组件签名和元数据，从系统 `nativeLibraryDir` 解析固定 CLI 文件；保留主 APK 的小型进程组 launcher 和 Codex 模型目录。
- `native-bridge.ts` / `harness-settings.tsx`：获取、进度、取消、更新检查、权限、卸载及返回应用时刷新状态。
- `build-runtime-templates.mjs`：用本地 SDK aapt2 生成四个未签名、无 CLI/代码/权限的组件模板，Gradle preBuild 自动执行。模板无任何内置签名密钥。
- 主 APK 通过 packaging excludes 排除 Codex / AGY 二进制。项目编译产生的运行包、模板和 APK 为生成产物，不跟踪到 Git。

内核组件仅含对应 CLI native library 和版本/哈希记录。使用 AndroidKeyStore 的每设备独立密钥签名；主应用验证组件的系统签名，绝不对下载目录 chmod 后直接执行。组件包名使用各实验 APK 自身 applicationId 前缀，普通版与本地预览版相互隔离。

## 验收范围

仅做交付必要的 TypeScript 检查、Android 编译、APK 内容和签名检查。未做手机端组件组装/安装/执行、真实模型 API 或商店审核验收；不承诺所有 Android/OEM 允许此路径，也不把签名/编译成功说成手机功能验收通过。

主 APK 的减重不意味着总下载/磁盘占用降低同等数值；每个 CLI 需要运行包、解压数据、签名 APK 和系统安装副本的暂存空间。
