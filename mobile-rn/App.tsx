import { Ionicons } from "@expo/vector-icons";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { NavigationContainer, DarkTheme, DefaultTheme } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, useColorScheme, View } from "react-native";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import type { RootStackParamList, RootTabParamList } from "@/navigation/types";
import { CharactersScreen } from "@/screens/characters-screen";
import { AssistantScreen } from "@/screens/assistant-screen";
import { ProjectsScreen } from "@/screens/projects-screen";
import { SettingsScreen } from "@/screens/settings-screen";
import { StyleLibraryScreen } from "@/screens/style-library-screen";
import { WritingScreen } from "@/screens/writing-screen";
import { NotesScreen } from "@/screens/notes-screen";
import { WorldInfoScreen } from "@/screens/world-info-screen";
import { colors, getThemeMode, setSystemScheme, setThemeMode, useResolvedScheme, type ThemeMode } from "@/theme";
import { themedStyles } from "@/themed-styles";
import { getSetting } from "@/data/repositories";
import { installMissingRuntimeResources, getRuntimeResourceState, type RuntimeResourceState } from "@/settings/remote-resources";
import { getIndexSettings, saveIndexSettings } from "@/settings/config";
import { requiredLocalModelKinds } from "@/settings/index-requirements";
import { warmUpLocalModels } from "@/search/local-models";

const Tab = createBottomTabNavigator<RootTabParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();

function MainTabs() {
  const insets = useSafeAreaInsets();
  // 订阅明暗变化：标签栏颜色在渲染期取当前配色，切换后需要重渲染。
  useResolvedScheme();

  return (
    <Tab.Navigator
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarActiveTintColor: colors.primary,
          tabBarInactiveTintColor: colors.textMuted,
          // iOS 风格的标签栏：细、图标在上、文字 10pt；键盘弹出时整体让位。
          tabBarStyle: {
            backgroundColor: colors.surface,
            borderTopColor: colors.border,
            borderTopWidth: StyleSheet.hairlineWidth,
            height: 50 + insets.bottom,
            paddingBottom: Math.max(insets.bottom, 6),
            paddingTop: 6,
          },
          tabBarHideOnKeyboard: true,
          tabBarLabelStyle: { fontSize: 10, fontWeight: "600" },
          tabBarLabelPosition: "below-icon",
          tabBarIconStyle: { marginTop: 0 },
          tabBarIcon: ({ color, size }) => {
            const icons: Record<keyof RootTabParamList, keyof typeof Ionicons.glyphMap> = {
              Projects: "library-outline",
              Writing: "create-outline",
              Assistant: "sparkles-outline",
              Settings: "settings-outline",
            };
            return <Ionicons name={icons[route.name]} color={color} size={size} />;
          },
        })}
      >
        <Tab.Screen name="Projects" component={ProjectsScreen} options={{ title: "书架" }} />
        <Tab.Screen name="Writing" component={WritingScreen} options={{ title: "写作" }} />
        <Tab.Screen name="Assistant" component={AssistantScreen} options={{ title: "助手" }} />
        <Tab.Screen name="Settings" component={SettingsScreen} options={{ title: "设置" }} />
    </Tab.Navigator>
  );
}

const THEME_SETTING_KEY = "general.themeMode";

function isThemeMode(value: string | null): value is ThemeMode {
  return value === "light" || value === "dark" || value === "system";
}

export default function App() {
  const systemScheme = useColorScheme();
  // 系统明暗变化时同步给主题层（只有"跟随系统"会真正影响配色）。
  useEffect(() => {
    setSystemScheme(systemScheme === "dark" ? "dark" : "light");
  }, [systemScheme]);
  // 启动时读取用户选择的模式。默认跟随系统，避免首次进入与系统外观冲突。
  useEffect(() => {
    let cancelled = false;
    void getSetting(THEME_SETTING_KEY)
      .then((stored) => {
        if (cancelled) return;
        setThemeMode(isThemeMode(stored) ? stored : "system");
      })
      .catch(() => {
        if (!cancelled && getThemeMode() === "light") setThemeMode("system");
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <SafeAreaProvider>
      <KeyboardProvider preserveEdgeToEdge>
        <RuntimeResourceGate />
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}

function RuntimeResourceGate() {
  const scheme = useResolvedScheme();
  const statusBarStyle = scheme === "dark" ? "light" : "dark";
  const [state, setState] = useState<RuntimeResourceState | null>(null);
  const [warmed, setWarmed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [progress, setProgress] = useState("正在检查运行资源…");
  const [error, setError] = useState<string | null>(null);

  const checkAndWarm = useCallback(async () => {
    setBusy(true);
    setWarmed(false);
    setError(null);
    try {
      const localModels = requiredLocalModelKinds(await getIndexSettings());
      const next = await getRuntimeResourceState({ localModels });
      setState(next);
      if (!next.ready) {
        setProgress("部分运行资源尚未安装");
        return;
      }
      if (localModels.length) {
        setProgress("正在预热本地检索模型…");
        await warmUpLocalModels(localModels);
      }
      setWarmed(true);
      setProgress(localModels.length ? "本地检索模型已就绪" : "运行资源已就绪");
    } catch (checkError) {
      setError(checkError instanceof Error ? checkError.message : String(checkError));
      setProgress("运行资源检查失败");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void checkAndWarm();
  }, [checkAndWarm]);

  const download = async () => {
    setBusy(true);
    setWarmed(false);
    setError(null);
    setProgress("准备一键拉取运行资源…");
    try {
      const localModels = requiredLocalModelKinds(await getIndexSettings());
      const next = await installMissingRuntimeResources((item) => {
        if (item.totalBytes && item.totalBytes > 0 && item.bytesWritten !== undefined) {
          const percent = Math.min(100, Math.round(item.bytesWritten / item.totalBytes * 100));
          setProgress(`${item.label} · ${percent}%`);
        } else {
          setProgress(item.total > 1 ? `${item.label} · ${item.completed}/${item.total}` : item.label);
        }
      }, { localModels });
      setState(next);
      if (localModels.length) {
        setProgress("正在预热本地检索模型…");
        await warmUpLocalModels(localModels);
      }
      setWarmed(true);
      setProgress("全部运行资源已就绪");
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : String(downloadError));
      setProgress("资源拉取未完成，可稍后继续");
      const next = await getRuntimeResourceState().catch(() => null);
      if (next) setState(next);
    } finally {
      setBusy(false);
    }
  };

  const useCloudRetrieval = async () => {
    setBusy(true);
    setWarmed(false);
    setError(null);
    setProgress("正在切换为云端检索模型配置…");
    try {
      const current = await getIndexSettings();
      await saveIndexSettings({
        ...current,
        embeddingBackend: "api",
        rerankBackend: "api",
        rerankEnabled: false,
      });
      await checkAndWarm();
    } catch (switchError) {
      setError(switchError instanceof Error ? switchError.message : String(switchError));
      setProgress("切换云端检索失败");
      setBusy(false);
    }
  };

  if (!state?.ready || !warmed) {
    const resourcesReady = state?.ready === true;
    const hasMissingLocalModels = state?.missing.some((item) => item.id === "embedding" || item.id === "rerank") ?? false;
    return (
      <View style={styles.resourceGate}>
        <StatusBar style={statusBarStyle} />
        <Text style={styles.resourceTitle}>{resourcesReady ? "预热本地检索" : "准备 OpenFicM"}</Text>
        <Text style={styles.resourceSubtitle}>{resourcesReady ? "运行资源已完整，进入应用前需要加载嵌入和重排模型。" : "首次使用需要下载 Agent、Skill 和本地检索模型。"}</Text>
        <View style={styles.resourceList}>
          {(state?.missing ?? []).map((item) => (
            <View key={item.id} style={styles.resourceRow}>
              <View style={styles.resourceDot} />
              <View style={styles.resourceCopy}>
                <Text style={styles.resourceLabel}>{item.label}</Text>
                <Text style={styles.resourceDetail}>{item.detail}</Text>
              </View>
            </View>
          ))}
        </View>
        <Text style={styles.resourceProgress}>{error ?? progress}</Text>
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void (resourcesReady ? checkAndWarm() : download())} style={[styles.downloadButton, busy && styles.downloadButtonDisabled]}>
          {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.downloadButtonText}>{resourcesReady ? "重新预热" : "一键拉取并预热"}</Text>}
        </Pressable>
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void checkAndWarm()} style={styles.retryResourceButton}>
          <Text style={styles.retryResourceText}>重新检查</Text>
        </Pressable>
        {hasMissingLocalModels ? (
          <>
            <Text style={styles.resourceProgress}>不想下载约 225 MB 的本地模型？可以跳过，进入后在“设置 → 索引”配置云端嵌入/重排 API。</Text>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void useCloudRetrieval()} style={styles.retryResourceButton}>
              <Text style={styles.retryResourceText}>使用云端 API（跳过本地模型）</Text>
            </Pressable>
          </>
        ) : null}
      </View>
    );
  }

  if (busy) {
    return <View style={styles.resourceLoading}><StatusBar style={statusBarStyle} /><ActivityIndicator size="large" color={colors.primary} /><Text style={styles.resourceProgress}>{progress}</Text></View>;
  }

  // 导航容器自己也画背景：不给它暗色主题时，切页会闪一下系统白底。
  // 注意：不要在这里给容器加 `key={scheme}`——那会整棵重挂导航树，主题一换就被弹回
  // 书架标签、设置页二级菜单全部丢失。页面各自通过 `useResolvedScheme()` 订阅重渲染。
  const baseTheme = scheme === "dark" ? DarkTheme : DefaultTheme;
  const navigationTheme = {
    ...baseTheme,
    colors: {
      ...baseTheme.colors,
      background: colors.background,
      card: colors.surface,
      text: colors.text,
      border: colors.border,
      primary: colors.primary,
      notification: colors.accent,
    },
  };

  return (
    <NavigationContainer theme={navigationTheme}>
      <StatusBar style={statusBarStyle} />
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Main" component={MainTabs} />
        <Stack.Screen name="Characters" component={CharactersScreen} />
        <Stack.Screen name="WorldInfo" component={WorldInfoScreen} />
        <Stack.Screen name="Notes" component={NotesScreen} />
        <Stack.Screen name="StyleLibrary" component={StyleLibraryScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const styles = themedStyles((colors) => StyleSheet.create({
  resourceGate: { flex: 1, justifyContent: "center", padding: 28, backgroundColor: colors.background },
  resourceLoading: { flex: 1, alignItems: "center", justifyContent: "center", gap: 16, backgroundColor: colors.background },
  resourceTitle: { color: colors.text, fontSize: 28, fontWeight: "800" },
  resourceSubtitle: { marginTop: 10, color: colors.textMuted, fontSize: 15, lineHeight: 22 },
  resourceList: { marginTop: 28, gap: 14 },
  resourceRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  resourceDot: { width: 9, height: 9, marginTop: 6, borderRadius: 5, backgroundColor: colors.primary },
  resourceCopy: { flex: 1, gap: 2 },
  resourceLabel: { color: colors.text, fontSize: 15, fontWeight: "700" },
  resourceDetail: { color: colors.textMuted, fontSize: 12, lineHeight: 18 },
  resourceProgress: { marginTop: 24, color: colors.textMuted, fontSize: 13, lineHeight: 20 },
  downloadButton: { minHeight: 50, alignItems: "center", justifyContent: "center", marginTop: 20, borderRadius: 8, backgroundColor: colors.primary },
  downloadButtonDisabled: { opacity: 0.55 },
  downloadButtonText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  retryResourceButton: { minHeight: 44, alignItems: "center", justifyContent: "center", marginTop: 8 },
  retryResourceText: { color: colors.primary, fontSize: 14, fontWeight: "700" },
}));
