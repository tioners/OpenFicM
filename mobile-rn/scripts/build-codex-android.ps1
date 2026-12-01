param(
  [string]$SourceRoot = "",
  [string]$SdkRoot = "",
  [string]$Proxy = "",
  [ValidateSet("dev-small", "release")][string]$Profile = "dev-small",
  [ValidateRange(1,32)][int]$Jobs = 6
)
$ErrorActionPreference = "Stop"
$mobile = Split-Path $PSScriptRoot -Parent
$repo = Split-Path $mobile -Parent
if (-not $SourceRoot) { $SourceRoot = Join-Path $repo ".probe/codex-source" }
if (-not $SdkRoot) { $SdkRoot = $env:ANDROID_HOME }
if (-not $SdkRoot) { $SdkRoot = Join-Path $env:LOCALAPPDATA "Android/Sdk" }
$SourceRoot = (Resolve-Path -LiteralPath $SourceRoot).Path
$expectedCommit = "3d86e43b075adeba2193ec5c22ac92f55afd82e6"
$commit = (& git -C $SourceRoot rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $commit -ne $expectedCommit) { throw "Use pinned official rust-v0.172.0 source ($expectedCommit). Do not silently build another release." }
# The Android build deliberately omits independent V8 host crates, which are not
# required by codex-cli/app-server. Runtime configuration uses direct MCP tools.
$patch = Join-Path $mobile "android/harness/codex-android.patch"
& git -C $SourceRoot apply --reverse --check $patch 2>$null
if ($LASTEXITCODE -ne 0) {
  & git -C $SourceRoot apply --check $patch
  if ($LASTEXITCODE -ne 0) { throw "Source does not match the reviewed Android build patch; refusing to overwrite local changes" }
  & git -C $SourceRoot apply $patch
  if ($LASTEXITCODE -ne 0) { throw "Failed to apply the Android portability patch" }
}
$ndk = Join-Path $SdkRoot "ndk/27.1.12297006"
$bin = Join-Path $ndk "toolchains/llvm/prebuilt/windows-x86_64/bin"
$tools = Join-Path $repo ".probe/toolchains"
$rustup = Join-Path $tools "rustup"
$cargoHome = Join-Path $tools "cargo"
$toolchain = "1.99.1-x86_64-pc-windows-gnu"
$hostLinkers = Join-Path $rustup "toolchains/$toolchain/lib/rustlib/x86_64-pc-windows-gnu/bin/self-contained"
$cmake = Join-Path $SdkRoot "cmake/3.22.1/bin"
$cargo = Join-Path $cargoHome "bin/cargo.exe"
$targetLinker = Join-Path $bin "aarch64-linux-android28-clang.cmd"
foreach ($required in @($cargo, $targetLinker, (Join-Path $rustup "toolchains/$toolchain/lib/rustlib/x86_64-pc-windows-gnu/bin/rust-lld.exe"))) {
  if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw "Missing local build input: $required. Install only into project cache; do not replace Android inputs with Linux artifacts." }
}
$environment = @{
  RUSTUP_HOME = $rustup
  CARGO_HOME = $cargoHome
  RUSTUP_TOOLCHAIN = $toolchain
  RUSTC_WRAPPER = (Join-Path $tools "rustc-wrapper.exe")
  OPENFICM_HOST_DLLTOOL = (Join-Path $bin "llvm-dlltool.exe")
  CARGO_HTTP_MULTIPLEXING = "false"
  CARGO_HTTP_TIMEOUT = "60"
  CARGO_HTTP_LOW_SPEED_LIMIT = "1"
  CARGO_NET_RETRY = "2"
  CMAKE_GENERATOR = "Ninja"
  CARGO_TARGET_DIR = (Join-Path $repo ".probe/codex-android-build")
  CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER = $targetLinker
  CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER = (Join-Path $rustup "toolchains/$toolchain/lib/rustlib/x86_64-pc-windows-gnu/bin/rust-lld.exe")
  CC_aarch64_linux_android = $targetLinker
  CXX_aarch64_linux_android = (Join-Path $bin "aarch64-linux-android28-clang++.cmd")
  AR_aarch64_linux_android = (Join-Path $bin "llvm-ar.exe")
  CARGO_TARGET_AARCH64_LINUX_ANDROID_RUSTFLAGS = "-C link-arg=-Wl,-z,max-page-size=16384"
  ANDROID_NDK_HOME = $ndk
  ANDROID_NDK_ROOT = $ndk
  PATH = "$cargoHome/bin;$hostLinkers;$bin;$cmake;$env:PATH"
}
if ($Proxy) {
  $environment.HTTPS_PROXY = $Proxy
  $environment.HTTP_PROXY = $Proxy
  $environment.CARGO_HTTP_PROXY = $Proxy
  $environment.CARGO_NET_GIT_FETCH_WITH_CLI = "true"
  $environment.GIT_CONFIG_COUNT = "1"
  $environment.GIT_CONFIG_KEY_0 = "http.proxy"
  $environment.GIT_CONFIG_VALUE_0 = $Proxy
}
# A native wrapper bypasses cmd.exe's 8191-character argument limit. Build with
# the pinned compiler directly: no package download, global PATH, or shell wrapper.
$rustc = Join-Path $rustup "toolchains/$toolchain/bin/rustc.exe"
& $rustc (Join-Path $mobile "android/harness/rustc-wrapper.rs") --edition 2021 -C opt-level=1 -C linker-flavor=ld.lld -C link-self-contained=yes -C ("dlltool=" + $environment.OPENFICM_HOST_DLLTOOL) -C ("linker=" + $environment.CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER) -o $environment.RUSTC_WRAPPER
if ($LASTEXITCODE -ne 0) { throw "Could not compile native host wrapper" }
$before = @{}
foreach ($name in $environment.Keys) { $before[$name] = [Environment]::GetEnvironmentVariable($name, "Process"); [Environment]::SetEnvironmentVariable($name, $environment[$name], "Process") }
Push-Location (Join-Path $SourceRoot "codex-rs")
try {
  & $cargo build --locked --target aarch64-linux-android --profile $Profile --jobs $Jobs -p codex-cli --bin codex 2>&1 | Tee-Object -FilePath (Join-Path $repo ".probe/codex-android-build.log")
  if ($LASTEXITCODE -ne 0) { throw "Codex Android compilation failed; no runtime staged and no fallback enabled. See .probe/codex-android-build.log." }
  $profileDir = if ($Profile -eq "dev-small") { "dev-small" } else { "release" }
  $binary = Join-Path $environment.CARGO_TARGET_DIR "aarch64-linux-android/$profileDir/codex"
  $sha512 = (Get-FileHash -LiteralPath $binary -Algorithm SHA512).Hash.ToLowerInvariant()
  node (Join-Path $PSScriptRoot "stage-harness-runtime.mjs") --kernel codex --binary $binary --sha512 $sha512 --version "0.172.0-openficm-android" --model-catalog (Join-Path $SourceRoot "codex-rs/models-manager/models.json") --personal-test
  if ($LASTEXITCODE -ne 0) { throw "Built file failed Android ELF staging validation" }
  $dirty = @(& git -C $SourceRoot diff --name-only)
  $record = @{ sourceRepository = "https://github.com/openai/codex"; tag = "rust-v0.172.0"; commit = $commit; modifiedSourceFiles = $dirty; rustToolchain = $toolchain; ndk = "27.1.12297006"; androidApi = 28; profile = $Profile; binarySha512 = $sha512; deviceExecuted = $false }
  $record | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8 (Join-Path $repo ".probe/codex-android-origin.json")
} finally {
  Pop-Location
  foreach ($name in $before.Keys) { [Environment]::SetEnvironmentVariable($name, $before[$name], "Process") }
}
