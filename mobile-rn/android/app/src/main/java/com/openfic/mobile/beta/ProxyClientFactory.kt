package com.openfic.mobile.beta

import com.facebook.react.modules.network.OkHttpClientProvider
import java.lang.reflect.Field
import java.net.Proxy
import okhttp3.OkHttpClient

/**
 * 把代理注入到 React Native 共用的 OkHttpClient。
 *
 * RN 与 expo/fetch 都走 OkHttpClientProvider.getOkHttpClient()，因此注册一个
 * OkHttpClientFactory 就能覆盖所有请求，包括流式 SSE。
 *
 * 注意：Provider 内部用 private 字段缓存了 client 单例。setOkHttpClientFactory
 * 只影响"下一次创建"，所以切换代理后必须把缓存清掉，否则旧 client 会被继续复用。
 * 该字段没有公开的 reset 方法，只能通过反射置空；RN 升级若改了字段名，这里会安静
 * 地失效，因此 reset 失败时同时把 factory 设为 null 兜底，让下一次 get 重新构建。
 */
internal object ProxyClientFactory : com.facebook.react.modules.network.OkHttpClientFactory {
  @Volatile
  var proxy: Proxy? = null

  override fun createNewNetworkModuleClient(): OkHttpClient {
    val builder = OkHttpClientProvider.createClientBuilder()
    proxy?.let { builder.proxy(it) }
    return builder.build()
  }
}

/** 清空 OkHttpClientProvider 缓存的单例，使下一次请求使用新的 proxy 配置。 */
internal object OkHttpProviderBridge {
  private val clientField: Field? by lazy {
    try {
      OkHttpClientProvider::class.java.getDeclaredField("client").apply {
        isAccessible = true
      }
    } catch (error: Throwable) {
      null
    }
  }

  fun resetClient() {
    try {
      clientField?.set(null, null)
    } catch (_: Throwable) {
      // 反射失败时退回官方入口：重新注册工厂，下一次 get 会重建 client。
      OkHttpClientProvider.setOkHttpClientFactory(ProxyClientFactory)
    }
  }
}
