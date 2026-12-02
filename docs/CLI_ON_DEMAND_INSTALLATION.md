# APP 内增量运行包与三个创作内核

当前实现：`cli-harness-beta` 分支，从 `0.18.0-cli-beta.4` 起。普通版 `main` 不变。beta.2/3 的组件 APK 安装实现已被替换，历史发布说明仍保留。

## 用户操作

每个模型的“助手内核”可选原版（默认）/ Codex / AGY。原版无需下载。CLI 按需获取后直接在 APP 私有目录校验、解包、启用，无系统安装页。beta.3 的失败缓存可在同一 APP 内免下载导入；不要先卸载 APP，否则旧缓存证书可能丢失。

本版移除 `REQUEST_INSTALL_PACKAGES`、组件 receiver、组件 FileProvider、模板生成和确认安装界面。更新与移除只操作 APP 自己的运行包目录，不写 Android 管理的 APK/nativeLibraryDir。

“增量包”是可选运行资源包，不是差分补丁；每次获取某内核仍下载其完整发布归档。

## 数据与信任

下载仅接受指定来源的 HTTPS URL，沿用手动受限重定向、归档大小/解压上限、SHA-512、tar 路径/普通文件检查及 ARM64/Bionic/16 KiB ELF 校验。下载不使用模型 API Key，使用既有 APP 代理配置或系统 VPN。

新内核存入 `noBackupFilesDir/cli-runtimes/<kernel>/<binary-sha512>/runtime`。校验后设为只读，写入原子切换的 `current.json`。启动时重新核对实际文件 SHA-512。创作与运行包管理互斥；成功更新后清理旧版本目录。

AGY 固定 Google 官方 Android ARM64 manifest 与 `antigravity-public/antigravity-cli/.../android-arm/cli_android_arm64.tar.gz` 发布路径；主 APK 和项目发布附件均不包含 AGY 二进制。

Codex 使用本项目基于官方 `rust-v0.172.0`、commit `3d86e43b075adeba2193ec5c22ac92f55afd82e6` 编译的 Android ARM64 dev-small 构建。既有 beta.2 运行包包含 Apache-2.0 LICENSE/NOTICE、Android 修改说明及补丁；不是 OpenAI 官方 Android 发行版。新 APK 不重新构建或重复发布该大运行包。

旧缓存导入只接受本 APP 的 `cacheDir/harness-ready/<kernel>/component.apk`，验证缓存 SHA-512、AndroidKeyStore 中已有证书的 APK 签名、内核记录、文件哈希与 ELF。导入成功后可清除该旧压缩 APK以节约空间；不生成新签名，不交给 PackageInstaller，不从任意外部 APK 导入代码。

## 启动路径

Android 10+ 支持直接调用系统动态加载器：

```text
/system/bin/linker64 <absolute-private-runtime-path> <CLI-args...>
```

执行的程序入口是系统 linker；内核只作为已校验、只读的 ELF 数据映射，不对 app_data_file 直接 execve。未降低 targetSdkVersion，未改变 UID、SELinux 或系统安装权限。Android 9 使用其仍允许的旧路径。

主 APK保留项目自己的小型进程组 launcher 和 `libopenficm_runtime_compat.so`，均由 `build-runtime-loader.mjs` 使用 NDK 编译。真正的 Codex / AGY 原生 CLI 仍是功能内核，不替换成 HTTP 包装器或虚假 agent。

兼容层仅在系统 linker 运行、且目标位于本 APP 固定内核目录时启用：处理自己的 `/proc/self/exe`、常见读取/auxv 调用，及固定内核的 `execv`/`execve`/`posix_spawn` 重启路径。其他文件、系统命令、权限、模型协议和跨进程路径不被改写。直接系统调用或特殊子进程可能不在覆盖范围内；AGY 自包含程序的兼容性尚未在用户手机验收。

## 错误反馈与验收

SHA/ELF 失败不启用；加载失败显示 linker/CLI 输出、设备型号及 Android 版本，可复制详情，不包含模型 API Key。AGY 若只启动了 Bun/Node 而没有自包含入口，会明确报错，不误报可用。不静默切换原版或其他 CLI。

仅做必要的类型检查、APK/小型原生模块编译、签名/包内容检查；未做额外测试套件，也未宣称 Android 16 实机或真实模型调用成功。厂商策略、第三方许可及应用商店动态代码规则仍须分别核对，不能以此方案推导授权或审核通过。

## 参考的官方/一手源码

- Android 16 bionic linker：`https://android.googlesource.com/platform/bionic/+/refs/heads/android16-release/linker/linker_main.cpp`，直接入口及 `load_executable`。
- Termux 项目技术文档：`https://github.com/termux/termux-exec-package/blob/master/site/pages/en/projects/docs/technical/index.md`，System Linker Exec 及自身路径、子进程、直接系统调用限制。
- Bun 官方自包含运行图：`https://github.com/oven-sh/bun/tree/main/src/standalone_graph`，自包含程序加载结构；未将当前源码当作 AGY 内部版本的保证。
