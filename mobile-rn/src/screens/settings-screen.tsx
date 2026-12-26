import { HarnessStatusPanel, ModelKernelPicker } from "@/components/harness-settings";
import { ASSISTANT_KERNEL_LABELS, type AssistantKernel } from "@/agent/harness/kernel-policy";
import { getModelAssistantKernel } from "@/settings/assistant-kernels";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useNavigation } from "@react-navigation/native";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Alert, BackHandler, FlatList, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { Button, ErrorNotice, Field, Header, Screen, SheetBackdrop } from "@/components/ui";
import {
  deleteModel,
  deleteProvider,
  getProviderApiKey,
  getProviderCustomHeaders,
  getSetting,
  listModels,
  listProviders,
  saveModel,
  saveProvider,
  setSetting,
} from "@/data/repositories";
import { formatHeaderLines, parseHeaderLines, type HttpHeader } from "@/llm/custom-headers";
import { chatGptSubscription, listChatGptModels, signInChatGpt } from "@/llm/chatgpt-subscription";
import { fetchProviderModels, type RemoteModel } from "@/llm/model-catalog";
import { DEFAULT_MAX_OUTPUT_TOKENS, MAX_CONFIGURED_OUTPUT_TOKENS } from "@/llm/limits";
import type { RootStackParamList } from "@/navigation/types";
import { SettingsCategoryScreen, type SettingsCategory } from "@/screens/settings-category-screen";
import { WebSearchSettingsScreen } from "@/screens/web-search-settings";
import { useAppStore } from "@/store/app-store";
import { colors, radius, spacing, useResolvedScheme } from "@/theme";
import { themedStyles } from "@/themed-styles";
import type { Model, OpenAiApiMode, Provider, ProviderType } from "@/types";

const providerDefaults: Record<ProviderType, { name: string; url: string }> = {
  chatgpt_subscription: { name: "ChatGPT 订阅", url: "https://api.openai.com/v1" },
  "openai-compatible": { name: "OpenAI Compatible", url: "https://api.openai.com/v1" },
  "google-genai": { name: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta" },
  anthropic: { name: "Anthropic", url: "https://api.anthropic.com/v1" },
};

const OPENAI_API_MODES: Array<{ id: OpenAiApiMode; label: string; hint: string }> = [
  { id: "chat-completions", label: "Chat Completions", hint: "POST /chat/completions，兼容性最好" },
  { id: "responses", label: "Responses", hint: "POST /responses，OpenAI 新接口" },
];

const settingsCategories: Array<{
  id: SettingsCategory;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { id: "general", label: "通用", icon: "options-outline" },
  { id: "connections", label: "连接", icon: "link-outline" },
  { id: "models", label: "模型与供应商", icon: "hardware-chip-outline" },
  { id: "web", label: "联网搜索", icon: "globe-outline" },
  { id: "index", label: "索引", icon: "layers-outline" },
  { id: "context", label: "上下文", icon: "document-text-outline" },
  { id: "style", label: "作者文风", icon: "color-wand-outline" },
  { id: "agent-tools", label: "工具权限", icon: "shield-checkmark-outline" },
  { id: "rules", label: "规则", icon: "list-outline" },
  { id: "skills", label: "技能", icon: "flash-outline" },
  { id: "agents", label: "智能体", icon: "git-network-outline" },
  { id: "advanced", label: "高级", icon: "construct-outline" },
];

export function SettingsScreen() {
  // 订阅明暗：切换模式后整页按当前配色重渲染。
  useResolvedScheme();
  const rootNavigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const revision = useAppStore((state) => state.dataRevision);
  const refreshData = useAppStore((state) => state.refreshData);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [activeModelId, setActiveModelId] = useState<string | null>(null);
  const [providerType, setProviderType] = useState<ProviderType>("openai-compatible");
  const [providerName, setProviderName] = useState(providerDefaults["openai-compatible"].name);
  const [baseUrl, setBaseUrl] = useState(providerDefaults["openai-compatible"].url);
  const [apiKey, setApiKey] = useState("");
  const [apiMode, setApiMode] = useState<OpenAiApiMode>("chat-completions");
  const [customHeadersText, setCustomHeadersText] = useState("");
  const [selectedProviderId, setSelectedProviderId] = useState("");
  const [modelName, setModelName] = useState("");
  const [modelId, setModelId] = useState("");
  const [temperature, setTemperature] = useState("0.8");
  const [maxTokens, setMaxTokens] = useState(String(DEFAULT_MAX_OUTPUT_TOKENS));
  const [saving, setSaving] = useState(false);
  const [savingModel, setSavingModel] = useState(false);
  const [fetchingProviderId, setFetchingProviderId] = useState<string | null>(null);
  const [modelPickerProvider, setModelPickerProvider] = useState<Provider | null>(null);
  const [remoteModels, setRemoteModels] = useState<RemoteModel[]>([]);
  const [modelFilter, setModelFilter] = useState("");
  const [addingRemoteModelId, setAddingRemoteModelId] = useState<string | null>(null);
  const [editingProvider, setEditingProvider] = useState<Provider | null>(null);
  const [editProviderName, setEditProviderName] = useState("");
  const [editProviderUrl, setEditProviderUrl] = useState("");
  const [editProviderApiMode, setEditProviderApiMode] = useState<OpenAiApiMode>("chat-completions");
  const [editProviderKey, setEditProviderKey] = useState("");
  const [editProviderHeaders, setEditProviderHeaders] = useState("");
  const [editProviderError, setEditProviderError] = useState<string | null>(null);
  const [savingProviderEdit, setSavingProviderEdit] = useState(false);
  const [editingModel, setEditingModel] = useState<Model | null>(null);
  const [editModelName, setEditModelName] = useState("");
  const [editModelTemperature, setEditModelTemperature] = useState("0.8");
  const [editModelMaxTokens, setEditModelMaxTokens] = useState(String(DEFAULT_MAX_OUTPUT_TOKENS));
  const [savingModelEdit, setSavingModelEdit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kernelModel, setKernelModel] = useState<Model | null>(null);
  const [kernelChoices, setKernelChoices] = useState<Record<string, AssistantKernel>>({});
  const [activeCategory, setActiveCategory] = useState<SettingsCategory | null>(null);

  const [chatGptSessions, setChatGptSessions] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setError(null);
    try {
      const [nextProviders, nextModels, selected] = await Promise.all([listProviders(), listModels(), getSetting("activeModelId")]);
      setProviders(nextProviders);
      setModels(nextModels);
      const sessions = await Promise.all(nextProviders.filter(({ type }) => type === "chatgpt_subscription")
        .map(async ({ id }) => [id, await chatGptSubscription().isSignedIn(id).catch(() => false)] as const));
      setChatGptSessions(Object.fromEntries(sessions));
      const choices = await Promise.all(nextModels.map(async model => [model.id, await getModelAssistantKernel(model.id)] as const));
      setKernelChoices(Object.fromEntries(choices));
      const validSelected = selected && nextModels.some((model) => model.id === selected) ? selected : null;
      setActiveModelId(validSelected);
      setSelectedProviderId((current) => current && nextProviders.some((provider) => provider.id === current)
        ? current
        : nextProviders[0]?.id ?? "");
      if (selected && !validSelected) await setSetting("activeModelId", "");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void load();
  }, [load, revision]));

  // 二级页面是用状态切出来的，不在导航栈里：系统返回键/手势要先退回设置首页，
  // 否则会落到系统默认行为，直接把应用退到桌面。只在设置页可见且停在二级页面时接管。
  useFocusEffect(useCallback(() => {
    if (!activeCategory) return undefined;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setActiveCategory(null);
      return true;
    });
    return () => subscription.remove();
  }, [activeCategory]));

  const modelsByProvider = useMemo(() => new Map(providers.map((provider) => [
    provider.id,
    models.filter((model) => model.providerId === provider.id),
  ])), [providers, models]);

  const chooseType = (type: ProviderType) => {
    setProviderType(type);
    setProviderName(providerDefaults[type].name);
    setBaseUrl(providerDefaults[type].url);
    setApiMode("chat-completions");
  };

  const addProvider = async () => {
    if (!providerName.trim() || !baseUrl.trim() || !apiKey.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const customHeaders = parseHeaderLines(customHeadersText);
      const provider = await saveProvider({ name: providerName, type: providerType, baseUrl, apiKey, apiMode, customHeaders });
      setApiKey("");
      setCustomHeadersText("");
      setSelectedProviderId(provider.id);
      refreshData();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally { setSaving(false); }
  };

  const [chatGptSigningIn, setChatGptSigningIn] = useState(false);

  const connectChatGpt = async (existing?: Provider) => {
    setChatGptSigningIn(true);
    setError(null);
    try {
      const account = await signInChatGpt(existing?.id ?? null);
      const provider = await saveProvider({
        id: account.ref,
        name: account.email ? `ChatGPT 订阅 · ${account.email}` : "ChatGPT 订阅",
        type: "chatgpt_subscription",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "",
      });
      setSelectedProviderId(provider.id);
      refreshData();
      await fetchRemoteModels(provider);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setChatGptSigningIn(false);
    }
  };

  const disconnectChatGpt = async (provider: Provider) => {
    const revoked = await chatGptSubscription().signOut(provider.id);
    setChatGptSessions((current) => ({ ...current, [provider.id]: false }));
    if (!revoked) setError("已在此设备退出。未确认远程撤销，可在 ChatGPT 设置中断开应用。");
  };

  const addModel = async () => {
    if (!selectedProviderId || !modelName.trim() || !modelId.trim()) return;
    const parsedTemperature = Number(temperature);
    const parsedMaxTokens = Number(maxTokens);
    if (!Number.isFinite(parsedTemperature) || parsedTemperature < 0 || parsedTemperature > 2) {
      setError("温度必须在 0 到 2 之间");
      return;
    }
    if (!Number.isInteger(parsedMaxTokens) || parsedMaxTokens < 1 || parsedMaxTokens > MAX_CONFIGURED_OUTPUT_TOKENS) {
      setError(`最大输出 Token 数必须在 1 到 ${MAX_CONFIGURED_OUTPUT_TOKENS} 之间；1M 通常是上下文窗口，不需要填写 1000000`);
      return;
    }
    setSavingModel(true);
    setError(null);
    try {
      const model = await saveModel({
        providerId: selectedProviderId,
        name: modelName,
        modelId,
        temperature: parsedTemperature,
        maxTokens: parsedMaxTokens,
      });
      if (!activeModelId) {
        await setSetting("activeModelId", model.id);
        setActiveModelId(model.id);
      }
      setModelName("");
      setModelId("");
      refreshData();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setSavingModel(false);
    }
  };

  const removeProvider = async (provider: Provider) => {
    if (provider.type === "chatgpt_subscription") {
      try { await disconnectChatGpt(provider); } catch (error) { setError(String(error)); return; }
    }
    try {
      await deleteProvider(provider);
      refreshData();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : String(deleteError));
    }
  };

  const selectModel = async (model: Model) => {
    try {
      await setSetting("activeModelId", model.id);
      setActiveModelId(model.id);
      refreshData();
    } catch (selectError) {
      setError(selectError instanceof Error ? selectError.message : String(selectError));
    }
  };

  const fetchRemoteModels = async (provider: Provider) => {
    setFetchingProviderId(provider.id);
    setError(null);
    try {
      const key = await getProviderApiKey(provider);
      const fetched = provider.type === "chatgpt_subscription"
        ? await listChatGptModels(provider.id)
        : await fetchProviderModels(provider, key);
      if (!fetched.length) throw new Error("供应商没有返回可用于生成内容的模型");
      setRemoteModels(fetched);
      setModelFilter("");
      setModelPickerProvider(provider);
    } catch (fetchError) {
      setError(fetchError instanceof Error ? fetchError.message : String(fetchError));
    } finally {
      setFetchingProviderId(null);
    }
  };

  // 一键添加用的参数：优先用“添加模型”表单里已经填好的温度/Token，非法或没填就用默认值，
  // 这样从模型列表点一下即可入库，不必再滚到页面底部按“添加模型”。
  const modelParams = (): { temperature: number; maxTokens: number } => {
    const parsedTemperature = Number(temperature);
    const parsedMaxTokens = Number(maxTokens);
    return {
      temperature: Number.isFinite(parsedTemperature) && parsedTemperature >= 0 && parsedTemperature <= 2
        ? parsedTemperature
        : 0.8,
      maxTokens: Number.isInteger(parsedMaxTokens) && parsedMaxTokens >= 1 && parsedMaxTokens <= MAX_CONFIGURED_OUTPUT_TOKENS
        ? parsedMaxTokens
        : DEFAULT_MAX_OUTPUT_TOKENS,
    };
  };

  const addRemoteModel = async (remote: RemoteModel) => {
    if (!modelPickerProvider) return;
    setAddingRemoteModelId(remote.id);
    setError(null);
    try {
      const model = await saveModel({
        providerId: modelPickerProvider.id,
        name: remote.name,
        modelId: remote.id,
        ...modelParams(),
      });
      if (!activeModelId) {
        await setSetting("activeModelId", model.id);
        setActiveModelId(model.id);
      }
      // 只刷新模型列表：弹层留在原地，可以接着加下一个，已添加的条目标成“已添加”。
      setModels(await listModels());
      refreshData();
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : String(addError));
    } finally {
      setAddingRemoteModelId(null);
    }
  };

  const addedRemoteModelIds = useMemo(() => new Set(
    models.filter((model) => model.providerId === modelPickerProvider?.id).map((model) => model.modelId),
  ), [models, modelPickerProvider]);

  const openProviderEdit = async (provider: Provider) => {
    setError(null);
    try {
      const headers = await getProviderCustomHeaders(provider);
      setEditingProvider(provider);
      setEditProviderName(provider.name);
      setEditProviderUrl(provider.baseUrl);
      setEditProviderApiMode(provider.apiMode);
      setEditProviderKey("");
      setEditProviderHeaders(formatHeaderLines(headers));
      setEditProviderError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    }
  };

  const saveProviderEdit = async () => {
    if (!editingProvider || !editProviderName.trim() || !editProviderUrl.trim()) return;
    setSavingProviderEdit(true);
    setError(null);
    setEditProviderError(null);
    try {
      const customHeaders: HttpHeader[] = parseHeaderLines(editProviderHeaders);
      await saveProvider({
        id: editingProvider.id,
        name: editProviderName,
        type: editingProvider.type,
        baseUrl: editProviderUrl,
        apiKey: editProviderKey,
        apiMode: editProviderApiMode,
        customHeaders,
      });
      setEditingProvider(null);
      await load();
      refreshData();
    } catch (editError) {
      setEditProviderError(editError instanceof Error ? editError.message : String(editError));
    } finally {
      setSavingProviderEdit(false);
    }
  };

  const openModelEdit = (model: Model) => {
    setEditingModel(model);
    setEditModelName(model.name);
    setEditModelTemperature(String(model.temperature));
    setEditModelMaxTokens(String(model.maxTokens));
    setError(null);
  };

  const saveModelEdit = async () => {
    if (!editingModel || !editModelName.trim()) return;
    const parsedTemperature = Number(editModelTemperature);
    const parsedMaxTokens = Number(editModelMaxTokens);
    if (!Number.isFinite(parsedTemperature) || parsedTemperature < 0 || parsedTemperature > 2) {
      setError("温度必须在 0 到 2 之间");
      return;
    }
    if (!Number.isInteger(parsedMaxTokens) || parsedMaxTokens < 1 || parsedMaxTokens > MAX_CONFIGURED_OUTPUT_TOKENS) {
      setError(`最大输出 Token 数必须在 1 到 ${MAX_CONFIGURED_OUTPUT_TOKENS} 之间`);
      return;
    }
    setSavingModelEdit(true);
    setError(null);
    try {
      await saveModel({
        id: editingModel.id,
        providerId: editingModel.providerId,
        name: editModelName,
        modelId: editingModel.modelId,
        temperature: parsedTemperature,
        maxTokens: parsedMaxTokens,
      });
      setEditingModel(null);
      setModels(await listModels());
      refreshData();
    } catch (editError) {
      setError(editError instanceof Error ? editError.message : String(editError));
    } finally {
      setSavingModelEdit(false);
    }
  };

  const removeModel = async (model: Model) => {
    setError(null);
    try {
      await deleteModel(model);
      setModels(await listModels());
      if (activeModelId === model.id) setActiveModelId(null);
      refreshData();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : String(deleteError));
    }
  };

  const confirmDeleteModel = (model: Model) => {
    Alert.alert(
      "删除模型",
      `删除「${model.name}」（${model.modelId}）？默认模型指向它时会一并清空这个选择，供应商本身保留。`,
      [
        { text: "取消", style: "cancel" },
        { text: "删除", style: "destructive", onPress: () => void removeModel(model) },
      ],
    );
  };

  // 中转站常常返回几百个模型，按名称和 ID 做不区分大小写的子串过滤。
  const filteredRemoteModels = useMemo(() => {
    const keyword = modelFilter.trim().toLowerCase();
    if (!keyword) return remoteModels;
    return remoteModels.filter((model) => model.name.toLowerCase().includes(keyword)
      || model.id.toLowerCase().includes(keyword));
  }, [modelFilter, remoteModels]);

  if (activeCategory === "web") {
    return <WebSearchSettingsScreen onBack={() => setActiveCategory(null)} />;
  }

  if (activeCategory && activeCategory !== "models") {
    return <SettingsCategoryScreen category={activeCategory} onBack={() => setActiveCategory(null)} />;
  }

  if (!activeCategory) {
    return (
      <Screen scroll>
        <Header title="设置" />
        <View style={styles.categoryList}>
          {settingsCategories.map((category) => (
            <Pressable
              key={category.id}
              onPress={() => {
                if (category.id === "style") rootNavigation.navigate("StyleLibrary");
                else setActiveCategory(category.id);
              }}
              style={({ pressed }) => [styles.categoryRow, pressed && styles.categoryRowPressed]}
            >
              <View style={styles.categoryIcon}><Ionicons name={category.icon} size={21} color={colors.primary} /></View>
              <Text style={styles.categoryLabel}>{category.label}</Text>
              <Ionicons name="chevron-forward" size={19} color={colors.textMuted} />
            </Pressable>
          ))}
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <Header title="模型与供应商" onBack={() => setActiveCategory(null)} />
      <HarnessStatusPanel />
      <ModelKernelPicker
        model={kernelModel}
        provider={providers.find(provider => provider.id === kernelModel?.providerId) ?? null}
        providerSignedIn={kernelModel ? chatGptSessions[kernelModel.providerId] : undefined}
        onClose={() => setKernelModel(null)}
        onSaved={() => { void load(); refreshData(); }}
      />
      {error ? <View style={styles.errorWrap}><ErrorNotice message={error} onRetry={() => void load()} /></View> : null}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>供应商</Text>
        <View style={styles.segmented}>
          {(["openai-compatible", "google-genai", "anthropic"] as ProviderType[]).map((type) => (
            <Pressable key={type} onPress={() => chooseType(type)} style={[styles.segment, providerType === type && styles.segmentActive]}>
              <Text style={[styles.segmentText, providerType === type && styles.segmentTextActive]}>
                {type === "openai-compatible" ? "OpenAI" : type === "google-genai" ? "Gemini" : "Anthropic"}
              </Text>
            </Pressable>
          ))}
        </View>
        <Field label="显示名称" value={providerName} onChangeText={setProviderName} />
        <Field label="Base URL" value={baseUrl} onChangeText={setBaseUrl} autoCapitalize="none" keyboardType="url" />
        {providerType === "openai-compatible" ? (
          <>
            <Text style={styles.fieldLabel}>接口</Text>
            <View style={styles.segmented}>
              {OPENAI_API_MODES.map((mode) => (
                <Pressable key={mode.id} onPress={() => setApiMode(mode.id)} style={[styles.segment, apiMode === mode.id && styles.segmentActive]}>
                  <Text style={[styles.segmentText, apiMode === mode.id && styles.segmentTextActive]}>{mode.label}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.fieldHint}>
              {OPENAI_API_MODES.find((mode) => mode.id === apiMode)?.hint}；中转站大多只实现旧接口，选错会直接报 404。
            </Text>
          </>
        ) : null}
        <Field label="API Key" value={apiKey} onChangeText={setApiKey} autoCapitalize="none" secureTextEntry />
        <Field
          label="自定义请求头（可选）"
          value={customHeadersText}
          onChangeText={setCustomHeadersText}
          autoCapitalize="none"
          multiline
          style={styles.headerInput}
          placeholder={"每行一个 名称: 值\nX-Title: OpenFicM\nx-opencode-session: ses_xxx"}
        />
        <Text style={styles.fieldHint}>每行一个“名称: 值”，以 # 开头的行为注释。自定义请求头按供应商保存在本机安全存储，对模型请求和获取模型列表生效；同名时覆盖默认请求头。OpenCode Go 等需要会话标识的厂商可在这里填写 x-opencode-session。</Text>
        <Button label="保存供应商" onPress={() => void addProvider()} disabled={!providerName.trim() || !baseUrl.trim() || !apiKey.trim()} loading={saving} />
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>ChatGPT 订阅</Text>
        <Text style={styles.sectionHint}>使用 ChatGPT 套餐处理符合条件的创作请求，支持原版（Native，默认）与 Codex 内核（需获取 Codex 增量包）。所需的章节和设定会发送给 OpenAI。</Text>
        <View style={styles.subscriptionActions}>
          <Button label="通过 ChatGPT 登录" size="small" disabled={chatGptSigningIn} onPress={() => void connectChatGpt()} />
          {chatGptSigningIn ? (
            <Button label="取消授权" size="small" variant="secondary" onPress={() => chatGptSubscription().cancelSignIn()} />
          ) : (
            <Button label="查看用量" size="small" variant="secondary" onPress={() => {
              void Linking.openURL("https://chatgpt.com/settings/usage").catch((error) => setError(String(error)));
            }} />
          )}
        </View>
      </View>

      {providers.map((provider) => (
        <View key={provider.id} style={styles.providerBlock}>
          <View style={styles.providerHeader}>
            <View style={styles.providerInfo}>
              <Text style={styles.providerName}>{provider.name}</Text>
              <Text style={styles.providerUrl} numberOfLines={1}>
                {provider.type === "chatgpt_subscription"
                  ? chatGptSessions[provider.id] ? "已登录" : "需要登录"
                  : provider.baseUrl}
                {provider.type === "openai-compatible"
                  ? ` · ${provider.apiMode === "responses" ? "Responses API" : "Chat Completions"}`
                  : ""}
                {provider.customHeaderNames?.length ? ` · ${provider.customHeaderNames.length} 个自定义请求头` : ""}
              </Text>
            </View>
            <View style={styles.providerActions}>
              <Pressable
                accessibilityLabel="获取模型列表"
                disabled={fetchingProviderId !== null}
                onPress={() => void fetchRemoteModels(provider)}
                style={styles.fetchButton}
              >
                {fetchingProviderId === provider.id
                  ? <ActivityIndicator size="small" color={colors.primary} />
                  : <Ionicons name="cloud-download-outline" size={18} color={colors.primary} />}
                <Text style={styles.fetchButtonText}>获取模型</Text>
              </Pressable>
              {provider.type !== "chatgpt_subscription" ? (
                <Pressable accessibilityLabel="编辑供应商" onPress={() => void openProviderEdit(provider)} style={styles.iconButton}>
                  <Ionicons name="create-outline" size={20} color={colors.text} />
                </Pressable>
              ) : null}
              <Pressable accessibilityLabel="删除供应商" onPress={() => {
                Alert.alert("删除供应商", `删除 ${provider.name} 及其全部模型？`, [
                  { text: "取消", style: "cancel" },
                  { text: "删除", style: "destructive", onPress: () => void removeProvider(provider) },
                ]);
              }} style={styles.iconButton}><Ionicons name="trash-outline" size={20} color={colors.danger} /></Pressable>
            </View>
          </View>
          {provider.type === "chatgpt_subscription" ? (
            <View style={styles.providerSecondaryActions}>
              <Button label="重新授权" size="small" variant="secondary" disabled={chatGptSigningIn} onPress={() => void connectChatGpt(provider)} />
              <Button label="退出登录" size="small" variant="secondary" onPress={() => void disconnectChatGpt(provider).catch((error) => setError(String(error)))} />
            </View>
          ) : null}
          {(modelsByProvider.get(provider.id) ?? []).map((model) => (
            <View key={model.id} style={styles.modelRow}>
              <Pressable accessibilityLabel={`把 ${model.name} 设为默认模型`} onPress={() => void selectModel(model)} style={styles.modelSelect}>
                <Ionicons name={activeModelId === model.id ? "radio-button-on" : "radio-button-off"} size={20} color={activeModelId === model.id ? colors.primary : colors.textMuted} />
                <View style={styles.modelText}>
                  <Text style={styles.modelName}>{model.name}</Text>
                  <Text style={styles.modelId}>{model.modelId} · 温度 {model.temperature} · 输出上限 {model.maxTokens}
                    {"\n"}内核：{ASSISTANT_KERNEL_LABELS[kernelChoices[model.id] ?? "native"]}</Text>
                </View>
              </Pressable>
              <Pressable accessibilityLabel={`为 ${model.name} 选择助手内核`} onPress={() => setKernelModel(model)} style={styles.modelIconAction}>
                <Ionicons name="terminal-outline" size={19} color={colors.primary} />
              </Pressable>
              <Pressable accessibilityLabel={`编辑 ${model.name}`} onPress={() => openModelEdit(model)} style={styles.modelIconAction}>
                <Ionicons name="options-outline" size={19} color={colors.textMuted} />
              </Pressable>
              <Pressable accessibilityLabel={`删除 ${model.name}`} onPress={() => confirmDeleteModel(model)} style={styles.modelIconAction}>
                <Ionicons name="trash-outline" size={19} color={colors.danger} />
              </Pressable>
            </View>
          ))}
        </View>
      ))}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>添加模型</Text>
        <View style={styles.providerChoices}>
          {providers.map((provider) => (
            <Pressable key={provider.id} onPress={() => setSelectedProviderId(provider.id)} style={[styles.choice, selectedProviderId === provider.id && styles.choiceActive]}>
              <Text style={[styles.choiceText, selectedProviderId === provider.id && styles.choiceTextActive]}>{provider.name}</Text>
            </Pressable>
          ))}
        </View>
        <Field label="模型名称" value={modelName} onChangeText={setModelName} placeholder="Gemini 2.5 Pro" />
        <Field label="模型 ID" value={modelId} onChangeText={setModelId} autoCapitalize="none" placeholder="gemini-2.5-pro" />
        <Field label="温度" value={temperature} onChangeText={setTemperature} keyboardType="decimal-pad" />
        <Field label="最大输出 Token 数" value={maxTokens} onChangeText={setMaxTokens} keyboardType="number-pad" />
        <Text style={styles.fieldHint}>单次回复长度，不是上下文窗口。写整章正文或使用思考型模型时建议 {DEFAULT_MAX_OUTPUT_TOKENS} 以上，太小会让工具调用被截断；供应商报“超出模型上限”时调回该模型支持的数值，最高 {MAX_CONFIGURED_OUTPUT_TOKENS}。</Text>
        <Button label="添加模型" onPress={() => void addModel()} disabled={!selectedProviderId || !modelName.trim() || !modelId.trim()} loading={savingModel} />
      </View>

      <Modal
        visible={modelPickerProvider !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setModelPickerProvider(null)}
      >
        <SheetBackdrop onPress={() => setModelPickerProvider(null)}>
          <View style={styles.modelSheet}>
            <View style={styles.sheetHeader}>
              <View style={styles.providerInfo}>
                <Text style={styles.sectionTitle}>选择模型</Text>
                <Text style={styles.providerUrl}>
                  {modelFilter.trim()
                    ? `${filteredRemoteModels.length} / ${remoteModels.length} 个模型`
                    : `${remoteModels.length} 个可用模型 · 点一下即添加`}
                </Text>
              </View>
              <Pressable accessibilityLabel="关闭模型列表" onPress={() => setModelPickerProvider(null)} style={styles.iconButton}>
                <Ionicons name="close" size={24} color={colors.textMuted} />
              </Pressable>
            </View>
            <View style={styles.modelFilterWrap}>
              <Field
                label="查找模型"
                value={modelFilter}
                onChangeText={setModelFilter}
                placeholder="输入名称或模型 ID 的一部分"
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Text style={styles.fieldHint}>
                点一条就加进该供应商，窗口不会关，可以连续添加；参数取“添加模型”里的温度与最大输出 Token，需要单独调再加完点模型行的设置图标。
              </Text>
            </View>
            <FlatList
              data={filteredRemoteModels}
              keyExtractor={(item) => item.id}
              style={styles.modelSheetScroll}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={(
                <Text style={styles.modelFilterEmpty}>
                  {remoteModels.length ? `没有匹配“${modelFilter.trim()}”的模型` : "还没有获取到模型列表"}
                </Text>
              )}
              renderItem={({ item }) => {
                const added = addedRemoteModelIds.has(item.id);
                const adding = addingRemoteModelId === item.id;
                return (
                  <Pressable
                    disabled={added || adding}
                    onPress={() => void addRemoteModel(item)}
                    style={styles.remoteModelRow}
                  >
                    <View style={styles.modelText}>
                      <Text style={styles.modelName}>{item.name}</Text>
                      <Text style={styles.modelId}>{item.id}</Text>
                    </View>
                    {adding
                      ? <ActivityIndicator size="small" color={colors.primary} />
                      : added
                        ? <Text style={styles.addedTag}>已添加</Text>
                        : <Ionicons name="add-circle-outline" size={22} color={colors.primary} />}
                  </Pressable>
                );
              }}
            />
          </View>
        </SheetBackdrop>
      </Modal>

      <Modal visible={editingProvider !== null} transparent animationType="slide" onRequestClose={() => setEditingProvider(null)}>
        <SheetBackdrop onPress={() => setEditingProvider(null)}>
          <View style={styles.modelSheet}>
            <View style={styles.sheetHeader}>
              <View style={styles.providerInfo}>
                <Text style={styles.sectionTitle}>编辑供应商</Text>
                <Text style={styles.providerUrl}>
                  {editingProvider?.type === "openai-compatible" ? "OpenAI 兼容" : editingProvider?.type === "google-genai" ? "Google Gemini" : editingProvider?.type === "anthropic" ? "Anthropic" : "ChatGPT 订阅"}；类型不可改，需要别的类型请新建供应商。
                </Text>
              </View>
              <Pressable accessibilityLabel="关闭编辑供应商" onPress={() => setEditingProvider(null)} style={styles.iconButton}>
                <Ionicons name="close" size={24} color={colors.textMuted} />
              </Pressable>
            </View>
            <ScrollView style={styles.editSheetScroll} contentContainerStyle={styles.editSheetBody} keyboardShouldPersistTaps="handled">
              <Field label="显示名称" value={editProviderName} onChangeText={setEditProviderName} />
              <Field label="Base URL" value={editProviderUrl} onChangeText={setEditProviderUrl} autoCapitalize="none" keyboardType="url" />
              {editingProvider?.type === "openai-compatible" ? (
                <>
                  <Text style={styles.fieldLabel}>接口</Text>
                  <View style={styles.segmented}>
                    {OPENAI_API_MODES.map((mode) => (
                      <Pressable
                        key={mode.id}
                        onPress={() => setEditProviderApiMode(mode.id)}
                        style={[styles.segment, editProviderApiMode === mode.id && styles.segmentActive]}
                      >
                        <Text style={[styles.segmentText, editProviderApiMode === mode.id && styles.segmentTextActive]}>{mode.label}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Text style={styles.fieldHint}>
                    {OPENAI_API_MODES.find((mode) => mode.id === editProviderApiMode)?.hint}；中转站大多只实现旧接口，选错会直接报 404。
                  </Text>
                </>
              ) : null}
              <Field label="API Key（留空保持原值）" value={editProviderKey} onChangeText={setEditProviderKey} autoCapitalize="none" secureTextEntry placeholder="不修改就留空" />
              <Field
                label="自定义请求头（每行一个 名称: 值）"
                value={editProviderHeaders}
                onChangeText={setEditProviderHeaders}
                autoCapitalize="none"
                multiline
                style={styles.headerInput}
                placeholder={"留空表示清除全部自定义请求头"}
              />
              <Text style={styles.fieldHint}>编辑时会带出已保存的请求头名称和值；清空并保存即删除全部自定义请求头。所有名称和值只保存在本机安全存储。</Text>
              {editProviderError ? <Text style={styles.fieldError}>{editProviderError}</Text> : null}
              <Button label="保存修改" onPress={() => void saveProviderEdit()} disabled={!editProviderName.trim() || !editProviderUrl.trim()} loading={savingProviderEdit} />
            </ScrollView>
          </View>
        </SheetBackdrop>
      </Modal>

      <Modal visible={editingModel !== null} transparent animationType="slide" onRequestClose={() => setEditingModel(null)}>
        <SheetBackdrop onPress={() => setEditingModel(null)}>
          <View style={styles.modelSheet}>
            <View style={styles.sheetHeader}>
              <View style={styles.providerInfo}>
                <Text style={styles.sectionTitle}>编辑模型</Text>
                <Text style={styles.providerUrl} numberOfLines={1}>{editingModel?.modelId}</Text>
              </View>
              <Pressable accessibilityLabel="关闭编辑模型" onPress={() => setEditingModel(null)} style={styles.iconButton}>
                <Ionicons name="close" size={24} color={colors.textMuted} />
              </Pressable>
            </View>
            <ScrollView style={styles.editSheetScroll} contentContainerStyle={styles.editSheetBody} keyboardShouldPersistTaps="handled">
              <Field label="模型名称" value={editModelName} onChangeText={setEditModelName} />
              <Field label="温度" value={editModelTemperature} onChangeText={setEditModelTemperature} keyboardType="decimal-pad" />
              <Field label="最大输出 Token 数" value={editModelMaxTokens} onChangeText={setEditModelMaxTokens} keyboardType="number-pad" />
              <Text style={styles.fieldHint}>模型 ID 不可改；单次回复长度上限、不是上下文窗口，最高 {MAX_CONFIGURED_OUTPUT_TOKENS}。</Text>
              <Button label="保存修改" onPress={() => void saveModelEdit()} disabled={!editModelName.trim()} loading={savingModelEdit} />
            </ScrollView>
          </View>
        </SheetBackdrop>
      </Modal>
    </Screen>
  );
}

const styles = themedStyles((colors) => StyleSheet.create({
  categoryList: { paddingVertical: spacing.sm },
  categoryRow: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  categoryRowPressed: { backgroundColor: colors.surfaceMuted },
  categoryIcon: { width: 36, height: 36, alignItems: "center", justifyContent: "center", borderRadius: radius.sm, backgroundColor: colors.primarySoft },
  categoryLabel: { flex: 1, color: colors.text, fontSize: 16, fontWeight: "600" },
  section: { padding: spacing.lg, gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  errorWrap: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  sectionTitle: { color: colors.text, fontSize: 18, fontWeight: "700" },
  sectionHint: { color: colors.textMuted, fontSize: 12, lineHeight: 18 },
  segmented: { flexDirection: "row", padding: 3, borderRadius: radius.md, backgroundColor: colors.surfaceMuted },
  segment: { flex: 1, minHeight: 38, alignItems: "center", justifyContent: "center", borderRadius: radius.sm },
  segmentActive: { backgroundColor: colors.surface },
  segmentText: { color: colors.textMuted, fontSize: 13, fontWeight: "600" },
  segmentTextActive: { color: colors.primary },
  providerBlock: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  providerHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  providerActions: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexShrink: 0 },
  providerSecondaryActions: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.sm },
  subscriptionActions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
  providerInfo: { flex: 1, minWidth: 0, marginRight: spacing.sm },
  providerName: { color: colors.text, fontSize: 16, fontWeight: "700" },
  providerUrl: { color: colors.textMuted, fontSize: 12, marginTop: 3 },
  iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  fetchButton: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.sm },
  fetchButtonText: { color: colors.primary, fontSize: 13, fontWeight: "700" },
  modelRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingVertical: spacing.sm },
  modelSelect: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.xs },
  modelIconAction: { width: 40, height: 44, alignItems: "center", justifyContent: "center" },
  addedTag: { color: colors.textMuted, fontSize: 12, fontWeight: "700" },
  fieldLabel: { color: colors.text, fontSize: 13, fontWeight: "600", marginBottom: -spacing.sm },
  editSheetBody: { gap: spacing.md, padding: spacing.lg, paddingBottom: spacing.xxl },
  modelText: { flex: 1 },
  modelName: { color: colors.text, fontSize: 15, fontWeight: "600" },
  modelId: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
  fieldHint: { color: colors.textMuted, fontSize: 12, lineHeight: 18, marginTop: -spacing.sm },
  fieldError: { color: colors.danger, fontSize: 12, lineHeight: 18 },
  headerInput: { minHeight: 84 },
  providerChoices: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  choice: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  choiceActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  choiceText: { color: colors.textMuted, fontSize: 13 },
  choiceTextActive: { color: colors.primary, fontWeight: "700" },
  // 父层只有 maxHeight，ScrollView/FlatList 默认不收缩会把超出部分顶出可视区且滚不动，必须允许它收缩。
  modelSheetScroll: { flexShrink: 1 },
  editSheetScroll: { flexShrink: 1 },
  modelSheet: { maxHeight: "78%", paddingBottom: spacing.lg, borderTopLeftRadius: radius.md, borderTopRightRadius: radius.md, backgroundColor: colors.background },
  modelFilterWrap: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  modelFilterEmpty: { padding: spacing.lg, color: colors.textMuted, fontSize: 14, lineHeight: 20 },
  sheetHeader: { minHeight: 64, flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  remoteModelRow: { minHeight: 62, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
}));
