package com.openfic.mobile.beta

import android.os.Build
import com.android.apksig.ApkVerifier
import com.facebook.react.bridge.ReactApplicationContext
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.*
import java.net.Proxy
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.KeyStore
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.GZIPInputStream
import java.util.zip.ZipFile
import android.net.Uri

/** Optional CLI data bundles; no PackageInstaller, APK assembly, chmod+exec or privileged processes. */
internal class RuntimeInstaller(private val context: ReactApplicationContext, private val emit: (String, String, Int, String) -> Unit) {
    data class Release(val kernel: String, val version: String, val url: String, val sha512: String, val binarySha512: String?)
    private val busy = AtomicBoolean(false)
    private val cancelled = AtomicBoolean(false)
    @Volatile private var activeCall: Call? = null
    private val maxBytes = 512L * 1024 * 1024
    private fun requireKernel(kernel: String) { require(kernel == "agy" || kernel == "codex") { "Unknown CLI kernel" } }
    private fun checkCancelled() { if (cancelled.get()) throw IOException("已取消内核获取") }
    fun cancel() { cancelled.set(true); activeCall?.cancel() }
    fun isBusy() = busy.get()
    fun hasPendingInstall() = false
    private fun hash(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it.toInt() and 255) }
    private fun digest(file: File, algorithm: String = "SHA-512"): String {
        val md = MessageDigest.getInstance(algorithm)
        file.inputStream().buffered().use { input -> val buffer = ByteArray(65536); var n = input.read(buffer); while (n != -1) { checkCancelled(); md.update(buffer, 0, n); n = input.read(buffer) } }
        return hash(md.digest())
    }
    val runtimeRoot: File get() = File(context.noBackupFilesDir, "cli-runtimes").canonicalFile
    private fun kernelDirectory(kernel: String): File {
        requireKernel(kernel); val root = runtimeRoot; require(root.isDirectory || root.mkdirs())
        val directory = File(root, kernel).canonicalFile
        require(directory.parentFile == root); require(directory.isDirectory || directory.mkdirs()); return directory
    }
    fun installed(kernel: String): JSONObject? {
        val directory = kernelDirectory(kernel); val pointer = File(directory, "current.json")
        if (!pointer.isFile) return null
        require(pointer.length() <= 16384) { "内核记录过大" }
        val metadata = JSONObject(pointer.readText())
        require(metadata.getString("kernel") == kernel && Regex("[a-f0-9]{128}").matches(metadata.getString("binarySha512"))) { "内核记录无效" }
        val binary = File(directory, metadata.getString("binarySha512") + "/runtime").canonicalFile
        require(binary.path.startsWith(directory.path + File.separator) && binary.isFile && binary.length() == metadata.getLong("binaryBytes")) { "内核增量包不完整，请重新获取" }
        return metadata
    }
    fun executable(kernel: String): File? {
        val metadata = installed(kernel) ?: return null
        return File(kernelDirectory(kernel), metadata.getString("binarySha512") + "/runtime").canonicalFile
    }
    fun verifyExecutable(kernel: String): File {
        val metadata = installed(kernel) ?: throw IOException("尚未获取 $kernel 内核")
        val binary = executable(kernel) ?: throw IOException("内核文件缺失")
        // Startup validation does not inherit a previous cancelled download's cancellation flag.
        val md = MessageDigest.getInstance("SHA-512")
        binary.inputStream().buffered().use { input -> val buffer = ByteArray(65536); var n = input.read(buffer); while (n != -1) { md.update(buffer, 0, n); n = input.read(buffer) } }
        require(hash(md.digest()) == metadata.getString("binarySha512")) { "内核文件校验失败，请重新获取；不会运行改动后的文件" }
        return binary
    }
    fun lastMessage(kernel: String) = context.getSharedPreferences(PREFS, 0).getString("$kernel.bundleMessage", "") ?: ""
    fun lastDetails(kernel: String) = context.getSharedPreferences(PREFS, 0).getString("$kernel.bundleDetails", "") ?: ""
    private fun record(kernel: String, message: String, detail: String = "") {
        context.getSharedPreferences(PREFS, 0).edit().putString("$kernel.bundleMessage", message).putString("$kernel.bundleDetails", detail).apply()
    }
    fun legacyPreparedVersion(kernel: String): String? {
        requireKernel(kernel); val directory = File(context.cacheDir, "harness-ready/$kernel")
        val apk = File(directory, "component.apk"); val file = File(directory, "component.json")
        if (!apk.isFile || !file.isFile || file.length() > 16384) return null
        return try { val metadata = JSONObject(file.readText()); if (metadata.getString("kernel") == kernel && metadata.getLong("apkBytes") == apk.length()) metadata.getString("version") else null } catch (_: Exception) { null }
    }
    private fun activate(kernel: String, binary: File, metadata: JSONObject): JSONObject {
        checkCancelled(); verifyElf(binary)
        val actualHash = digest(binary)
        require(actualHash == metadata.getString("binarySha512")) { "内核 SHA-512 不匹配" }
        val directory = kernelDirectory(kernel); val version = File(directory, actualHash).canonicalFile
        require(version.parentFile == directory); require(version.isDirectory || version.mkdirs())
        val temporary = File(version, "runtime.new"); val destination = File(version, "runtime")
        try {
            binary.inputStream().buffered().use { input -> temporary.outputStream().buffered().use { copy(input, it) } }
            require(temporary.setReadable(true, true) && temporary.setWritable(false, false)) { "无法将已校验的内核设为只读" }
            // API 28 retains the legacy direct-exec route. API 29+ uses the system linker and needs no executable bit.
            if (Build.VERSION.SDK_INT < 29) require(temporary.setExecutable(true, true))
            checkCancelled(); require(temporary.renameTo(destination)) { "无法保存内核文件" }
            val pointer = File(directory, "current.json.new")
            pointer.writeText(metadata.put("binaryBytes", destination.length()).put("loader", if (Build.VERSION.SDK_INT >= 29) "system-linker" else "legacy").toString())
            checkCancelled(); require(pointer.renameTo(File(directory, "current.json"))) { "无法启用内核增量包" }
            // The CLI receives read-only data; it is never execve'd from writable app storage on API 29+.
            directory.listFiles()?.filter { it.isDirectory && it.name != actualHash && Regex("[a-f0-9]{128}").matches(it.name) }?.forEach { it.deleteRecursively() }
            record(kernel, "已在 APP 内启用 ${metadata.getString("version")}，无需安装组件；请重新探测")
            emit(kernel, "ready", 100, lastMessage(kernel))
            return JSONObject().put("kernel", kernel).put("version", metadata.getString("version")).put("activated", true)
        } finally { temporary.delete() }
    }
    fun importLegacyPrepared(kernel: String): JSONObject {
        requireKernel(kernel)
        if (!busy.compareAndSet(false, true)) throw IOException("正在管理其他内核")
        cancelled.set(false); var workspace: File? = null
        try {
            require(legacyPreparedVersion(kernel) != null) { "未找到 beta.3 缓存包，请获取一次内核" }
            val directory = File(context.cacheDir, "harness-ready/$kernel"); val apk = File(directory, "component.apk")
            val saved = JSONObject(File(directory, "component.json").readText())
            require(digest(apk) == saved.getString("apkSha512")) { "旧缓存包 SHA-512 不匹配" }
            val store = KeyStore.getInstance("AndroidKeyStore"); store.load(null)
            require(store.containsAlias("OpenFicM_CLI_Runtime_Signer")) { "旧缓存包的本机证书已丢失，请重新获取" }
            val result = ApkVerifier.Builder(apk).setMinCheckedPlatformVersion(28).setMaxCheckedPlatformVersion(Build.VERSION.SDK_INT).build().verify()
            require(result.isVerified && result.signerCertificates.size == 1 && result.signerCertificates[0].encoded.contentEquals(store.getCertificate("OpenFicM_CLI_Runtime_Signer").encoded)) { "旧缓存包不是此 APP 在本机签名的" }
            val dir = stage(); workspace = dir
            ZipFile(apk).use { zip ->
                val entry = zip.getEntry("assets/harness/runtime.json") ?: throw IOException("旧缓存没有内核记录")
                val bytes = zip.getInputStream(entry).use { it.readBytesBounded(16384) }
                val metadata = JSONObject(String(bytes, Charsets.UTF_8)); require(metadata.getString("kernel") == kernel)
                val binaryEntry = zip.getEntry("lib/arm64-v8a/libopenficm_$kernel.so") ?: throw IOException("旧缓存没有内核文件")
                require(binaryEntry.size in 1..maxBytes)
                val binary = File(dir, "runtime.bin")
                zip.getInputStream(binaryEntry).use { input -> binary.outputStream().buffered().use { copy(input, it, binaryEntry.size) } }
                val activated = activate(kernel, binary, metadata)
                apk.delete(); File(directory, "component.json").delete() // Save space after successful import only.
                return activated
            }
        } catch (e: Exception) { record(kernel, "导入旧缓存失败：${e.message}"); throw e }
        finally { workspace?.deleteRecursively(); busy.set(false) }
    }
    private fun InputStream.readBytesBounded(limit: Int): ByteArray {
        val bytes = ByteArrayOutputStream(); val buffer = ByteArray(2048); var n = read(buffer)
        while (n != -1) { checkCancelled(); require(bytes.size() + n <= limit); bytes.write(buffer, 0, n); n = read(buffer) }; return bytes.toByteArray()
    }
    fun uninstall(kernel: String) {
        requireKernel(kernel); kernelDirectory(kernel).deleteRecursively()
        record(kernel, "已移除 APP 内的 $kernel 内核，作品与模型设置保留")
    }
    private fun allowed(url: String, kernel: String, manifest: Boolean): Boolean {
        val uri = try { Uri.parse(url) } catch (_: Exception) { return false }
        if (uri.scheme != "https" || uri.userInfo != null || uri.fragment != null || (uri.port != -1 && uri.port != 443)) return false
        val host = uri.host ?: return false
        return if (manifest) {
            if (kernel == "agy") url == AGY_MANIFEST else url == CODEX_MANIFEST
        } else if (kernel == "agy") {
            host == "storage.googleapis.com" && uri.path?.startsWith("/antigravity-public/antigravity-cli/") == true && uri.path?.endsWith("/android-arm/cli_android_arm64.tar.gz") == true && uri.query == null
        } else {
            (host == "github.com" && uri.path?.startsWith("/tioners/OpenFicM/releases/download/") == true) || host == "release-assets.githubusercontent.com" || host == "objects.githubusercontent.com"
        }
    }
    private fun transfer(url: String, kernel: String, file: File, manifest: Boolean) {
        val client = OkHttpClient.Builder().proxy(ProxyClientFactory.proxy ?: Proxy.NO_PROXY).followRedirects(false).followSslRedirects(false)
            .connectTimeout(30, TimeUnit.SECONDS).readTimeout(90, TimeUnit.SECONDS).callTimeout(20, TimeUnit.MINUTES).build()
        var current = url
        for (redirect in 0..5) {
            checkCancelled(); require(allowed(current, kernel, manifest)) { "运行包地址不属于配置的可信来源" }
            val call = client.newCall(Request.Builder().url(current).header("User-Agent", "OpenFicM-CLI-Runtime-Installer").build()); activeCall = call
            call.execute().use { response ->
                if (response.code in 300..399) {
                    val location = response.header("Location") ?: throw IOException("下载重定向缺少地址")
                    current = response.request.url.resolve(location)?.toString() ?: throw IOException("下载重定向无效")
                } else {
                    if (!response.isSuccessful) throw IOException("运行包获取失败，HTTP ${response.code}")
                    val body = response.body ?: throw IOException("运行包响应为空")
                    val limit = if (manifest) 65536L else maxBytes
                    val length = body.contentLength(); if (length > limit) throw IOException("运行包超过大小限制")
                    body.byteStream().use { input -> file.outputStream().buffered().use { output ->
                        val buffer = ByteArray(65536); var total = 0L; var lastPercent = -2; var n = input.read(buffer)
                        while (n != -1) {
                            checkCancelled(); total += n; if (total > limit) throw IOException("运行包超过大小限制")
                            output.write(buffer, 0, n)
                            if (!manifest) { val percent = if (length > 0) (total * 100 / length).toInt() else -1; if (percent != lastPercent) { emit(kernel, "downloading", percent, "已下载 ${total / 1024 / 1024} MiB"); lastPercent = percent } }
                            n = input.read(buffer)
                        }
                        if (length >= 0 && length != total) throw IOException("运行包下载不完整")
                    } }
                    activeCall = null; return
                }
            }
        }
        throw IOException("运行包重定向次数过多")
    }
    private fun release(kernel: String, dir: File): Release {
        requireKernel(kernel)
        val file = File(dir, "manifest.json"); transfer(if (kernel == "agy") AGY_MANIFEST else CODEX_MANIFEST, kernel, file, true)
        val meta = JSONObject(file.readText())
        val version = meta.getString("version"); val url = meta.getString("url"); val sha = meta.getString("sha512").lowercase()
        require(Regex("\\d+\\.\\d+\\.\\d+(?:[-+][a-zA-Z0-9.-]+)?").matches(version) && Regex("[a-f0-9]{128}").matches(sha) && allowed(url, kernel, false)) { "官方发布清单格式或来源无效" }
        val binaryHash = if (kernel == "codex") meta.getString("binarySha512").lowercase() else null
        require(binaryHash == null || Regex("[a-f0-9]{128}").matches(binaryHash)) { "Codex 二进制校验值无效" }
        return Release(kernel, version, url, sha, binaryHash)
    }
    private fun stage(): File {
        val base = File(context.cacheDir, "harness-download").canonicalFile; base.mkdirs()
        val dir = File(base, UUID.randomUUID().toString()).canonicalFile
        require(dir.parentFile == base && dir.mkdirs()) { "无法创建内核暂存目录" }; return dir
    }
    fun checkUpdate(kernel: String): JSONObject {
        if (!busy.compareAndSet(false, true)) throw IOException("正在获取其他内核")
        cancelled.set(false); var dir: File? = null
        try { val workspace = stage(); dir = workspace; val item = release(kernel, workspace); return JSONObject().put("kernel", kernel).put("version", item.version).put("installedVersion", installed(kernel)?.optString("version") ?: "") }
        finally { activeCall = null; dir?.deleteRecursively(); busy.set(false) }
    }
    private fun copy(input: InputStream, output: OutputStream, count: Long? = null) {
        val buffer = ByteArray(65536); var remaining = count ?: Long.MAX_VALUE
        while (remaining > 0) { checkCancelled(); val n = input.read(buffer, 0, minOf(buffer.size.toLong(), remaining).toInt()); if (n < 0) { if (count != null) throw IOException("运行包归档不完整"); break }; output.write(buffer, 0, n); remaining -= n }
    }
    private fun extract(archive: File, output: File, kernel: String) {
        val expected = if (kernel == "agy") "antigravity" else "codex"
        var found = false; var expanded = 0L
        GZIPInputStream(archive.inputStream().buffered()).use { input ->
            while (true) {
                val header = ByteArray(512); var at = 0
                while (at < header.size) { val n = input.read(header, at, header.size - at); if (n < 0) break; at += n }
                if (at == 0) break; if (at != 512) throw IOException("运行包 tar 头不完整")
                if (header.all { it == 0.toByte() }) break
                fun field(offset: Int, size: Int) = String(header, offset, size, Charsets.US_ASCII).trim('\u0000', ' ')
                val name = field(0, 100); val size = field(124, 12).toLongOrNull(8) ?: throw IOException("运行包 tar 大小无效")
                val checksum = field(148, 8).toLongOrNull(8) ?: throw IOException("运行包 tar 校验无效")
                val actual = header.indices.sumOf { if (it in 148..155) 32L else (header[it].toInt() and 255).toLong() }
                require(checksum == actual && size in 0..maxBytes && !name.startsWith("/") && !name.split('/').contains("..")) { "运行包 tar 结构无效" }
                expanded += size; require(expanded <= maxBytes + 16 * 1024 * 1024) { "运行包解压内容超过限制" }
                if (name == expected || name == "./$expected") {
                    require(!found && (header[156] == 0.toByte() || header[156] == '0'.code.toByte())) { "运行包包含重复或非普通内核文件" }
                    output.outputStream().buffered().use { copy(input, it, size) }; found = true
                } else { copy(input, object : OutputStream() { override fun write(value: Int) {} override fun write(b: ByteArray, off: Int, len: Int) {} }, size) }
                val padding = (512 - size % 512) % 512; copy(input, object : OutputStream() { override fun write(value: Int) {} override fun write(b: ByteArray, off: Int, len: Int) {} }, padding)
            }
        }
        require(found && output.length() > 0) { "运行包没有所需 Android 内核" }
    }
    private fun verifyElf(file: File) {
        RandomAccessFile(file, "r").use { input ->
            val header = ByteArray(64); input.readFully(header); val h = ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN)
            require(header.take(6) == listOf(127.toByte(), 69.toByte(), 76.toByte(), 70.toByte(), 2.toByte(), 1.toByte()) && h.getShort(16).toInt() == 3 && h.getShort(18).toInt() == 183) { "内核不是 Android ARM64 ELF" }
            val offset = h.getLong(32); val entry = h.getShort(54).toInt() and 65535; val count = h.getShort(56).toInt() and 65535
            require(offset >= 64 && entry >= 56 && count in 1..256 && offset + entry.toLong() * count <= file.length()) { "ELF 程序头无效" }
            var interpreter = false; var loads = 0
            for (i in 0 until count) {
                input.seek(offset + i.toLong() * entry); val data = ByteArray(entry); input.readFully(data); val p = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
                if (p.getInt(0) == 1) { require(p.getLong(48) >= 16384) { "内核未对齐到 16 KiB" }; loads++ }
                if (p.getInt(0) == 3) { val at = p.getLong(8); val size = p.getLong(32); require(at >= 0 && size in 1..256 && at + size <= file.length()); input.seek(at); val value = ByteArray(size.toInt()); input.readFully(value); interpreter = String(value, Charsets.US_ASCII).trimEnd('\u0000') == "/system/bin/linker64" }
            }
            require(interpreter && loads > 0) { "内核不是 Android Bionic 程序" }
        }
    }
    fun install(kernel: String): JSONObject {
        requireKernel(kernel); require(Build.SUPPORTED_ABIS.contains("arm64-v8a")) { "仅支持 ARM64 手机" }
        if (!busy.compareAndSet(false, true)) throw IOException("正在管理其他内核")
        cancelled.set(false); var workspace: File? = null
        try {
            val dir = stage(); workspace = dir
            emit(kernel, "checking", -1, "获取可信来源的内核增量清单")
            val item = release(kernel, dir); val archive = File(dir, "runtime.tar.gz"); transfer(item.url, kernel, archive, false)
            emit(kernel, "verifying", -1, "校验运行包 SHA-512")
            require(digest(archive) == item.sha512) { "运行包 SHA-512 不匹配，拒绝启用" }
            val binary = File(dir, "runtime.bin"); emit(kernel, "extracting", -1, "在 APP 内解包，无需系统安装")
            extract(archive, binary, kernel); verifyElf(binary); val binaryHash = digest(binary)
            require(item.binarySha512 == null || item.binarySha512 == binaryHash) { "Codex 内核 SHA-512 不匹配" }
            return activate(kernel, binary, JSONObject().put("kernel", kernel).put("version", item.version).put("binarySha512", binaryHash).put("archiveSha512", item.sha512).put("sourceUrl", item.url))
        } catch (e: Exception) { record(kernel, "内核获取失败：${e.message}"); throw e }
        finally { activeCall = null; workspace?.deleteRecursively(); busy.set(false) }
    }
    companion object {
        const val PREFS = "openficm_runtime_installer"
        const val AGY_MANIFEST = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/android_arm64.json"
        const val CODEX_MANIFEST = "https://raw.githubusercontent.com/tioners/OpenFicM/cli-harness-beta/mobile-rn/android/harness/codex-runtime-release.json"
    }
}
