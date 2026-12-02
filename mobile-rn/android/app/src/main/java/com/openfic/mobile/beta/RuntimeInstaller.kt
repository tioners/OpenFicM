package com.openfic.mobile.beta

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import com.android.apksig.ApkSigner
import com.android.apksig.ApkVerifier
import com.facebook.react.bridge.ReactApplicationContext
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.*
import java.math.BigInteger
import java.net.Proxy
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.cert.X509Certificate
import java.util.Date
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.GZIPInputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import javax.security.auth.x500.X500Principal

/** Downloads are data only. Executables run only after explicit Android package installation. */
internal class RuntimeInstaller(private val context: ReactApplicationContext, private val emit: (String, String, Int, String) -> Unit) {
    data class Release(val kernel: String, val version: String, val url: String, val sha512: String, val binarySha512: String?)
    private val busy = AtomicBoolean(false)
    private val cancelled = AtomicBoolean(false)
    @Volatile private var activeCall: Call? = null
    private val maxBytes = 512L * 1024 * 1024
    private fun requireKernel(kernel: String) { require(kernel == "agy" || kernel == "codex") { "Unknown CLI kernel" } }
    private fun packageName(kernel: String): String { requireKernel(kernel); return "${context.packageName}.runtime.$kernel" }
    private fun checkCancelled() { if (cancelled.get()) throw IOException("已取消内核获取") }
    fun cancel() { cancelled.set(true); activeCall?.cancel() }
    fun isBusy() = busy.get()
    fun hasPendingInstall(): Boolean = listOf("codex", "agy").any { pendingFor(it) }
    fun hasPendingOtherThan(kernel: String): Boolean = listOf("codex", "agy").any { it != kernel && pendingFor(it) }
    fun pendingFor(kernel: String): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return if (!prefs.getBoolean("$kernel.pending", false)) false
        else {
            val session = prefs.getInt("$kernel.session", -1)
            if (session >= 0 && context.packageManager.packageInstaller.getSessionInfo(session) == null) {
                prefs.edit().putBoolean("$kernel.pending", false).apply(); RuntimeInstallFlow.clear(kernel); false
            } else true
        }
    }
    fun hasComponent(kernel: String): Boolean = try {
        context.packageManager.getApplicationInfo(packageName(kernel), 0); true
    } catch (_: PackageManager.NameNotFoundException) { false }
    private fun hash(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it.toInt() and 255) }
    private fun digest(file: File, algorithm: String = "SHA-512"): String {
        val md = MessageDigest.getInstance(algorithm)
        file.inputStream().buffered().use { input -> val buffer = ByteArray(65536); var n = input.read(buffer); while (n != -1) { checkCancelled(); md.update(buffer, 0, n); n = input.read(buffer) } }
        return hash(md.digest())
    }
    @Synchronized private fun store(): KeyStore {
        val store = KeyStore.getInstance("AndroidKeyStore"); store.load(null)
        if (!store.containsAlias(KEY_ALIAS)) {
            val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore")
            generator.initialize(KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                .setKeySize(2048).setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA512)
                .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1)
                .setCertificateSubject(X500Principal("CN=OpenFicM Device CLI Runtime"))
                .setCertificateSerialNumber(BigInteger.ONE).setCertificateNotBefore(Date(0)).setCertificateNotAfter(Date(4102444800000L)).build())
            generator.generateKeyPair(); store.load(null)
        }
        return store
    }
    private fun certificateHash(): String = hash(MessageDigest.getInstance("SHA-256").digest(store().getCertificate(KEY_ALIAS).encoded))
    fun installed(kernel: String): JSONObject? {
        requireKernel(kernel)
        val info = try { context.packageManager.getPackageInfo(packageName(kernel), PackageManager.GET_SIGNING_CERTIFICATES) } catch (_: PackageManager.NameNotFoundException) { return null }
        val signing = info.signingInfo ?: throw SecurityException("内核组件没有签名信息")
        require(!signing.hasMultipleSigners()) { "内核组件签名不受信任" }
        val signatures = signing.apkContentsSigners
        require(signatures.size == 1 && hash(MessageDigest.getInstance("SHA-256").digest(signatures[0].toByteArray())) == certificateHash()) { "内核组件不是此应用在本机签名的；如曾卸载应用，请先卸载旧内核组件再获取" }
        val assets = context.createPackageContext(packageName(kernel), 0).assets
        val text = assets.open("harness/runtime.json").bufferedReader().use { it.readText() }
        require(text.length < 16384) { "内核组件记录过大" }
        val meta = JSONObject(text)
        require(meta.getString("kernel") == kernel && Regex("[a-f0-9]{128}").matches(meta.getString("binarySha512"))) { "内核组件记录无效" }
        return meta
    }
    fun executable(kernel: String): File? {
        val meta = installed(kernel) ?: return null
        val application = context.packageManager.getApplicationInfo(packageName(kernel), 0)
        val dir = File(application.nativeLibraryDir).canonicalFile
        val binary = File(dir, "libopenficm_$kernel.so").canonicalFile
        require(binary.parentFile == dir && binary.isFile && binary.length() == meta.getLong("binaryBytes")) { "系统未提取内核，或组件文件不完整" }
        return binary
    }
    fun lastMessage(kernel: String): String = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("$kernel.message", "") ?: ""
    fun lastDetails(kernel: String): String = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("$kernel.details", "") ?: ""
    private fun readyDirectory(kernel: String): File {
        requireKernel(kernel)
        val base = File(context.cacheDir, "harness-ready").canonicalFile
        val directory = File(base, kernel).canonicalFile
        require(directory.parentFile == base); require(directory.isDirectory || directory.mkdirs()) { "无法创建组件缓存目录" }
        return directory
    }
    private fun readyMetadata(kernel: String): JSONObject? {
        val directory = readyDirectory(kernel); val meta = File(directory, "component.json"); val apk = File(directory, "component.apk")
        if (!meta.isFile || meta.length() > 16384 || !apk.isFile) return null
        return try { JSONObject(meta.readText()).takeIf { it.getString("kernel") == kernel && apk.length() == it.getLong("apkBytes") && Regex("[a-f0-9]{128}").matches(it.getString("apkSha512")) } } catch (_: Exception) { null }
    }
    fun preparedVersion(kernel: String): String? = readyMetadata(kernel)?.optString("version")
    private fun verifyApk(file: File) {
        val result = ApkVerifier.Builder(file).setMinCheckedPlatformVersion(28).setMaxCheckedPlatformVersion(Build.VERSION.SDK_INT).build().verify()
        require(result.isVerified) { "组件 APK 签名自检失败：${result.errors.joinToString().take(500)}" }
        val certificates = result.signerCertificates
        require(certificates.size == 1 && hash(MessageDigest.getInstance("SHA-256").digest(certificates[0].encoded)) == certificateHash()) { "组件 APK 不是由本机密钥签名" }
    }
    private fun remember(kernel: String, apk: File, version: String): File {
        verifyApk(apk); checkCancelled()
        val directory = readyDirectory(kernel); val temporary = File(directory, "component.apk.new"); val destination = File(directory, "component.apk")
        apk.inputStream().buffered().use { input -> temporary.outputStream().buffered().use { copy(input, it) } }
        checkCancelled(); require(temporary.renameTo(destination)) { "无法保存组件安装包" }
        File(directory, "component.json").writeText(JSONObject().put("kernel", kernel).put("version", version).put("apkBytes", destination.length()).put("apkSha512", digest(destination)).toString())
        return destination
    }
    private fun validatedReady(kernel: String): Pair<File, String> {
        val metadata = readyMetadata(kernel) ?: throw IOException("没有已准备的安装包，请先获取一次内核；旧版本不会保留失败包")
        val apk = File(readyDirectory(kernel), "component.apk")
        require(digest(apk) == metadata.getString("apkSha512")) { "缓存组件校验失败，请重新获取" }
        verifyApk(apk); return apk to metadata.getString("version")
    }
    fun cancelPendingSession(kernel: String) {
        requireKernel(kernel)
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE); val id = prefs.getInt("$kernel.session", -1)
        prefs.edit().putBoolean("$kernel.pending", false).putInt("$kernel.session", -1).apply(); RuntimeInstallFlow.clear(kernel)
        if (id >= 0 && context.packageManager.packageInstaller.getSessionInfo(id) != null) context.packageManager.packageInstaller.abandonSession(id)
    }
    private fun submit(kernel: String, signed: File, version: String): JSONObject {
        val installer = context.packageManager.packageInstaller; var sessionId = -1; var committed = false
        try {
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
            params.setAppPackageName(packageName(kernel)); params.setAppLabel("OpenFicM ${if (kernel == "codex") "Codex" else "AGY"} 内核")
            params.setSize(signed.length()); params.setInstallReason(PackageManager.INSTALL_REASON_USER)
            if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
            checkCancelled(); sessionId = installer.createSession(params)
            val callback = Intent(context, RuntimeInstallReceiver::class.java).setAction("${context.packageName}.RUNTIME_INSTALL").setPackage(context.packageName).putExtra("kernel", kernel)
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
            val pending = PendingIntent.getBroadcast(context, sessionId, callback, flags)
            installer.openSession(sessionId).use { session ->
                signed.inputStream().buffered().use { input -> session.openWrite("base.apk", 0, signed.length()).use { output -> copy(input, output); session.fsync(output) } }
                checkCancelled()
                context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("$kernel.pending", true).putInt("$kernel.session", sessionId).putString("$kernel.message", "已准备 $version，正在请求系统安装确认").putString("$kernel.details", "").apply()
                session.commit(pending.intentSender); committed = true
            }
            emit(kernel, "pendingUserAction", -1, "已准备 $version；等待出现“确认安装（前台）”按钮")
            return JSONObject().put("kernel", kernel).put("version", version).put("pendingUserAction", true)
        } finally {
            if (!committed && sessionId >= 0) {
                context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("$kernel.pending", false).putInt("$kernel.session", -1).apply()
                try { installer.abandonSession(sessionId) } catch (_: Exception) { }
            }
        }
    }
    fun retryInstall(kernel: String): JSONObject {
        requireKernel(kernel)
        if (!context.packageManager.canRequestPackageInstalls()) throw IOException("请先允许安装内核组件")
        if (!busy.compareAndSet(false, true)) throw IOException("正在获取其他内核")
        cancelled.set(false)
        try { val (apk, version) = validatedReady(kernel); cancelPendingSession(kernel); return submit(kernel, apk, version) }
        finally { busy.set(false) }
    }
    fun fileInstallIntent(kernel: String): Intent {
        requireKernel(kernel); cancelled.set(false)
        if (!context.packageManager.canRequestPackageInstalls()) throw IOException("请先允许安装内核组件")
        val (apk, _) = validatedReady(kernel); cancelPendingSession(kernel)
        val uri = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.harness.runtimefiles", apk)
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("$kernel.message", "已打开系统文件安装；完成后返回并重新探测").apply()
        return Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION).apply { clipData = android.content.ClipData.newRawUri("CLI runtime APK", uri) }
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
    private fun assemble(dir: File, binary: File, item: Release, binaryHash: String): File {
        val templateName = "harness/templates/${context.packageName}.${item.kernel}.apk"
        val unsigned = File(dir, "unsigned.apk"); val signed = File(dir, "signed.apk")
        ZipInputStream(context.assets.open(templateName)).use { template -> ZipOutputStream(unsigned.outputStream().buffered()).use { output ->
            var sawManifest = false; var entry = template.nextEntry
            while (entry != null) { val name = entry.name; require(name == "AndroidManifest.xml" || name == "resources.arsc") { "运行组件模板包含未知文件" }; if (name == "AndroidManifest.xml") sawManifest = true; output.putNextEntry(ZipEntry(name)); copy(template, output); output.closeEntry(); entry = template.nextEntry }
            require(sawManifest) { "运行组件模板缺少 manifest" }
            output.putNextEntry(ZipEntry("lib/arm64-v8a/libopenficm_${item.kernel}.so")); binary.inputStream().buffered().use { copy(it, output) }; output.closeEntry()
            val metadata = JSONObject().put("kernel", item.kernel).put("version", item.version).put("binaryBytes", binary.length()).put("binarySha512", binaryHash).put("archiveSha512", item.sha512)
            output.putNextEntry(ZipEntry("assets/harness/runtime.json")); output.write(metadata.toString().toByteArray(Charsets.UTF_8)); output.closeEntry()
            if (item.kernel == "codex") for (name in listOf("Codex-LICENSE.txt", "Codex-NOTICE.txt")) { output.putNextEntry(ZipEntry("assets/licenses/$name")); context.assets.open("licenses/$name").use { copy(it, output) }; output.closeEntry() }
        } }
        emit(item.kernel, "signing", -1, "在本机为内核组件签名")
        val store = store(); val key = store.getKey(KEY_ALIAS, null) as PrivateKey; val certificate = store.getCertificate(KEY_ALIAS) as X509Certificate
        val signer = ApkSigner.SignerConfig.Builder("openficm-device", key, listOf(certificate)).build()
        ApkSigner.Builder(listOf(signer)).setInputApk(unsigned).setOutputApk(signed).setMinSdkVersion(28).setV1SigningEnabled(false).setV2SigningEnabled(true).setV3SigningEnabled(false).setV4SigningEnabled(false).build().sign()
        checkCancelled(); return signed
    }
    fun install(kernel: String): JSONObject {
        requireKernel(kernel)
        require(Build.SUPPORTED_ABIS.contains("arm64-v8a")) { "当前 CLI 运行包仅支持 ARM64 手机" }
        if (!context.packageManager.canRequestPackageInstalls()) throw IOException("请先允许 OpenFicM 安装内核组件，再返回点击获取")
        if (!busy.compareAndSet(false, true)) throw IOException("正在获取其他内核")
        cancelled.set(false); var workspace: File? = null
        try {
            val dir = stage(); workspace = dir
            emit(kernel, "checking", -1, "获取可信来源的发布清单")
            val item = release(kernel, dir); val archive = File(dir, "runtime.tar.gz"); transfer(item.url, kernel, archive, false)
            emit(kernel, "verifying", -1, "校验运行包 SHA-512")
            require(digest(archive) == item.sha512) { "运行包 SHA-512 不匹配，拒绝安装" }
            val binary = File(dir, "runtime.bin"); emit(kernel, "assembling", -1, "解压并组装本机运行组件")
            extract(archive, binary, kernel); verifyElf(binary); val binaryHash = digest(binary)
            require(item.binarySha512 == null || item.binarySha512 == binaryHash) { "Codex 内核 SHA-512 不匹配" }
            val signed = assemble(dir, binary, item, binaryHash)
            emit(kernel, "verifyingApk", -1, "自检本机 APK 签名并保留安装包，失败可免下载重试")
            val ready = remember(kernel, signed, item.version)
            return submit(kernel, ready, item.version)
        } finally { activeCall = null; workspace?.deleteRecursively(); busy.set(false) }
    }
    fun openPermission() { context.startActivity(Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    fun uninstall(kernel: String) { context.startActivity(Intent(Intent.ACTION_DELETE, Uri.parse("package:${packageName(kernel)}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    companion object {
        const val KEY_ALIAS = "OpenFicM_CLI_Runtime_Signer"
        const val PREFS = "openficm_runtime_installer"
        const val AGY_MANIFEST = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/android_arm64.json"
        const val CODEX_MANIFEST = "https://raw.githubusercontent.com/tioners/OpenFicM/cli-harness-beta/mobile-rn/android/harness/codex-runtime-release.json"
    }
}
