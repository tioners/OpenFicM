package com.openfic.mobile.beta

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.BufferedReader
import java.util.concurrent.Executors

class ChatGptSubscriptionModule(
  private val context: ReactApplicationContext,
  private val store: ChatGptCredentialStore,
) : ReactContextBaseJavaModule(context) {
  override fun getName() = "OpenFicMChatGptSubscription"

  private val worker = Executors.newCachedThreadPool()
  private val callsLock = Any()
  private val calls = mutableMapOf<String, Pair<String, Call>>()
  private val pending = mutableSetOf<String>()

  private val signOutListener: (String) -> Unit = { ref -> cancelCallsForRef(ref) }

  init {
    store.addSignOutListener(signOutListener)
  }

  private fun cancelCallsForRef(ref: String) {
    val active = synchronized(callsLock) {
      calls.values.filter { it.first == ref }.map { it.second }
    }
    active.forEach { it.cancel() }
  }

  private fun run(promise: Promise, block: () -> Any?) {
    worker.execute {
      try {
        promise.resolve(block())
      } catch (error: ChatGptSubscriptionException) {
        promise.reject(error.code, error.message)
      } catch (_: Exception) {
        promise.reject("CHATGPT_SUBSCRIPTION", "ChatGPT 操作失败或已取消，请重试。")
      }
    }
  }

  @ReactMethod
  fun signIn(existingRef: String?, promise: Promise) = run(promise) {
    val result = store.signIn(existingRef) { intent -> context.startActivity(intent) }
    val savedRef = JSONObject(result).optString("ref")
    if (savedRef.isNotEmpty()) cancelCallsForRef(savedRef)
    result
  }

  @ReactMethod
  fun cancelSignIn() {
    store.cancelSignIn()
  }

  @ReactMethod
  fun isSignedIn(ref: String, promise: Promise) = run(promise) {
    store.isSignedIn(ref)
  }

  @ReactMethod
  fun signOut(ref: String, promise: Promise) = run(promise) {
    store.signOut(ref)
  }

  @ReactMethod
  fun models(ref: String, promise: Promise) = run(promise) {
    store.listModels(ref)
  }

  @ReactMethod
  fun respond(ref: String, id: String, body: String, promise: Promise) {
    // Register before dispatch so cancellation can also stop a request waiting for refresh.
    synchronized(pending) { pending.add(id) }
    run(promise) {
      try {
        val payload = JSONObject(body)
        require(payload.keys().asSequence().all { it in setOf("model", "input", "instructions", "include") })
        require(payload.getString("model").isNotBlank())
        payload.getJSONArray("input")
        payload.put("store", false).put("stream", true)
        val token = store.accessToken(ref)
        val request = Request.Builder()
          .url("${store.resource}/responses")
          .header("Authorization", "Bearer $token")
          .header("Accept", "text/event-stream")
          .post(payload.toString().toRequestBody("application/json".toMediaType()))
          .build()
        val call = synchronized(callsLock) {
          synchronized(pending) {
            if (id !in pending) throw ChatGptSubscriptionException("CHATGPT_SUBSCRIPTION", "已取消")
            store.streamHttpClient().newCall(request).also { calls[id] = ref to it }
          }
        }
        call.execute().use { response ->
          if (!response.isSuccessful) throw store.httpFailure(response.code)
          readStream(id, requireNotNull(response.body).charStream().buffered())
        }
      } finally {
        synchronized(callsLock) { calls.remove(id) }
        synchronized(pending) { pending.remove(id) }
      }
    }
  }

  @ReactMethod
  fun cancel(id: String) {
    synchronized(pending) { pending.remove(id) }
    worker.execute {
      val call = synchronized(callsLock) { calls[id]?.second }
      call?.cancel()
    }
  }

  @ReactMethod fun addListener(event: String) {}
  @ReactMethod fun removeListeners(count: Int) {}

  override fun invalidate() {
    store.removeSignOutListener(signOutListener)
    store.cancelSignIn()
    synchronized(pending) { pending.clear() }
    val active = synchronized(callsLock) {
      calls.values.map { it.second }.also { calls.clear() }
    }
    active.forEach { it.cancel() }
    worker.shutdownNow()
    super.invalidate()
  }

  private fun readStream(id: String, reader: BufferedReader): String {
    val data = mutableListOf<String>()
    while (true) {
      val line = reader.readLine() ?: throw ChatGptSubscriptionException("CHATGPT_SUBSCRIPTION", "ChatGPT 流式响应在完成前中断。")
      if (line.startsWith("data:")) data.add(line.substring(5).removePrefix(" "))
      if (line.isNotEmpty() || data.isEmpty()) continue
      val event = JSONObject(data.joinToString("\n"))
      data.clear()
      when (event.optString("type")) {
        "response.completed" -> return event.getJSONObject("response").toString()
        "response.output_text.delta" -> {
          if (context.hasActiveReactInstance()) {
            context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
              .emit(
                "OpenFicMChatGptDelta",
                Arguments.createMap().apply {
                  putString("id", id)
                  putString("delta", event.getString("delta"))
                },
              )
          }
        }
        "response.failed", "response.incomplete", "error" -> {
          val code = event.optJSONObject("response")?.optJSONObject("error")?.optString("code") ?: event.optString("code")
          if (code == "subscription_sharing_usage_limit_exceeded" || code == "subscription_sharing_usage_unavailable") {
            throw ChatGptSubscriptionException("CHATGPT_USAGE_LIMIT", "ChatGPT 套餐额度已用尽或暂不可用。")
          }
          throw ChatGptSubscriptionException("CHATGPT_SUBSCRIPTION", "ChatGPT 未能完成生成。")
        }
      }
    }
  }
}
