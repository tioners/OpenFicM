package com.openfic.mobile.beta

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build

class RuntimeInstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val kernel = intent.getStringExtra("kernel") ?: return
        if (kernel != "agy" && kernel != "codex") return
        val prefs = context.getSharedPreferences(RuntimeInstaller.PREFS, Context.MODE_PRIVATE)
        val session = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
        val expected = prefs.getInt("$kernel.session", -1)
        // A late callback for an explicitly cancelled/replaced session must not overwrite its replacement.
        if (session >= 0 && session != expected) return
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val raw = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)?.filter { it == '\n' || it == '\t' || !it.isISOControl() }?.take(2048).orEmpty()
        val legacy = intent.getIntExtra("android.content.pm.extra.LEGACY_STATUS", Int.MIN_VALUE)
        val other = intent.getStringExtra(PackageInstaller.EXTRA_OTHER_PACKAGE_NAME)?.take(200).orEmpty()
        var pending = false
        var message: String
        var detail = ""
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            val confirmation = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java) else @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)
            message = if (confirmation == null) "系统未提供安装确认页面，请重试安装（无需重新下载）" else {
                pending = true
                "运行包已准备，请在 OpenFicM 内点“确认安装（前台）”"
            }
            prefs.edit().putString("$kernel.message", message).putBoolean("$kernel.pending", pending).apply()
            if (confirmation != null) RuntimeInstallFlow.offer(kernel, confirmation) else RuntimeInstallFlow.notifyChanged(kernel)
            return
        }
        RuntimeInstallFlow.clear(kernel)
        if (status == PackageInstaller.STATUS_SUCCESS) {
            message = "内核组件安装成功，请重新探测或开始创作"
        } else {
            val meaning = when (status) {
                PackageInstaller.STATUS_FAILURE_ABORTED -> "系统安装流程被中止（不一定是用户主动取消）"
                PackageInstaller.STATUS_FAILURE_BLOCKED -> "系统策略或其他应用阻止安装"
                PackageInstaller.STATUS_FAILURE_INVALID -> "系统判定组件 APK 或签名无效"
                PackageInstaller.STATUS_FAILURE_CONFLICT -> "与已安装的包、签名或版本冲突"
                PackageInstaller.STATUS_FAILURE_STORAGE -> "存储空间不足或安装位置不可用"
                PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "组件与当前系统或架构不兼容"
                else -> "系统安装失败"
            }
            message = "$meaning（状态 $status）" + if (raw.isNotBlank()) "\n$raw" else "\n系统未提供详细原因；可重试或使用系统文件安装"
            detail = buildString {
                append("kernel=$kernel\nstatus=$status\nsession=$session\n")
                if (legacy != Int.MIN_VALUE) append("legacyStatus=$legacy\n")
                append("systemMessage=${raw.ifBlank { "(empty)" }}\n")
                if (other.isNotBlank()) append("otherPackage=$other\n")
                append("device=${Build.MANUFACTURER} ${Build.MODEL}\nAndroid=${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT})\n")
                append("app=${context.packageName}\ncomponent=${context.packageName}.runtime.$kernel\n")
            }
        }
        prefs.edit().putString("$kernel.message", message).putString("$kernel.details", detail).putInt("$kernel.status", status).putBoolean("$kernel.pending", false).apply()
        RuntimeInstallFlow.notifyChanged(kernel)
    }
}
