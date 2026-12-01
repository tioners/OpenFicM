param([ValidateSet("standalone", "harnessPreview")][string]$BuildType = "harnessPreview", [string]$Proxy = "", [string]$GradleUserHome = (Join-Path $env:USERPROFILE ".gradle"))
$ErrorActionPreference = "Stop"
$mobile = Split-Path $PSScriptRoot -Parent
$classes = Join-Path $mobile "android/app/build/tmp/kotlin-classes/$BuildType"
if (-not (Test-Path -LiteralPath $classes)) { throw "先编译对应 Android 构建类型 $BuildType，再进行真实 Kotlin MCP 类的 JVM 测试" }
if ($Proxy) { $env:HTTPS_PROXY=$Proxy; $env:HTTP_PROXY=$Proxy; $env:NODE_USE_ENV_PROXY="1" }
node (Join-Path $PSScriptRoot "prepare-native-mcp-test.mjs")
if ($LASTEXITCODE -ne 0) { throw "下载 JVM 测试依赖失败" }
$stdlib = Get-ChildItem (Join-Path $GradleUserHome "caches/modules-2/files-2.1/org.jetbrains.kotlin/kotlin-stdlib/2.1.20") -Filter '*.jar' -Recurse -File | Select-Object -First 1
if (-not $stdlib) { throw "未找到项目使用的 Kotlin 2.1.20 stdlib" }
$testRoot = Join-Path $env:TEMP "openficm-native-tests"
$classPath = "$classes;$($stdlib.FullName);$testRoot\json.jar"
$source = Join-Path $PSScriptRoot "native-tests/HarnessMcpServerSmoke.java"
& (Join-Path $env:JAVA_HOME "bin/javac.exe") -encoding UTF-8 -cp $classPath -d $testRoot $source
if ($LASTEXITCODE -ne 0) { throw "Native MCP JVM 测试编译失败" }
& (Join-Path $env:JAVA_HOME "bin/java.exe") -cp "$testRoot;$classPath" com.openfic.mobile.beta.HarnessMcpServerSmoke
if ($LASTEXITCODE -ne 0) { throw "Native MCP JVM 测试失败" }
