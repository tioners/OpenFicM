package com.openfic.mobile.beta

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** 仅执行 APK 安装目录中的两个固定 CLI。禁止任意路径、shell 拼接及 filesDir chmod+exec。 */
class HarnessModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "OpenFicMHarness"
  private val io = Executors.newCachedThreadPool()
  private val sessions = ConcurrentHashMap<String, Session>()
  private val lock = Any()
  private var starting = false
  private var maintaining = false
  private fun emitRuntime(kernel: String, stage: String, percent: Int, message: String) {
    if (!context.hasActiveReactInstance()) return
    val event = Arguments.createMap()
    event.putString("kernel", kernel); event.putString("stage", stage)
    event.putInt("percent", percent); event.putString("message", message)
    context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit("OpenFicMHarnessRuntimeEvent", event)
  }
  private val runtimeInstaller = RuntimeInstaller(context, ::emitRuntime)
  init {
    RuntimeInstallFlow.changed = { kernel -> emitRuntime(kernel, "installResult", -1, runtimeInstaller.lastMessage(kernel)) }
  }
  private class SetupError(message: String) : IllegalArgumentException(message)
  private val root get() = File(context.filesDir, "harness").canonicalFile

  private inner class Session(val id: String, val process: Process, val mcp: HarnessMcpServer, val secrets: List<String>, val processGroup: Int) {
    val closed = AtomicBoolean(false)
    val stdin = process.outputStream.bufferedWriter(Charsets.UTF_8)
    fun redact(text: String): String = secrets.fold(text) { value, key -> if (key.isNotEmpty()) value.replace(key, "[redacted]") else value }
    fun close() {
      if (!closed.compareAndSet(false, true)) return
      try { mcp.close() } catch (_: Exception) {}
      // 先终止进程释放 pipe，再关闭 writer；否则大输入阻塞时 close() 也可能挂住。
      try { android.system.Os.kill(-processGroup, android.system.OsConstants.SIGKILL) } catch (_: Exception) {}
      process.destroy()
      if (process.isAlive) process.destroyForcibly()
      try { stdin.close() } catch (_: Exception) {}
      sessions.remove(id, this)
    }
  }

  private fun executable(kernel: String): File {
    val name = when (kernel) { "agy" -> "libopenficm_agy.so"; "codex" -> "libopenficm_codex.so"; else -> throw IllegalArgumentException("Unknown kernel") }
    runtimeInstaller.executable(kernel)?.let { return it }
    // 同内核旧版捆绑文件兼容；绝不切换为其他内核。
    val dir = File(context.applicationInfo.nativeLibraryDir).canonicalFile
    val file = File(dir, name).canonicalFile
    require(file.parentFile == dir) { "Invalid runtime path" }
    return file
  }

  private fun launcher(): File = File(context.applicationInfo.nativeLibraryDir, "libopenficm_launcher.so").canonicalFile

  private fun emit(id: String, type: String, values: Map<String, Any?> = emptyMap()) {
    if (!context.hasActiveReactInstance()) return
    val event = Arguments.createMap()
    event.putString("runId", id); event.putString("type", type)
    values.forEach { (key, value) -> when (value) { is String -> event.putString(key, value); is Int -> event.putInt(key, value); is Boolean -> event.putBoolean(key, value); null -> event.putNull(key) } }
    context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit("OpenFicMHarnessEvent", event)
  }

  @ReactMethod fun addListener(eventName: String) { /* NativeEventEmitter contract */ }
  @ReactMethod fun removeListeners(count: Double) { /* NativeEventEmitter contract */ }

  @ReactMethod fun status(promise: Promise) {
    io.execute {
      val result = Arguments.createMap()
      for (kernel in listOf("codex", "agy")) {
        val row = Arguments.createMap()
        row.putBoolean("installed", false); row.putBoolean("available", false)
        row.putString("lastInstallMessage", runtimeInstaller.lastMessage(kernel))
        row.putBoolean("installPending", runtimeInstaller.hasPendingInstall())
        row.putBoolean("confirmationReady", RuntimeInstallFlow.hasConfirmation(kernel) && runtimeInstaller.pendingFor(kernel))
        row.putString("installDetails", runtimeInstaller.lastDetails(kernel))
        try {
          runtimeInstaller.preparedVersion(kernel)?.let { row.putString("preparedVersion", it) }
          if (runtimeInstaller.hasComponent(kernel)) {
            row.putBoolean("installed", true); row.putString("source", "downloaded")
          }
          val metadata = runtimeInstaller.installed(kernel)
          val file = executable(kernel)
          row.putBoolean("installed", file.isFile)
          if (metadata != null) row.putString("installedVersion", metadata.getString("version"))
          row.putString("source", if (metadata != null) "downloaded" else if (file.isFile) "bundled" else "none")
          val catalogReady = kernel != "codex" || context.assets.list("harness")?.contains("codex-model-catalog.json") == true
          if (!file.isFile || !file.canExecute() || !launcher().isFile || !catalogReady) {
            row.putString("reason", "尚未安装可执行的 $kernel Android 内核，请在此按需获取")
          } else if (synchronized(lock) { starting || sessions.isNotEmpty() || maintaining } || runtimeInstaller.hasPendingInstall()) {
            row.putString("reason", "内核任务或安装正在进行，请完成后重新探测")
          } else {
            var process: Process? = null
            try {
              val probeHome = File(root, "probe/$kernel").apply { mkdirs() }
              val builder = ProcessBuilder(file.absolutePath, "--version").directory(probeHome).redirectErrorStream(true)
              val originalPath = builder.environment()["PATH"] ?: "/system/bin"
              builder.environment().clear()
              builder.environment().putAll(mapOf("PATH" to originalPath, "HOME" to probeHome.absolutePath, "CODEX_HOME" to probeHome.absolutePath, "TMPDIR" to context.cacheDir.absolutePath))
              val running = builder.start(); process = running
              val output = StringBuilder()
              val reader = Thread { try { running.inputStream.bufferedReader().use { r ->
                val chars = CharArray(512); var n = r.read(chars)
                while (n >= 0) { synchronized(output) { if (output.length < 2048) output.append(chars, 0, minOf(n, 2048 - output.length)) }; n = r.read(chars) }
              } } catch (_: Exception) {} }
              reader.isDaemon = true; reader.start()
              if (!running.waitFor(8, TimeUnit.SECONDS)) throw IllegalStateException("Probe timeout")
              reader.join(500)
              val text = synchronized(output) { output.toString().trim() }
              if (running.exitValue() != 0 || !Regex("\\d+\\.\\d+").containsMatchIn(text)) throw IllegalStateException("Probe failed")
              row.putBoolean("available", true); row.putString("version", text.take(180))
            } catch (_: Exception) { row.putString("reason", "$kernel 已安装但启动探测失败，请检查 ABI、Android 执行限制和系统版本") }
            finally { process?.destroy(); if (process?.isAlive == true) process.destroyForcibly() }
          }
        } catch (e: Exception) { row.putString("reason", e.message ?: "读取内核组件失败") }
        catch (_: LinkageError) { row.putString("reason", "当前系统无法加载内核安装组件") }
        result.putMap(kernel, row)
      }
      promise.resolve(result)
    }
  }

  private fun maintainRuntime(promise: Promise, allowPendingKernel: String? = null, action: () -> JSONObject) {
    synchronized(lock) {
      val pending = if (allowPendingKernel == null) runtimeInstaller.hasPendingInstall() else runtimeInstaller.hasPendingOtherThan(allowPendingKernel)
      if (starting || sessions.isNotEmpty() || maintaining || pending) {
        promise.reject("RUNTIME_BUSY", "请先停止 CLI 创作任务并完成系统安装确认，再管理内核"); return
      }
      maintaining = true
    }
    io.execute {
      try {
        val data = action(); val result = Arguments.createMap()
        data.keys().forEach { key -> when (val value = data.get(key)) {
          is String -> result.putString(key, value)
          is Boolean -> result.putBoolean(key, value)
          is Number -> result.putDouble(key, value.toDouble())
        } }
        promise.resolve(result)
      } catch (e: Exception) { promise.reject("RUNTIME_INSTALL", e.message ?: "内核获取失败，请检查网络、空间和系统安装权限") }
      catch (_: LinkageError) { promise.reject("RUNTIME_SIGNING", "此 Android 系统无法加载本机签名组件，请反馈系统版本") }
      finally { synchronized(lock) { maintaining = false } }
    }
  }
  @ReactMethod fun checkRuntimeUpdate(kernel: String, promise: Promise) = maintainRuntime(promise) { runtimeInstaller.checkUpdate(kernel) }
  @ReactMethod fun installRuntime(kernel: String, promise: Promise) = maintainRuntime(promise) { runtimeInstaller.install(kernel) }
  @ReactMethod fun retryRuntimeInstall(kernel: String, promise: Promise) = maintainRuntime(promise, kernel) { runtimeInstaller.retryInstall(kernel) }
  @ReactMethod fun cancelPendingRuntimeInstall(kernel: String, promise: Promise) = maintainRuntime(promise, kernel) {
    runtimeInstaller.cancelPendingSession(kernel); JSONObject().put("kernel", kernel)
  }
  @ReactMethod fun confirmRuntimeInstall(kernel: String, promise: Promise) {
    synchronized(lock) {
      if (starting || sessions.isNotEmpty() || maintaining) { promise.reject("RUNTIME_BUSY", "请先停止 CLI 任务或等待获取完成"); return }
      maintaining = true
    }
    UiThreadUtil.runOnUiThread {
      try {
        require(kernel == "codex" || kernel == "agy")
        val activity = context.currentActivity ?: throw SetupError("请返回 OpenFicM 前台页面后确认安装")
        require(!activity.isFinishing && !activity.isDestroyed) { "前台页面已关闭，请返回后重试" }
        val confirmation = RuntimeInstallFlow.confirmation(kernel) ?: throw SetupError("没有待确认的系统页面，请点“重试安装（免下载）”")
        activity.startActivity(confirmation); promise.resolve(null)
      } catch (e: Exception) { promise.reject("RUNTIME_CONFIRM", e.message ?: "无法从前台打开安装确认") }
      finally { synchronized(lock) { maintaining = false } }
    }
  }
  @ReactMethod fun openPreparedRuntimeInstaller(kernel: String, promise: Promise) {
    synchronized(lock) {
      if (starting || sessions.isNotEmpty() || maintaining || runtimeInstaller.hasPendingOtherThan(kernel)) {
        promise.reject("RUNTIME_BUSY", "请先停止 CLI 任务或完成另一内核的安装"); return
      }
      maintaining = true
    }
    io.execute {
      try {
        val intent = runtimeInstaller.fileInstallIntent(kernel)
        UiThreadUtil.runOnUiThread {
          try {
            val activity = context.currentActivity ?: throw SetupError("请返回 OpenFicM 前台页面后安装")
            require(!activity.isFinishing && !activity.isDestroyed)
            activity.startActivity(intent); promise.resolve(null)
          } catch (e: Exception) { promise.reject("RUNTIME_FILE_INSTALL", e.message ?: "无法打开系统文件安装器") }
          finally { synchronized(lock) { maintaining = false } }
        }
      } catch (e: Exception) { synchronized(lock) { maintaining = false }; promise.reject("RUNTIME_FILE_INSTALL", e.message ?: "缓存安装包不可用，请重新获取") }
      catch (_: LinkageError) { synchronized(lock) { maintaining = false }; promise.reject("RUNTIME_FILE_INSTALL", "无法自检组件 APK，请反馈系统版本") }
    }
  }
  @ReactMethod fun cancelRuntimeInstall(promise: Promise) { runtimeInstaller.cancel(); promise.resolve(null) }
  @ReactMethod fun openRuntimeInstallPermission(promise: Promise) {
    try { runtimeInstaller.openPermission(); promise.resolve(null) }
    catch (_: Exception) { promise.reject("RUNTIME_PERMISSION", "无法打开系统安装权限页面，请在系统设置中允许此应用安装未知应用") }
  }
  @ReactMethod fun uninstallRuntime(kernel: String, promise: Promise) = maintainRuntime(promise) {
    runtimeInstaller.uninstall(kernel); JSONObject().put("kernel", kernel)
  }

  private fun hash(value: String) = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
  private fun writeInside(dir: File, name: String, content: String) {
    val file = File(dir, name).canonicalFile
    require(file.path.startsWith(dir.canonicalPath + File.separator)) { "File outside workspace" }
    require(content.length <= if (name == "model-catalog.json") 4_000_000 else 524_288) { "File too large" }
    file.parentFile?.mkdirs(); file.writeText(content, Charsets.UTF_8)
  }
  private fun safeWorkspaceName(name: String) = name == "AGENTS.md" || Regex("\\.agents/skills/[a-zA-Z0-9_-]+/SKILL\\.md").matches(name)

  @ReactMethod fun start(options: ReadableMap, promise: Promise) {
    synchronized(lock) {
      if (starting || sessions.isNotEmpty() || maintaining || runtimeInstaller.hasPendingInstall()) { promise.reject("HARNESS_BUSY", "已有手机 CLI 任务或内核安装在进行，请先停止任务或完成安装确认"); return }
      starting = true
    }
    io.execute {
      var process: Process? = null; var mcp: HarnessMcpServer? = null
      try {
        val data = JSONObject(options.toHashMap())
        val kernel = data.getString("kernel"); val id = data.getString("runId")
        require(Regex("[a-zA-Z0-9_-]{1,100}").matches(id)) { "Invalid run ID" }
        val binary = executable(kernel); val launch = launcher(); require(launch.isFile && launch.canExecute()); require(binary.isFile && binary.canExecute()) { "Runtime not installed" }
        val scope = data.getString("scope"); require(scope.length in 1..1024) { "Invalid scope" }
        val home = File(root, "homes/$kernel/${hash(scope)}").apply { mkdirs() }.canonicalFile
        val workspace = File(root, "workspaces/${hash(scope)}").apply { mkdirs() }.canonicalFile
        require(home.path.startsWith(root.path + File.separator) && workspace.path.startsWith(root.path + File.separator))
        val files = data.getJSONArray("files"); require(files.length() <= 150)
        val names = mutableSetOf<String>(); var total = 0
        for (i in 0 until files.length()) {
          val file = files.getJSONObject(i); val name = file.getString("name"); val text = file.getString("content")
          require(safeWorkspaceName(name)); require(names.add(name)); total += text.length; require(total <= 4_000_000)
          writeInside(workspace, name, text)
        }
        // 只清理此前由应用明确写入的受限指导文件，禁止递归删除或动用户书稿。
        val owned = File(workspace, ".openficm-owned-files.json").canonicalFile
        require(owned.path.startsWith(workspace.path + File.separator))
        val previous = try { JSONArray(owned.readText()) } catch (_: Exception) { JSONArray() }
        for (i in 0 until previous.length()) {
          val name = previous.optString(i)
          if (safeWorkspaceName(name) && !names.contains(name)) {
            val target = File(workspace, name).canonicalFile
            if (target.path.startsWith(workspace.path + File.separator) && target.isFile) target.delete()
          }
        }
        owned.writeText(JSONArray(names.toList()).toString())
        val key = data.getString("apiKey"); require(key.isNotBlank() && key == key.trim() && key.length <= 4096 && !key.any { it.code < 32 || it.code == 127 }) { "Invalid key" }
        val argsJson = data.getJSONArray("arguments")
        val args = (0 until argsJson.length()).map { argsJson.getString(it) }
        if (kernel == "codex") require(args == listOf("app-server", "--listen", "stdio://"))
        else {
          val prefix = listOf("--input-format", "stream-json", "--output-format", "stream-json", "--mode", "default")
          require(args.take(6) == prefix && (args.size - 6) % 2 == 0 && args.size <= 12)
          for (i in 6 until args.size step 2) { require(args[i] in listOf("--model", "--conversation", "--agent")); require(args[i+1].isNotBlank() && !args[i+1].startsWith("-") && !args[i+1].any { it.code < 32 }) }
        }
        val token = java.util.UUID.randomUUID().toString() + java.util.UUID.randomUUID().toString()
        val tools = data.getJSONArray("tools"); require(tools.length() <= 100)
        mcp = HarnessMcpServer(token, tools) { callId, name, arguments -> emit(id, "tool", mapOf("callId" to callId, "name" to name, "argumentsJson" to arguments.toString())) }
        val settings = data.getString("settingsContent"); require(settings.length <= 262_144 && !settings.contains(key))
        if (kernel == "agy") {
          require(JSONObject(settings).optString("modelProvider") == "gemini")
          writeInside(home, ".gemini/antigravity-cli/settings.json", settings)
          val bridge = JSONObject().put("serverUrl", mcp.url).put("headers", JSONObject().put("Authorization", "Bearer $token")).put("timeoutSeconds", 600)
          writeInside(home, ".gemini/config/mcp_config.json", JSONObject().put("mcpServers", JSONObject().put("openficm", bridge)).toString())
        } else {
          val bridge = "\n[mcp_servers.openficm]\nurl = ${JSONObject.quote(mcp.url)}\nbearer_token_env_var = \"OPENFICM_TOOL_BRIDGE_TOKEN\"\ndefault_tools_approval_mode = \"auto\"\n"
          // Model metadata can force Code Mode despite feature=false. Ship the
          // reviewed public catalog with direct MCP exposure and no native patch tool.
          val catalog = try { context.assets.open("harness/codex-model-catalog.json").bufferedReader().use { it.readText() } }
            catch (_: Exception) { throw SetupError("Codex 缺少手机作品工具目录，请安装完整双内核 APK") }
          val catalogPath = "model-catalog.json"
          writeInside(home, catalogPath, catalog)
          val modelConfig = "model_catalog_json = ${JSONObject.quote(File(home, catalogPath).absolutePath)}\n"
          writeInside(home, "config.toml", modelConfig + settings + bridge)
        }
        val launcherToken = java.util.UUID.randomUUID().toString()
        val builder = ProcessBuilder(listOf(launch.absolutePath, binary.absolutePath) + args).directory(workspace)
        val path = builder.environment()["PATH"] ?: "/system/bin"
        val env = builder.environment(); env.clear()
        env.putAll(mapOf("HOME" to home.absolutePath, "CODEX_HOME" to home.absolutePath, "TMPDIR" to context.cacheDir.absolutePath, "PATH" to path, "SHELL" to "/system/bin/sh", "OPENFICM_TOOL_BRIDGE_TOKEN" to token, "OPENFICM_LAUNCHER_TOKEN" to launcherToken))
        // 应用内 HTTP 代理要显式传给 CLI；不能以为 OkHttp 的设置会影响另一个进程。
        val proxy = ProxyConfigStore.load(context)
        if (proxy.protocol.isNotBlank() && proxy.port > 0) {
          val protocol = proxy.protocol.trim().lowercase()
          if (protocol !in listOf("http", "https")) throw SetupError("CLI 当前仅透传应用内 HTTP 代理；SOCKS 设置不能静默忽略。可改用 HTTP 代理，或使用系统 VPN 并关闭应用内代理")
          val proxyUrl = java.net.URI("http", null, proxy.host, proxy.port, null, null, null).toASCIIString()
          env["HTTP_PROXY"] = proxyUrl; env["HTTPS_PROXY"] = proxyUrl
          env["http_proxy"] = proxyUrl; env["https_proxy"] = proxyUrl
          env["NO_PROXY"] = "127.0.0.1,localhost"; env["no_proxy"] = "127.0.0.1,localhost"
        }
        if (kernel == "agy") { env["GEMINI_API_KEY"] = key; env["GOOGLE_GEMINI_BASE_URL"] = data.getString("baseUrl") }
        else env["OPENFICM_CODEX_API_KEY"] = key
        mcp.start(); process = builder.start()
        // 精确读取启动器第一行，不用 BufferedReader，避免预取并丢失 CLI 的 stderr。
        val header = java.io.ByteArrayOutputStream()
        while (true) { val b = process.errorStream.read(); if (b < 0 || b == 10) break; require(header.size() < 256); header.write(b) }
        val fields = header.toString("US-ASCII").split(':')
        require(fields.size == 3 && fields[0] == "OPENFICM_RUN_GROUP" && fields[1] == launcherToken)
        val group = fields[2].toInt(); require(group > 0)
        val session = Session(id, process, mcp, listOf(key, token), group); sessions[id] = session
        fun pump(stream: InputStream, type: String): Thread = Thread({
          try { stream.reader(Charsets.UTF_8).use { reader ->
            val buffer = CharArray(8192); val pending = StringBuilder(); var n = reader.read(buffer)
            while (n >= 0) {
              if (n > 0) pending.append(buffer, 0, n)
              var end = pending.indexOf("\n")
              while (end >= 0) {
                require(end <= 2_000_000) { "Protocol line too large" }
                // Key/桥 token 不含换行。整行脱敏避免密钥恰好跨 pipe chunk 边界泄露。
                emit(id, type, mapOf("data" to session.redact(pending.substring(0, end + 1))))
                pending.delete(0, end + 1); end = pending.indexOf("\n")
              }
              require(pending.length <= 2_000_000) { "Protocol line too large" }
              n = reader.read(buffer)
            }
            if (pending.isNotEmpty()) emit(id, type, mapOf("data" to session.redact(pending.toString())))
          } }
          catch (_: Exception) { if (!session.closed.get()) { emit(id, "stderr", mapOf("data" to "CLI 输出流失败或超过长度上限\n")); session.close() } }
        }, "OpenFicM-$kernel-$type").apply { isDaemon = true; start() }
        val stdout = pump(process.inputStream, "stdout"); val stderr = pump(process.errorStream, "stderr")
        io.execute { val exit = try { session.process.waitFor() } catch (_: Exception) { -1 }; stdout.join(2000); stderr.join(2000); emit(id, "exit", mapOf("code" to exit)); session.close() }
        val result = Arguments.createMap(); result.putString("runId", id); result.putString("cwd", workspace.absolutePath)
        promise.resolve(result)
      } catch (e: Exception) {
        try { mcp?.close() } catch (_: Exception) {}
        process?.destroy(); if (process?.isAlive == true) process.destroyForcibly()
        promise.reject("HARNESS_START", if (e is SetupError) e.message else "手机 CLI 启动失败（${e.javaClass.simpleName}），请检查已安装内核与配置；未回退到内置助手")
      } finally { synchronized(lock) { starting = false } }
    }
  }

  @ReactMethod fun write(runId: String, text: String, promise: Promise) {
    io.execute {
      val session = sessions[runId]
      try { require(session != null && !session.closed.get()); require(text.length <= 524_288); synchronized(session.stdin) { session.stdin.write(text); session.stdin.flush() }; promise.resolve(null) }
      catch (_: Exception) { promise.reject("HARNESS_WRITE", "CLI 输入失败或进程已停止") }
    }
  }
  @ReactMethod fun toolResult(runId: String, callId: String, text: String, isError: Boolean, promise: Promise) {
    if (text.length > 1_048_576) { promise.reject("HARNESS_TOOL_SIZE", "工具输出过大"); return }
    sessions[runId]?.mcp?.complete(callId, text, isError); promise.resolve(null)
  }
  @ReactMethod fun stop(runId: String, promise: Promise) {
    io.execute { sessions[runId]?.close(); promise.resolve(null) }
  }
  override fun invalidate() { RuntimeInstallFlow.changed = null; runtimeInstaller.cancel(); sessions.values.toList().forEach { it.close() }; io.shutdownNow(); super.invalidate() }
}
