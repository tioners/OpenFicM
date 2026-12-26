package com.openfic.mobile.beta

import android.app.Application
import android.content.res.Configuration

import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.ReactHost
import com.facebook.react.common.ReleaseLevel
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint

import expo.modules.ApplicationLifecycleDispatcher
import expo.modules.ExpoReactHostFactory

class MainApplication : Application(), ReactApplication {

  private val chatGptCredentialStore by lazy {
    ChatGptCredentialStore(applicationContext)
  }

  override val reactHost: ReactHost by lazy {
    ExpoReactHostFactory.getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
          add(OpenFicMPackage(chatGptCredentialStore))
          add(HarnessPackage(chatGptCredentialStore))
        }
    )
  }

  override fun onCreate() {
    super.onCreate()
    DefaultNewArchitectureEntryPoint.releaseLevel = try {
      ReleaseLevel.valueOf(BuildConfig.REACT_NATIVE_RELEASE_LEVEL.uppercase())
    } catch (e: IllegalArgumentException) {
      ReleaseLevel.STABLE
    }
    // 必须在 loadReactNative 之前恢复代理，否则首批请求会先直连出去再被改道。
    restoreSavedProxy()
    loadReactNative(this)
    ApplicationLifecycleDispatcher.onApplicationCreate(this)
  }

  /**
   * 读取上次保存的代理配置并注入 OkHttp。
   * 这里绕开了 JS 模块，因为 Application.onCreate 阶段 JS 还没起来。
   */
  private fun restoreSavedProxy() {
    val saved = ProxyConfigStore.load(this)
    val protocol = saved.protocol.trim().lowercase()
    if (protocol.isEmpty() || saved.port <= 0) return

    val type = when (protocol) {
      "socks", "socks5" -> java.net.Proxy.Type.SOCKS
      "http", "https" -> java.net.Proxy.Type.HTTP
      else -> return
    }
    ProxyClientFactory.proxy = java.net.Proxy(
      type,
      java.net.InetSocketAddress.createUnresolved(saved.host, saved.port),
    )
    com.facebook.react.modules.network.OkHttpClientProvider
      .setOkHttpClientFactory(ProxyClientFactory)
  }


  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)
  }
}
