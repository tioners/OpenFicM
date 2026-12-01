package com.openfic.mobile.beta

import android.content.Context
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.net.InetSocketAddress
import java.net.Proxy

/**
 * 让应用内所有 HTTP 请求走本地 SOCKS5 / HTTP 代理。
 *
 * React Native 和 expo/fetch 共用 OkHttpClientProvider.getOkHttpClient()
 * （见 expo-modules-core 的 AppContext.kt），所以只要替换那个单例背后的 builder，
 * 两套 fetch 都会自动带上代理，流式响应也不受影响。
 *
 * 背景：手机上常见的代理客户端（nekobox、FlClash 等）会在本地监听 SOCKS5 端口，
 * 但不一定开启全局/TUN 模式。没有全局模式时，应用的请求不会经过代理，访问被墙的
 * 供应商 API 就会超时。此模块让用户直接在应用里指定本地端口。
 */
class ProxyModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = NAME

  /**
   * 设置代理并立即生效。
   * @param host 代理主机，通常是 127.0.0.1
   * @param port 代理端口
   * @param protocol "socks" 或 "http"；传空字符串表示关闭代理
   */
  @ReactMethod
  fun setProxy(host: String, port: Int, protocol: String, promise: Promise) {
    try {
      ProxyConfigStore.save(reactApplicationContext, host, port, protocol)

      val normalized = protocol.trim().lowercase()
      if (normalized.isEmpty() || port <= 0) {
        ProxyConfigStore.clear(reactApplicationContext)
        applyProxy(null)
        promise.resolve(true)
        return
      }

      val proxyType = when (normalized) {
        "socks", "socks5" -> Proxy.Type.SOCKS
        "http", "https" -> Proxy.Type.HTTP
        else -> {
          promise.reject("E_PROXY_PROTOCOL", "不支持的代理协议：$protocol")
          return
        }
      }

      applyProxy(Proxy(proxyType, InetSocketAddress.createUnresolved(host.trim(), port)))
      promise.resolve(true)
    } catch (error: Throwable) {
      Log.w(NAME, "setProxy failed", error)
      promise.reject("E_PROXY", error.message ?: "设置代理失败", error)
    }
  }

  /** 读取当前保存的代理配置，供 JS 在启动时回填表单。 */
  @ReactMethod
  fun getProxy(promise: Promise) {
    val saved = ProxyConfigStore.load(reactApplicationContext)
    val result = com.facebook.react.bridge.Arguments.createMap()
    result.putString("host", saved.host)
    result.putInt("port", saved.port)
    result.putString("protocol", saved.protocol)
    promise.resolve(result)
  }

  /** 清除代理，恢复直连。 */
  @ReactMethod
  fun clearProxy(promise: Promise) {
    ProxyConfigStore.clear(reactApplicationContext)
    applyProxy(null)
    promise.resolve(true)
  }

  private fun applyProxy(proxy: Proxy?) {
    // 替换工厂后必须清空已缓存的单例，否则仍然复用旧 client。
    ProxyClientFactory.proxy = proxy
    OkHttpProviderBridge.resetClient()
  }

  companion object {
    private const val NAME = "OpenFicMProxy"
  }
}

/**
 * 保存代理配置到 SharedPreferences。
 * 不放在 SQLite 里，因为 MainApplication 在 React Native 起来之前就需要读取它。
 */
internal object ProxyConfigStore {
  private const val PREFS = "openficm_proxy"
  private const val KEY_HOST = "host"
  private const val KEY_PORT = "port"
  private const val KEY_PROTOCOL = "protocol"

  data class Saved(val host: String = "", val port: Int = 0, val protocol: String = "")

  fun save(context: Context, host: String, port: Int, protocol: String) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putString(KEY_HOST, host)
      .putInt(KEY_PORT, port)
      .putString(KEY_PROTOCOL, protocol)
      .apply()
  }

  fun load(context: Context): Saved {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    return Saved(
      host = prefs.getString(KEY_HOST, "") ?: "",
      port = prefs.getInt(KEY_PORT, 0),
      protocol = prefs.getString(KEY_PROTOCOL, "") ?: "",
    )
  }

  fun clear(context: Context) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
  }
}
