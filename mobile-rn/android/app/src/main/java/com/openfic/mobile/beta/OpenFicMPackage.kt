package com.openfic.mobile.beta

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

/** 只注册代理与 ChatGPT 订阅模块，没有 UI 组件。 */
class OpenFicMPackage(
  private val credentialStore: ChatGptCredentialStore,
) : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(ProxyModule(reactContext), ChatGptSubscriptionModule(reactContext, credentialStore))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
