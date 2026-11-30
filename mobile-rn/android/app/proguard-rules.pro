# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified
# in /usr/local/Cellar/android-sdk/24.3.3/tools/proguard/proguard-android.txt
# You can edit the include path and local.properties instead of the build.gradle file.

# react-native-reanimated
-keep class com.swmansion.reanimated.** { *; }
-keep class com.facebook.react.turbomodule.** { *; }

# --- llama.rn -------------------------------------------------------------
# RNLlamaModule resolves its JNI counterparts by name (System.loadLibrary) and
# the app ships only a subset of the CPU variants. Keep the whole package so
# R8 cannot rename or strip the native method declarations.
-keep class com.rnllama.** { *; }
-keepclasseswithmembernames class * {
    native <methods>;
}

# --- Expo / React Native ------------------------------------------------
# Expo modules and React Native views are instantiated reflectively through
# generated registries.
-keep class expo.modules.** { *; }
-keepclassmembers class * extends expo.modules.kotlin.modules.Module {
    @expo.modules.kotlin.ModuleDefinition* <methods>;
}
-keep @expo.modules.kotlin.modules.Module class * { *; }

# Hermes bytecode and JSI entry points
-keep class com.facebook.hermes.** { *; }
-keep class com.facebook.jni.** { *; }
-keep class com.facebook.react.bridge.** { *; }

# Pick up the consumer rules bundled with every library (RN, Expo, Reanimated,
# Screen, SafeArea, keyboard-controller and so on) without listing them here.
-keepattributes *Annotation*, InnerClasses, Signature, Exceptions
-dontwarn com.facebook.react.**

# Add any project specific keep options here:
