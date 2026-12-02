package com.openfic.mobile.beta

import android.content.Intent
import java.util.concurrent.ConcurrentHashMap

/** Confirmation Intents remain private and are launched only by the foreground app Activity. */
internal object RuntimeInstallFlow {
    private val confirmations = ConcurrentHashMap<String, Intent>()
    @Volatile var changed: ((String) -> Unit)? = null
    fun offer(kernel: String, intent: Intent) { confirmations[kernel] = Intent(intent); changed?.invoke(kernel) }
    fun confirmation(kernel: String): Intent? = confirmations[kernel]?.let { Intent(it) }
    fun hasConfirmation(kernel: String) = confirmations.containsKey(kernel)
    fun clear(kernel: String) { confirmations.remove(kernel) }
    fun notifyChanged(kernel: String) { changed?.invoke(kernel) }
}
