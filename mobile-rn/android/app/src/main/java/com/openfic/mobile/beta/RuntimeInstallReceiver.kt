package com.openfic.mobile.beta

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller

class RuntimeInstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val kernel = intent.getStringExtra("kernel") ?: return
        if (kernel != "agy" && kernel != "codex") return
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        var message = "内核安装未完成（系统状态 $status）"
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            val confirmation = if (android.os.Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java) else @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)
            message = if (confirmation == null) "系统未提供安装确认页面，请重新获取" else try {
                context.startActivity(confirmation.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); "等待用户确认内核安装"
            } catch (_: Exception) { "系统拦截了安装确认，请回到 OpenFicM 重新获取" }
        } else if (status == PackageInstaller.STATUS_SUCCESS) message = "内核组件安装成功，请重新探测或开始创作"
        val pending = status == PackageInstaller.STATUS_PENDING_USER_ACTION && message == "等待用户确认内核安装"
        context.getSharedPreferences(RuntimeInstaller.PREFS, Context.MODE_PRIVATE).edit().putString("$kernel.message", message).putBoolean("$kernel.pending", pending).apply()
    }
}
