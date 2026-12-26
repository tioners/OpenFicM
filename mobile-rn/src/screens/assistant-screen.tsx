import type { BottomTabNavigationProp } from "@react-navigation/bottom-tabs";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";

import { AgentRunError, runAgent } from "@/agent/runtime";
import { buildExecutionRecordMessage, summarizeExecutionRecord } from "@/agent/execution-record";
import { AgentQuestionSheet, AgentTraceView } from "@/components/agent-run-view";
import { MessageActionBar } from "@/components/message-action-bar";
import { MarkdownView } from "@/components/markdown-view";
import { Button, Card, EmptyState, ErrorNotice, Header, IconButton, Screen, Sheet, SheetBackdrop, SheetHeader } from "@/components/ui";
import { StyleProfilePickerSheet } from "@/components/style-profile-picker";
import { styleProfileLabel } from "@/lib/style-label";
import {
  addMessage,
  createChatSession,
  deleteChatSession,
  deleteMessagesFrom,
  getProject,
  getProviderApiKey,
  getSetting,
  listChatSessions,
  listMessages,
  listModels,
  listProviders,
  replaceUserMessageBranch,
  setSetting,
  updateChatSession,
  updateMessageContent,
  updateMessageMetadata,
} from "@/data/repositories";
import {
  getActiveStyleProfile,
  setActiveStyleProfile,
} from "@/data/style-repositories";
import { deleteAttachment, getSessionPlan, listAttachments } from "@/data/workspace-repositories";
import { pickAttachment } from "@/lib/attachments";
import { planProgress } from "@/agent/plan";
import type { RootTabParamList } from "@/navigation/types";
import { getAgentDefinitions } from "@/settings/config";
import { listStyleProfileOptions, type StyleProfileOption } from "@/style/profile-options";
import { useAppStore } from "@/store/app-store";
import { colors, radius, spacing, useResolvedScheme } from "@/theme";
import { themedStyles } from "@/themed-styles";
import type {
  AgentClarificationRequest,
  AgentClarificationResponse,
  AgentRunTrace,
  ChatAttachment,
  ChatMessage,
  ChatSession,
  Model,
  ModelSelection,
  PlanTodo,
  Project,
  Provider,
  StyleProfile,
} from "@/types";

function requestToolApproval(name: string, args: Record<string, unknown>): Promise<boolean> {
  const details = JSON.stringify(args, null, 2).slice(0, 1_200);
  return new Promise((resolve) => {
    Alert.alert("确认工具调用", `${name}\n\n${details}`, [
      { text: "拒绝", style: "cancel", onPress: () => resolve(false) },
      { text: "允许一次", onPress: () => resolve(true) },
    ], { cancelable: false });
  });
}

function activeSessionSettingKey(projectId: string): string {
  return `assistant.activeSession.${projectId}`;
}

function generatedSessionTitle(content: string): string {
  return content.replace(/\s+/g, " ").trim().slice(0, 24) || "新对话";
}

function formatSessionTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString([], { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

async function resolveSelection(
  modelId: string | null,
  models: Model[],
  providers: Provider[],
): Promise<ModelSelection | null> {
  if (!modelId) return null;
  const model = models.find((item) => item.id === modelId);
  if (!model) return null;
  const provider = providers.find((item) => item.id === model.providerId);
  if (!provider) return null;
  if (provider.type === "chatgpt_subscription") return { provider, model, apiKey: "" };
  const apiKey = await getProviderApiKey(provider);
  if (!apiKey) throw new Error(`${provider.name} 没有可用的 API Key，请到设置页重新保存`);
  return { provider, model, apiKey };
}

type RetryRequest = {
  sessionId: string;
  userMessage: ChatMessage;
  history: ChatMessage[];
  /** 上一轮已完成的写操作摘要；存在时作为一条 assistant 消息回放进历史。 */
  executionRecord?: string | null;
  sourceMessageId: string;
  modelId: string;
  agentId: string | null;
};

function humanizeAgentError(error: unknown): { message: string; detail: string } {
  const detail = error instanceof Error ? error.message : String(error);
  const normalized = detail.toLowerCase();
  if (/sslhandshake|ssl handshake|certificate|connection closed/.test(normalized)) {
    return { message: "网络连接异常（SSL 握手失败），请检查网络环境或供应商配置后重试", detail };
  }
  if (/timeout|timed out|aborterror|请求超时/.test(normalized)) {
    return { message: "模型请求超时，请检查网络或供应商配置后重试", detail };
  }
  if (/fetch failed|network request failed|unable to connect|cannot connect/.test(normalized)) {
    return { message: "网络连接异常，请检查网络、Base URL 和证书设置后重试", detail };
  }
  // Gemini 的工具定义格式校验失败有固定措辞，单独提示，避免被笼统的"400"盖过。
  if (/function_declarations|invalid value at '?tools/.test(normalized)) {
    return {
      message: "Gemini 拒绝了工具定义格式（400）。0.13.0 起已修复该问题，请在“设置 → 高级”确认当前版本号；仍报错时展开原始详情反馈",
      detail,
    };
  }
  if (/\bhttp\s*400\b|\b400\s*:/.test(normalized)) {
    return { message: "供应商拒绝了本次请求（400），请检查模型工具调用兼容性后重试", detail };
  }
  if (/\bhttp\s*429\b|\b429\s*:/.test(normalized)) {
    return { message: "供应商暂时限流（429），请稍后重试或更换模型", detail };
  }
  // 中转站的上游渠道全部失败：三个内核都会原样带回这段文字，它不是用户的配置问题。
  if (/get_channel_failed|重试渠道均失败/.test(detail) && !detail.startsWith("供应商的上游渠道暂时不可用")) {
    return { message: "供应商的上游渠道暂时不可用，这不是你的配置问题；稍后重试即可，持续出现说明该中转站当前负载过高", detail };
  }
  return { message: detail, detail };
}

function retryRequestForMessage(
  message: ChatMessage,
  messages: ChatMessage[],
  session: ChatSession | null,
  selection: ModelSelection | null,
  agentId: string | null,
): RetryRequest | null {
  if (!session || message.role !== "assistant") return null;
  const messageIndex = messages.findIndex((item) => item.id === message.id);
  if (messageIndex < 0) return null;
  const context = message.metadata?.retryContext;
  const userIndex = context
    ? messages.findIndex((item) => item.id === context.userMessageId && item.role === "user")
    : messages.slice(0, messageIndex).map((item) => item.role).lastIndexOf("user");
  if (userIndex < 0 || userIndex >= messageIndex) return null;
  const userMessage = messages[userIndex];
  // 断连时已执行的写操作只存在于 trace 里；回放进历史，模型才不会重做一遍。
  // 连续重试时把前几轮攒下的记录一并带上，避免第二次失败只看到最近一轮。
  const currentRecord = buildExecutionRecordMessage(message.metadata?.agentTrace);
  const priorRecord = message.metadata?.priorExecutionRecord?.trim();
  const executionRecord = [priorRecord, currentRecord].filter(Boolean).join("\n\n") || null;
  return {
    sessionId: session.id,
    userMessage,
    executionRecord,
    history: messages.slice(0, userIndex + 1),
    sourceMessageId: message.id,
    modelId: context?.modelId ?? session.modelId ?? selection?.model.id ?? "",
    agentId: context?.agentId ?? agentId,
  };
}

function ErrorDetails({ detail }: { detail: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View style={styles.errorDetails}>
      <Pressable accessibilityRole="button" onPress={() => setExpanded((value) => !value)} style={styles.errorDetailsToggle}>
        <Text style={styles.errorDetailsLabel}>原始错误详情</Text>
        <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={15} color={colors.textMuted} />
      </Pressable>
      {expanded ? <Text selectable style={styles.errorDetailsText}>{detail}</Text> : null}
    </View>
  );
}

function AssistantKeyboardArea({ children }: { children: React.ReactNode }) {
  const area = useRef<View>(null);
  const [keyboard, setKeyboard] = useState(() => Keyboard.metrics());
  const [bottom, setBottom] = useState(0);
  const measure = useCallback(() => {
    area.current?.measureInWindow((_x, y, _width, height) => {
      if (height > 0) setBottom(y + height);
    });
  }, []);

  useFocusEffect(useCallback(() => {
    if (Platform.OS !== "android") return;
    const show = Keyboard.addListener("keyboardDidShow", event => {
      setKeyboard(event.endCoordinates);
      measure();
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboard(undefined));
    setKeyboard(Keyboard.metrics());
    measure();
    return () => {
      show.remove();
      hide.remove();
    };
  }, [measure]));

  if (Platform.OS !== "android") {
    return <KeyboardAvoidingView style={styles.flex} behavior="height" automaticOffset>{children}</KeyboardAvoidingView>;
  }

  // 底部导航显隐会改变可用区域。测量外层，避免占位高度影响下一次测量。
  const overlap = keyboard ? Math.max(0, bottom - keyboard.screenY) : 0;
  return (
    <View ref={area} collapsable={false} style={styles.flex} onLayout={measure}>
      {children}
      <View pointerEvents="none" style={{ height: overlap }} />
    </View>
  );
}

export function AssistantScreen() {
  const navigation = useNavigation<BottomTabNavigationProp<RootTabParamList>>();
  const projectId = useAppStore((state) => state.currentProjectId);
  const refreshData = useAppStore((state) => state.refreshData);
  const revision = useAppStore((state) => state.dataRevision);
  const [project, setProject] = useState<Project | null>(null);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSession, setActiveSession] = useState<ChatSession | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [defaultModelId, setDefaultModelId] = useState<string | null>(null);
  const [activeAgentId, setActiveAgentId] = useState<string | null>(null);
  const [activeAgentName, setActiveAgentName] = useState("Build");
  const [styleOptions, setStyleOptions] = useState<StyleProfileOption[]>([]);
  const [activeStyleProfile, setActiveStyleProfileState] = useState<StyleProfile | null>(null);
  const [selection, setSelection] = useState<ModelSelection | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sessionPickerVisible, setSessionPickerVisible] = useState(false);
  const [modelPickerVisible, setModelPickerVisible] = useState(false);
  const [stylePickerVisible, setStylePickerVisible] = useState(false);
  const [updatingStyle, setUpdatingStyle] = useState(false);
  const [liveText, setLiveText] = useState("");
  const [liveTrace, setLiveTrace] = useState<AgentRunTrace | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<AgentClarificationRequest | null>(null);
  const [retryRequest, setRetryRequest] = useState<RetryRequest | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [plan, setPlan] = useState<PlanTodo[]>([]);
  const [planExpanded, setPlanExpanded] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const composerRef = useRef<TextInput>(null);
  const loadRequestRef = useRef(0);
  const sendRequestRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  // 执行前落下的占位消息：失败时改写成失败记录，而不是再插一条助手消息。
  const progressMessageRef = useRef<ChatMessage | null>(null);
  const questionResolverRef = useRef<((response: AgentClarificationResponse) => void) | null>(null);
  // 滚动状态：loadedProjectRef 区分“首次进入作品”和“回到页面/任务完成的静默刷新”；
  // atBottomRef 记录用户是否停留在最新消息处，运行中的自动跟随只在此时生效。
  const loadedProjectRef = useRef<string | null>(null);
  const atBottomRef = useRef(true);
  const providerById = useMemo(() => new Map(providers.map((provider) => [provider.id, provider])), [providers]);
  // 订阅明暗：消息气泡、图标和输入框都按当前配色重渲染。
  useResolvedScheme();
  // 消息列表用倒序（inverted）渲染：偏移 0 就是最新消息，进入对话、切换对话、
  // 新消息到达时天然停在底部，不需要"等内容布局完再 scrollToEnd"——那条路在长对话里
  // 会被 FlatList 的估算高度骗到，定位到一半，看起来就是"停在开头翻不到最新"。
  const reversedMessages = useMemo(() => [...messages].reverse(), [messages]);

  const cancelPendingQuestion = useCallback(() => {
    const resolver = questionResolverRef.current;
    questionResolverRef.current = null;
    setPendingQuestion(null);
    resolver?.({ answers: [], cancelled: true });
  }, []);

  // 长对话滚动：只有主动定位（发送、点“回到最新消息”）才强制到底部；
  // 智能体运行中的自动跟随仅在用户已停留在底部时生效，翻阅历史时绝不抢滚动位置。
  const scrollToBottom = useCallback((animated: boolean) => {
    atBottomRef.current = true;
    setShowJumpToBottom(false);
    // 倒序列表的偏移 0 就是最新消息。
    requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: 0, animated }));
  }, []);

  const handleListScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    // 倒序列表里偏移为负表示向旧消息方向滚动，距底部 120px 以内视为“在底部”。
    const distanceFromBottom = Math.max(0, -event.nativeEvent.contentOffset.y);
    const atBottom = distanceFromBottom <= 120;
    atBottomRef.current = atBottom;
    setShowJumpToBottom(!atBottom);
  }, []);

  const load = useCallback(async () => {
    const requestId = loadRequestRef.current + 1;
    loadRequestRef.current = requestId;
    if (!projectId) {
      setProject(null);
      setSessions([]);
      setActiveSession(null);
      setMessages([]);
      setModels([]);
      setProviders([]);
      setDefaultModelId(null);
      setActiveAgentId(null);
      setActiveAgentName("Build");
      setStyleOptions([]);
      setActiveStyleProfileState(null);
      setSelection(null);
      setLiveTrace(null);
      loadedProjectRef.current = null;
      atBottomRef.current = true;
      setShowJumpToBottom(false);
      cancelPendingQuestion();
      setLoading(false);
      return;
    }
    // 同一作品内的再次加载（回到页面、任务完成后刷新）不再进入整屏 loading，
    // 否则 FlatList 被卸载重建，长对话每次都会被顶回顶部。
    if (loadedProjectRef.current !== projectId) {
      setLoading(true);
      atBottomRef.current = true;
      setShowJumpToBottom(false);
    }
    setError(null);
    try {
      const [
        nextProject,
        storedSessions,
        preferredSessionId,
        activeModelId,
        nextModels,
        nextProviders,
        activeAgentId,
        agents,
        nextStyleOptions,
        nextActiveStyleProfile,
      ] = await Promise.all([
        getProject(projectId),
        listChatSessions(projectId),
        getSetting(activeSessionSettingKey(projectId)),
        getSetting("activeModelId"),
        listModels(),
        listProviders(),
        getSetting("agent.activeDefinitionId"),
        getAgentDefinitions(),
        listStyleProfileOptions(projectId),
        getActiveStyleProfile(projectId),
      ]);
      if (!nextProject) throw new Error("作品不存在");
      const activeAgent = agents.find((agent) => agent.id === activeAgentId && agent.enabled && agent.kind === "primary")
        ?? agents.find((agent) => agent.id === "builtin-agent--build" && agent.enabled)
        ?? agents.find((agent) => agent.enabled && agent.kind === "primary");
      const nextDefaultModelId = nextModels.find((model) => model.id === activeAgent?.modelId)?.id
        ?? nextModels.find((model) => model.id === activeModelId)?.id
        ?? null;
      if (activeModelId && !nextModels.some((model) => model.id === activeModelId)) {
        await setSetting("activeModelId", "");
      }
      let nextSessions = storedSessions;
      let nextSession = nextSessions.find((session) => session.id === preferredSessionId) ?? nextSessions[0] ?? null;
      if (!nextSession) {
        nextSession = await createChatSession(projectId, nextDefaultModelId);
        nextSessions = [nextSession];
      }
      const selectedModelId = nextModels.some((model) => model.id === nextSession?.modelId)
        ? nextSession.modelId
        : nextDefaultModelId;
      if (nextSession.modelId !== selectedModelId) {
        nextSession = await updateChatSession({ id: nextSession.id, modelId: selectedModelId });
        nextSessions = nextSessions.map((session) => session.id === nextSession?.id ? nextSession as ChatSession : session);
      }
      const nextMessages = await listMessages(nextSession.id);
      let nextSelection: ModelSelection | null = null;
      let selectionError: string | null = null;
      try {
        nextSelection = await resolveSelection(selectedModelId, nextModels, nextProviders);
      } catch (resolveError) {
        selectionError = resolveError instanceof Error ? resolveError.message : String(resolveError);
      }
      await setSetting(activeSessionSettingKey(projectId), nextSession.id);
      if (loadRequestRef.current !== requestId) return;
      setProject(nextProject);
      setSessions(nextSessions);
      setActiveSession(nextSession);
      setMessages(nextMessages);
      // 进入作品时列表是全新挂载的倒序列表，天然停在最新消息，不需要再手动定位。
      loadedProjectRef.current = projectId;
      const lastFailed = [...nextMessages].reverse().find((message) => message.role === "assistant" && (message.metadata?.taskStatus === "failed" || message.metadata?.agentTrace?.status === "error"));
      setRetryRequest(lastFailed ? retryRequestForMessage(lastFailed, nextMessages, nextSession, nextSelection, activeAgent?.id ?? null) : null);
      setModels(nextModels);
      setProviders(nextProviders);
      setDefaultModelId(nextDefaultModelId);
      setActiveAgentId(activeAgent?.id ?? null);
      setActiveAgentName(activeAgent?.name ?? "Build");
      setStyleOptions(nextStyleOptions);
      setActiveStyleProfileState(nextActiveStyleProfile);
      setSelection(nextSelection);
      setError(selectionError);
    } catch (loadError) {
      if (loadRequestRef.current !== requestId) return;
      setActiveSession(null);
      setSelection(null);
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      if (loadRequestRef.current === requestId) setLoading(false);
    }
  }, [cancelPendingQuestion, projectId]);

  useEffect(() => {
    // 切换作品：中止还在运行的智能体，避免它继续弹旧作品的审批框、消耗预算或写旧作品。
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    cancelPendingQuestion();
    setSending(false);
    setLiveTrace(null);
    return () => {
      sendRequestRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      cancelPendingQuestion();
    };
  }, [cancelPendingQuestion, projectId]);

  useEffect(() => {
    setInput("");
    setEditingMessageId(null);
  }, [activeSession?.id]);

  // 附件和任务计划都挂在对话上：切换对话、任务结束（revision 变化）时重新读取。
  const activeSessionId = activeSession?.id ?? null;
  useEffect(() => {
    let cancelled = false;
    if (!activeSessionId) {
      setAttachments([]);
      setPlan([]);
      return;
    }
    void Promise.all([listAttachments(activeSessionId), getSessionPlan(activeSessionId)])
      .then(([nextAttachments, nextPlan]) => {
        if (cancelled) return;
        setAttachments(nextAttachments);
        setPlan(nextPlan);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeSessionId, revision, sending]);

  const addAttachment = async () => {
    if (!activeSessionId || attaching || sending) return;
    setAttaching(true);
    setError(null);
    try {
      const added = await pickAttachment(activeSessionId);
      if (added) setAttachments((current) => [...current, added]);
    } catch (attachError) {
      setError(attachError instanceof Error ? attachError.message : String(attachError));
    } finally {
      setAttaching(false);
    }
  };

  const removeAttachment = (attachment: ChatAttachment) => {
    if (sending) return;
    Alert.alert("移除附件", `从这个对话里移除“${attachment.fileName}”？原文件不受影响。`, [
      { text: "取消", style: "cancel" },
      {
        text: "移除",
        style: "destructive",
        onPress: () => {
          void deleteAttachment(attachment.id)
            .then(() => setAttachments((current) => current.filter((item) => item.id !== attachment.id)))
            .catch((removeError) => setError(removeError instanceof Error ? removeError.message : String(removeError)));
        },
      },
    ]);
  };
  useFocusEffect(useCallback(() => {
    void load();
    return () => {
      loadRequestRef.current += 1;
      cancelPendingQuestion();
    };
  }, [cancelPendingQuestion, load, revision]));

  const switchSession = async (session: ChatSession) => {
    if (!projectId || sending) return;
    setError(null);
    try {
      if (session.projectId !== projectId || !sessions.some((item) => item.id === session.id)) {
        throw new Error("对话不属于当前作品");
      }
      const effectiveModelId = models.some((model) => model.id === session.modelId) ? session.modelId : defaultModelId;
      const nextMessages = await listMessages(session.id);
      let nextSelection: ModelSelection | null = null;
      let selectionError: string | null = null;
      try {
        nextSelection = await resolveSelection(effectiveModelId, models, providers);
      } catch (resolveError) {
        selectionError = resolveError instanceof Error ? resolveError.message : String(resolveError);
      }
      await setSetting(activeSessionSettingKey(projectId), session.id);
      setActiveSession(session);
      setMessages(nextMessages);
      const lastFailed = [...nextMessages].reverse().find((message) => message.role === "assistant" && (message.metadata?.taskStatus === "failed" || message.metadata?.agentTrace?.status === "error"));
      setRetryRequest(lastFailed ? retryRequestForMessage(lastFailed, nextMessages, session, nextSelection, activeAgentId) : null);
      setSelection(nextSelection);
      setError(selectionError);
      setSessionPickerVisible(false);
      scrollToBottom(false);
    } catch (switchError) {
      setError(switchError instanceof Error ? switchError.message : String(switchError));
    }
  };

  const newSession = async () => {
    if (!projectId || sending) return;
    setError(null);
    try {
      const session = await createChatSession(projectId, selection?.model.id ?? defaultModelId);
      await setSetting(activeSessionSettingKey(projectId), session.id);
      setSessions((current) => [session, ...current]);
      setActiveSession(session);
      setMessages([]);
      setRetryRequest(null);
      setSessionPickerVisible(false);
      scrollToBottom(false);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : String(createError));
    }
  };

  const chooseModel = async (modelId: string | null) => {
    if (!activeSession || sending) return;
    setError(null);
    try {
      const nextSelection = await resolveSelection(modelId ?? defaultModelId, models, providers);
      const updated = await updateChatSession({ id: activeSession.id, modelId });
      setActiveSession(updated);
      setSessions((current) => current.map((session) => session.id === updated.id ? updated : session));
      setSelection(nextSelection);
      setModelPickerVisible(false);
    } catch (modelError) {
      setError(modelError instanceof Error ? modelError.message : String(modelError));
    }
  };

  const chooseStyle = async (profile: StyleProfile | null) => {
    if (!projectId || sending || updatingStyle) return;
    setUpdatingStyle(true);
    setError(null);
    try {
      await setActiveStyleProfile(projectId, profile?.id ?? null);
      setActiveStyleProfileState(profile);
      setStylePickerVisible(false);
    } catch (styleError) {
      setError(styleError instanceof Error ? styleError.message : String(styleError));
    } finally {
      setUpdatingStyle(false);
    }
  };

  const removeSession = async (session: ChatSession) => {
    if (!projectId || sending) return;
    try {
      if (session.projectId !== projectId || !sessions.some((item) => item.id === session.id)) {
        throw new Error("对话不属于当前作品");
      }
      await deleteChatSession(session.id);
      const remaining = sessions.filter((item) => item.id !== session.id);
      setSessions(remaining);
      if (activeSession?.id !== session.id) return;
      const replacement = remaining[0] ?? await createChatSession(projectId, selection?.model.id ?? defaultModelId);
      if (!remaining.length) setSessions([replacement]);
      await setSetting(activeSessionSettingKey(projectId), replacement.id);
      const effectiveModelId = models.some((model) => model.id === replacement.modelId) ? replacement.modelId : defaultModelId;
      const nextMessages = await listMessages(replacement.id);
      setActiveSession(replacement);
      setMessages(nextMessages);
      setRetryRequest(null);
      scrollToBottom(false);
      try {
        setSelection(await resolveSelection(effectiveModelId, models, providers));
        setError(null);
      } catch (resolveError) {
        setSelection(null);
        setError(resolveError instanceof Error ? resolveError.message : String(resolveError));
      }
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : String(deleteError));
    }
  };

  const confirmDeleteSession = (session: ChatSession) => {
    Alert.alert("删除对话", `确定删除“${session.title}”及其中的全部消息？`, [
      { text: "取消", style: "cancel" },
      { text: "删除", style: "destructive", onPress: () => void removeSession(session) },
    ]);
  };

  const beginEditMessage = (message: ChatMessage) => {
    if (sending || message.role !== "user") return;
    setError(null);
    setRetryRequest(null);
    setEditingMessageId(message.id);
    setInput(message.content);
    requestAnimationFrame(() => composerRef.current?.focus());
  };

  const cancelMessageEdit = () => {
    setEditingMessageId(null);
    setInput("");
  };

  const askUser = useCallback((request: AgentClarificationRequest) => new Promise<AgentClarificationResponse>((resolve) => {
    questionResolverRef.current?.({ answers: [], cancelled: true });
    questionResolverRef.current = resolve;
    setPendingQuestion(request);
  }), []);

  const finishQuestion = (response: AgentClarificationResponse) => {
    const resolver = questionResolverRef.current;
    questionResolverRef.current = null;
    setPendingQuestion(null);
    resolver?.(response);
  };

  const stopSending = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    cancelPendingQuestion();
  }, [cancelPendingQuestion]);

  const send = async (retry: RetryRequest | null = null) => {
    const content = retry?.userMessage.content ?? input.trim();
    const editTarget = !retry && editingMessageId
      ? messages.find((message) => message.id === editingMessageId && message.role === "user") ?? null
      : null;
    if (!project || !activeSession || !content || sending) return;
    if (retry && (retry.sessionId !== activeSession.id || !messages.some((message) => message.id === retry.userMessage.id))) {
      setRetryRequest(null);
      setError("重试消息已不在当前对话中，请重新发送");
      return;
    }
    const sessionId = activeSession.id;
    const requestId = sendRequestRef.current + 1;
    sendRequestRef.current = requestId;
    const isCurrentRequest = () => sendRequestRef.current === requestId;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setSending(true);
    setError(null);
    setInput("");
    setLiveTrace(null);
    setLiveText("");
    let userMessage = retry?.userMessage ?? null;
    let nextHistory = retry?.history ?? [];
    let userMessageSaved = Boolean(userMessage);
    let workingSession = activeSession;
    let latestTrace: AgentRunTrace | null = null;
    let runSelection: ModelSelection | null = selection;
    try {
      // 当前选中的模型优先。失败消息里记录的 modelId 只作兜底，
      // 否则用户换了可用模型后点重试仍会打回那个出错的旧模型。
      runSelection = selection
        ?? (retry?.modelId ? await resolveSelection(retry.modelId, models, providers) : null);
      if (!runSelection) throw new Error("请先配置可用模型");
      if (retry?.sourceMessageId) {
        await deleteMessagesFrom(sessionId, retry.sourceMessageId);
        if (!isCurrentRequest()) return;
        setMessages((current) => {
          const sourceIndex = current.findIndex((message) => message.id === retry.sourceMessageId);
          return sourceIndex < 0 ? current : current.slice(0, sourceIndex);
        });
      }
      if (!retry) {
        let baseHistory = messages;
        if (editTarget) {
          const editIndex = messages.findIndex((message) => message.id === editTarget.id);
          if (editIndex < 0) throw new Error("要编辑的消息不存在");
          const replacement = await replaceUserMessageBranch(sessionId, editTarget.id, content);
          userMessage = replacement.message;
          userMessageSaved = true;
          baseHistory = messages.slice(0, editIndex);
          nextHistory = [...baseHistory, userMessage];
          workingSession = replacement.session;
          setEditingMessageId(null);
        } else {
          userMessage = await addMessage(sessionId, "user", content);
          userMessageSaved = true;
          nextHistory = [...baseHistory, userMessage];
          workingSession = {
            ...workingSession,
            title: workingSession.title === "新对话" ? generatedSessionTitle(content) : workingSession.title,
            updatedAt: userMessage.createdAt,
          };
        }
        if (!isCurrentRequest()) return;
        setMessages(nextHistory);
        scrollToBottom(false);
        setActiveSession(workingSession);
        setSessions((current) => [workingSession, ...current.filter((session) => session.id !== workingSession.id)]);
      }
      if (!userMessage) throw new Error("消息准备失败，请重试");
      // 闭包里 TS 不再保留上面的非空收窄，这里固定成本次运行的快照。
      const activeUserMessage = userMessage;
      const activeSelection = runSelection;
      const runRetryContext = {
        userMessageId: activeUserMessage.id,
        modelId: activeSelection.model.id,
        agentId: retry?.agentId ?? activeAgentId,
      };
      // 执行中的进度先落一条占位 assistant 消息：断连或 App 被杀后，
      // 这条记录仍能告诉用户"哪些写操作已经执行、哪些结果未知"。
      const progressMessage = await addMessage(sessionId, "assistant", "正在执行…", {
        taskStatus: "running",
        retryContext: runRetryContext,
      });
      progressMessageRef.current = progressMessage;
      let lastPersistedAt = 0;
      let persistChain: Promise<void> = Promise.resolve();
      const persistTrace = (trace: AgentRunTrace, force = false) => {
        // 工具事件可能很密，节流写库；工具状态变化（开始/结束）强制落盘。
        // 串行排队落盘，避免前一次写库还没结束又并发发起下一次，和写入工具的独占事务争锁。
        const now = Date.now();
        const touchedToolState = trace.events.some((event) => event.status === "running" || event.status === "error")
          || trace.status === "error";
        if (!force && !touchedToolState && now - lastPersistedAt < 1_500) return;
        lastPersistedAt = now;
        const snapshot = {
          agentTrace: trace,
          taskStatus: trace.status === "error" ? ("failed" as const) : ("running" as const),
          retryContext: runRetryContext,
        };
        persistChain = persistChain
          .then(() => updateMessageMetadata(progressMessage.id, snapshot))
          .catch(() => undefined);
      };
      // 重试时把上一轮已完成的写操作作为一条 assistant 消息接在用户消息之后，
      // 让模型知道"这些已经做过"，避免重复创建章节或重复改设定。
      const agentHistory = retry?.executionRecord
        ? [...nextHistory, {
          id: `execution-record-${progressMessage.id}`,
          projectId: progressMessage.projectId,
          sessionId: progressMessage.sessionId,
          role: "assistant" as const,
          content: retry.executionRecord,
          metadata: null,
          createdAt: new Date().toISOString(),
        }]
        : nextHistory;
      const response = await runAgent({
        project,
        selection: runSelection,
        history: agentHistory,
        agentId: retry?.agentId ?? activeAgentId,
        sessionId,
        approveTool: requestToolApproval,
        askUser,
        signal: controller.signal,
        onTextDelta: (delta) => {
          if (!isCurrentRequest()) return;
          setLiveText((current) => delta ? current + delta : "");
          if (atBottomRef.current) scrollToBottom(false);
        },
        onTrace: (trace) => {
          latestTrace = trace;
          setLiveTrace(trace);
          persistTrace(trace);
          if (atBottomRef.current) scrollToBottom(false);
        },
      });
      // 任务正常结束：用最终结果覆盖占位消息，避免留下两条助手消息。
      const completedMetadata = {
        agentTrace: response.trace,
        taskStatus: "completed" as const,
        ...(response.turnMemory ? { turnMemory: response.turnMemory } : {}),
        retryContext: runRetryContext,
      };
      await updateMessageMetadata(progressMessage.id, completedMetadata);
      await updateMessageContent(progressMessage.id, response.content);
      const assistantMessage = { ...progressMessage, content: response.content, metadata: completedMetadata };
      if (!isCurrentRequest()) return;
      setMessages((current) => {
        if (!retry) return [...current, assistantMessage];
        const sourceIndex = current.findIndex((message) => message.id === retry.sourceMessageId);
        return sourceIndex < 0 ? [...current, assistantMessage] : [...current.slice(0, sourceIndex), assistantMessage];
      });
      setRetryRequest(null);
      setLiveTrace(null);
      setLiveText("");
      refreshData();
      if (atBottomRef.current) scrollToBottom(false);
    } catch (sendError) {
      const friendlyError = humanizeAgentError(sendError);
      if (isCurrentRequest()) setError(friendlyError.message);
      const failedTrace = sendError instanceof AgentRunError ? sendError.trace : latestTrace;
      const retryModelId = runSelection?.model.id ?? retry?.modelId ?? activeSession.modelId ?? "";
      if (userMessageSaved && userMessage) {
        try {
          const failureMetadata = {
            agentTrace: failedTrace ?? undefined,
            taskStatus: "failed" as const,
            errorMessage: friendlyError.message,
            errorDetail: friendlyError.detail,
            priorExecutionRecord: retry?.executionRecord ?? undefined,
            retryContext: { userMessageId: userMessage.id, modelId: retryModelId, agentId: retry?.agentId ?? activeAgentId },
          };
          const failureContent = "任务未完成：" + friendlyError.message;
          // 优先复用执行前落下的占位消息，避免同一轮留下两条助手消息。
          let failedMessage: ChatMessage;
          if (progressMessageRef.current) {
            await updateMessageContent(progressMessageRef.current.id, failureContent);
            await updateMessageMetadata(progressMessageRef.current.id, failureMetadata);
            failedMessage = { ...progressMessageRef.current, content: failureContent, metadata: failureMetadata };
          } else {
            failedMessage = await addMessage(sessionId, "assistant", failureContent, failureMetadata);
          }
          if (isCurrentRequest()) {
            setMessages((current) => current.some((item) => item.id === failedMessage.id)
              ? current.map((item) => item.id === failedMessage.id ? failedMessage : item)
              : [...current, failedMessage]);
            if (atBottomRef.current) scrollToBottom(false);
            setRetryRequest({ sessionId, userMessage, history: nextHistory, sourceMessageId: failedMessage.id, modelId: retryModelId, agentId: retry?.agentId ?? activeAgentId });
            refreshData();
          }
        } catch {
          if (isCurrentRequest()) setRetryRequest({ sessionId, userMessage, history: nextHistory, sourceMessageId: retry?.sourceMessageId ?? "", modelId: retryModelId, agentId: retry?.agentId ?? activeAgentId });
        }
      }
      if (isCurrentRequest()) {
        setLiveTrace(null);
        setLiveText("");
        setInput(content);
      }
    } finally {
      if (abortControllerRef.current === controller) abortControllerRef.current = null;
      if (isCurrentRequest()) setSending(false);
    }
  };
  if (!projectId) return <Screen><Header title="助手" /><EmptyState title="请先从书架选择一部作品" /></Screen>;
  if (loading) return <Screen><Header title="助手" subtitle="正在打开对话…" /><View style={styles.loading}><ActivityIndicator color={colors.primary} /></View></Screen>;

  return (
    <Screen>
      <Header
        title="助手"
        subtitle={`${project?.title ?? "当前作品"} · ${activeAgentName}`}
        action={(
          <>
            <IconButton label="新建对话" name="add" disabled={sending} onPress={() => void newSession()} />
            <IconButton label="管理对话" name="chatbubbles-outline" disabled={sending} onPress={() => setSessionPickerVisible(true)} />
          </>
        )}
      />
      <View style={styles.contextBar}>
        <Pressable accessibilityRole="button" accessibilityLabel="切换对话" disabled={sending} onPress={() => setSessionPickerVisible(true)} style={styles.chip}>
          <Ionicons name="chatbubble-ellipses-outline" size={16} color={colors.textMuted} />
          <Text style={styles.chipText} numberOfLines={1}>{activeSession?.title ?? "新对话"}</Text>
          <Ionicons name="chevron-down" size={14} color={colors.textMuted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`切换助手模型，当前 ${selection?.model.name ?? "未选择"}`}
          disabled={!models.length || sending}
          onPress={() => setModelPickerVisible(true)}
          style={[styles.chip, styles.chipFixed]}
        >
          <Ionicons name="hardware-chip-outline" size={16} color={selection ? colors.primary : colors.textMuted} />
          <Text style={[styles.chipText, styles.chipTextFixed, !selection && styles.mutedText]} numberOfLines={1}>
            {selection?.model.name ?? "选择模型"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`切换创作文风，当前 ${activeStyleProfile ? styleProfileLabel(activeStyleProfile) : "不使用创作文风"}`}
          disabled={sending || updatingStyle}
          onPress={() => setStylePickerVisible(true)}
          style={[styles.chip, styles.chipCompact]}
        >
          {updatingStyle ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Ionicons name="color-wand-outline" size={16} color={activeStyleProfile ? colors.primary : colors.textMuted} />
          )}
          <Text style={[styles.chipText, activeStyleProfile ? styles.chipTextActive : styles.mutedText]} numberOfLines={1}>
            {activeStyleProfile ? "文风" : "无文风"}
          </Text>
        </Pressable>
      </View>
      <AssistantKeyboardArea>
        <View style={styles.flex}>
          <FlatList
            // 切换对话时整体重建：不同对话的消息数量差异很大，不重建的话旧的滚动偏移
            // 会落到新对话的中间位置。
            key={activeSession?.id ?? "assistant-empty-session"}
            ref={listRef}
            inverted
            style={styles.flex}
            data={reversedMessages}
            keyExtractor={(item) => item.id}
            contentContainerStyle={messages.length ? styles.messages : styles.emptyMessages}
            onScroll={handleListScroll}
            scrollEventThrottle={16}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            // 倒序列表里 Header 渲染在视觉上的"最下方"，也就是最后一条消息之后。
            ListHeaderComponent={liveTrace ? (
              <View style={styles.liveTrace}>
                <AgentTraceView trace={liveTrace} defaultExpanded />
                {liveText ? <Text selectable style={styles.liveText}>{liveText}</Text> : null}
              </View>
            ) : null}
            // FlatList 将反转样式注入空态根元素；EmptyState 不接收 style，必须由原生 View 承接。
            ListEmptyComponent={(
              <View style={styles.emptyContent}>
                {models.length ? (
                  <EmptyState title="告诉助手你想续写、修改或检索什么" />
                ) : (
                  <EmptyState title="请先配置供应商并添加模型" action={<Button label="打开模型设置" onPress={() => navigation.navigate("Settings")} />} />
                )}
              </View>
            )}
            renderItem={({ item }) => {
              const messageRetry = retryRequestForMessage(item, messages, activeSession, selection, activeAgentId);
              const failed = item.role === "assistant" && (item.metadata?.taskStatus === "failed" || item.metadata?.agentTrace?.status === "error");
              if (item.role === "user") {
                return (
                  <View style={styles.userMessage}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="编辑这条消息"
                      disabled={sending}
                      onPress={() => beginEditMessage(item)}
                      style={({ pressed }) => [styles.userBubble, pressed && styles.pressed]}
                    >
                      <Text selectable style={styles.userBubbleText}>{item.content}</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel="编辑这条消息" disabled={sending} onPress={() => beginEditMessage(item)} hitSlop={6} style={styles.messageEditButton}>
                      <Ionicons name="create-outline" size={14} color={colors.textMuted} />
                      <Text style={styles.messageEditText}>编辑</Text>
                    </Pressable>
                  </View>
                );
              }
              const record = failed ? summarizeExecutionRecord(item.metadata?.agentTrace) : null;
              return (
                <View style={styles.assistantMessage}>
                  {item.metadata?.agentTrace ? (
                    <AgentTraceView
                      trace={item.metadata.agentTrace}
                      onRetry={failed && messageRetry ? () => void send(messageRetry) : undefined}
                      retryDisabled={sending}
                    />
                  ) : null}
                  {failed && !item.metadata?.agentTrace ? (
                    <Card style={styles.failureCard}>
                      <View style={styles.failureRow}>
                        <View style={styles.failureIcon}><Ionicons name="alert-circle" size={18} color={colors.danger} /></View>
                        <View style={styles.failureCopy}>
                          <Text style={styles.failureTitle}>执行失败</Text>
                          <Text style={styles.failureText}>点“重试”会接着之前的进度继续</Text>
                        </View>
                        {messageRetry ? (
                          <Button label="重试" size="small" variant="secondary" onPress={() => void send(messageRetry)} disabled={sending} />
                        ) : null}
                      </View>
                    </Card>
                  ) : null}
                  {/* 重试前先让用户知道会带回哪些步骤：已完成的不会重做，结果未知的会先核对。 */}
                  {record && (record.completed.length || record.unfinished.length) ? (
                    <Text style={styles.executionRecordHint}>
                      {`已保留 ${record.completed.length} 个已完成步骤，重试时会带给助手，不会重复执行`}
                      {record.unfinished.length
                        ? `；另有 ${record.unfinished.length} 个步骤未完成${record.hasUnknownOutcome ? "（可能已写入，重试会先核对）" : ""}`
                        : ""}
                      。
                    </Text>
                  ) : null}
                  {/* 助手回复按 Markdown 渲染；用户消息保持纯文本，避免把 "1. " 这类输入擅自变成列表。 */}
                  {item.content.trim() ? <MarkdownView content={item.content} /> : <Text selectable style={styles.messageText}>{item.content}</Text>}
                  {failed && item.metadata?.errorDetail ? <ErrorDetails detail={item.metadata.errorDetail} /> : null}
                  {messageRetry ? (
                    <MessageActionBar content={item.content} onRetry={() => void send(messageRetry)} retryDisabled={sending} />
                  ) : null}
                </View>
              );
            }}
          />
          {showJumpToBottom ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="回到最新消息"
              onPress={() => scrollToBottom(true)}
              style={({ pressed }) => [styles.jumpToBottom, pressed && styles.pressed]}
            >
              <Ionicons name="arrow-down" size={22} color={colors.primary} />
            </Pressable>
          ) : null}
        </View>
        {error ? <View style={styles.errorWrap}><ErrorNotice message={error} onRetry={retryRequest ? () => void send(retryRequest) : () => void load()} /></View> : null}
        <View style={styles.composer}>
          {plan.length ? (
            <Pressable accessibilityRole="button" onPress={() => setPlanExpanded((value) => !value)} style={styles.planBar}>
              <View style={styles.planHeader}>
                <Ionicons name="list-outline" size={16} color={colors.primary} />
                <Text style={styles.planTitle} numberOfLines={1}>
                  任务计划 · {planProgress(plan)}
                  {planExpanded ? "" : `　${plan.find((todo) => todo.status === "in_progress")?.content ?? ""}`}
                </Text>
                <Ionicons name={planExpanded ? "chevron-down" : "chevron-up"} size={16} color={colors.textMuted} />
              </View>
              {planExpanded ? plan.map((todo, index) => (
                <View key={`${index}-${todo.content}`} style={styles.planRow}>
                  <Ionicons
                    name={todo.status === "completed" ? "checkmark-circle" : todo.status === "in_progress" ? "play-circle" : "ellipse-outline"}
                    size={16}
                    color={todo.status === "pending" ? colors.textMuted : colors.primary}
                  />
                  <Text style={[styles.planText, todo.status === "completed" && styles.planTextDone]}>{todo.content}</Text>
                </View>
              )) : null}
            </Pressable>
          ) : null}
          {attachments.length ? (
            <View style={styles.attachmentList}>
              {attachments.map((attachment) => (
                <Pressable
                  key={attachment.id}
                  accessibilityRole="button"
                  accessibilityLabel={`移除附件 ${attachment.fileName}`}
                  onPress={() => removeAttachment(attachment)}
                  style={styles.attachmentChip}
                >
                  <Ionicons name="document-text-outline" size={15} color={colors.primary} />
                  <Text style={styles.attachmentName} numberOfLines={1}>{attachment.fileName}</Text>
                  <Ionicons name="close" size={14} color={colors.textMuted} />
                </Pressable>
              ))}
            </View>
          ) : null}
          {editingMessageId ? (
            <View style={styles.editingBanner}>
              <View style={styles.editingCopy}>
                <Ionicons name="create-outline" size={16} color={colors.primary} />
                <Text style={styles.editingText}>正在编辑之前的发言，发送后会从这条消息重新开始</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="取消编辑" onPress={cancelMessageEdit} hitSlop={6} style={styles.iconButton}>
                <Ionicons name="close-circle" size={20} color={colors.textMuted} />
              </Pressable>
            </View>
          ) : null}
          <View style={styles.composerRow}>
            <View style={styles.composerField}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="添加附件"
                disabled={sending || attaching || !activeSessionId}
                onPress={() => void addAttachment()}
                style={styles.attachButton}
              >
                {attaching
                  ? <ActivityIndicator size="small" color={colors.primary} />
                  : <Ionicons name="add-circle-outline" size={26} color={colors.textMuted} />}
              </Pressable>
              <TextInput
                ref={composerRef}
                value={input}
                onChangeText={setInput}
                style={styles.composerInput}
                placeholder={editingMessageId ? "修改后重新发送" : "输入创作任务"}
                placeholderTextColor={colors.textMuted}
                selectionColor={colors.primary}
                cursorColor={colors.primary}
                editable={!sending}
                multiline
                maxLength={12000}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={sending ? "停止生成" : editingMessageId ? "重发编辑后的消息" : "发送"}
              disabled={sending ? false : !selection || !input.trim()}
              onPress={() => {
                if (sending) stopSending();
                else void send(retryRequest && input.trim() === retryRequest.userMessage.content ? retryRequest : null);
              }}
              style={({ pressed }) => [
                styles.sendButton,
                sending && styles.stopButton,
                (pressed || (!sending && (!selection || !input.trim()))) && styles.sendDisabled,
              ]}
            >
              {sending ? <Ionicons name="stop" size={20} color={colors.onPrimary} /> : <Ionicons name="arrow-up" size={22} color={colors.onPrimary} />}
            </Pressable>
          </View>
        </View>
      </AssistantKeyboardArea>

      <Modal visible={sessionPickerVisible} transparent animationType="slide" onRequestClose={() => setSessionPickerVisible(false)}>
        <SheetBackdrop onPress={() => setSessionPickerVisible(false)}>
          <Sheet style={styles.sheet}>
            <SheetHeader
              title={project?.title ?? "当前作品"}
              subtitle={`${sessions.length} 个对话 · 助手数据按作品隔离`}
              actions={(
                <>
                  <IconButton label="新建对话" name="add" onPress={() => void newSession()} />
                  <IconButton label="关闭对话列表" name="close" tint="muted" onPress={() => setSessionPickerVisible(false)} />
                </>
              )}
            />
            <FlatList
              data={sessions}
              keyExtractor={(item) => item.id}
              style={styles.sheetListScroll}
              contentContainerStyle={styles.sheetList}
              renderItem={({ item }) => {
                const sessionModelId = item.modelId ?? defaultModelId;
                const sessionModel = models.find((model) => model.id === sessionModelId);
                const selected = item.id === activeSession?.id;
                return (
                  <View style={styles.sheetRowWrap}>
                    <Pressable onPress={() => void switchSession(item)} style={({ pressed }) => [styles.sheetRow, pressed && styles.pressed]}>
                      <View style={styles.sheetRowText}>
                        <Text style={[styles.sheetRowTitle, selected && styles.sheetRowTitleActive]} numberOfLines={1}>{item.title}</Text>
                        <Text style={styles.sheetRowMeta} numberOfLines={1}>{sessionModel?.name ?? "未选择模型"} · {formatSessionTime(item.updatedAt)}</Text>
                      </View>
                      {selected ? <Ionicons name="checkmark-circle" size={22} color={colors.primary} /> : null}
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={`删除对话 ${item.title}`} onPress={() => confirmDeleteSession(item)} hitSlop={8} style={styles.sheetRowAction}>
                      <Ionicons name="trash-outline" size={18} color={colors.textMuted} />
                    </Pressable>
                  </View>
                );
              }}
            />
          </Sheet>
        </SheetBackdrop>
      </Modal>

      <Modal visible={modelPickerVisible} transparent animationType="slide" onRequestClose={() => setModelPickerVisible(false)}>
        <SheetBackdrop onPress={() => setModelPickerVisible(false)}>
          <Sheet style={styles.sheet}>
            <SheetHeader
              title="选择模型"
              subtitle="只用于当前对话，不影响其它对话和默认模型"
              actions={<IconButton label="关闭模型列表" name="close" tint="muted" onPress={() => setModelPickerVisible(false)} />}
            />
            <FlatList
              data={models}
              keyExtractor={(item) => item.id}
              style={styles.sheetListScroll}
              contentContainerStyle={styles.sheetList}
              ListHeaderComponent={
                <View style={styles.sheetRowWrap}>
                  <Pressable onPress={() => void chooseModel(null)} style={({ pressed }) => [styles.sheetRow, pressed && styles.pressed]}>
                    <View style={styles.sheetRowText}>
                      <Text style={styles.sheetRowTitle} numberOfLines={1}>跟随主智能体或全局模型</Text>
                      <Text style={styles.sheetRowMeta} numberOfLines={1}>{models.find((model) => model.id === defaultModelId)?.name ?? "尚未设置默认模型"}</Text>
                    </View>
                    {activeSession?.modelId === null ? <Ionicons name="checkmark-circle" size={22} color={colors.primary} /> : null}
                  </Pressable>
                </View>
              }
              renderItem={({ item }) => {
                const selected = activeSession?.modelId === item.id;
                const provider = providerById.get(item.providerId);
                return (
                  <View style={styles.sheetRowWrap}>
                    <Pressable onPress={() => void chooseModel(item.id)} style={({ pressed }) => [styles.sheetRow, pressed && styles.pressed]}>
                      <View style={styles.sheetRowText}>
                        <Text style={[styles.sheetRowTitle, selected && styles.sheetRowTitleActive]} numberOfLines={1}>{item.name}</Text>
                        <Text style={styles.sheetRowMeta} numberOfLines={1}>{provider?.name ?? "未知供应商"} · {item.modelId}</Text>
                      </View>
                      {selected ? <Ionicons name="checkmark-circle" size={22} color={colors.primary} /> : null}
                    </Pressable>
                  </View>
                );
              }}
            />
          </Sheet>
        </SheetBackdrop>
      </Modal>
      <StyleProfilePickerSheet
        visible={stylePickerVisible}
        subtitle={project?.title ?? "当前作品"}
        options={styleOptions}
        activeProfileId={activeStyleProfile?.id ?? null}
        onSelect={(profile) => void chooseStyle(profile)}
        onClose={() => setStylePickerVisible(false)}
      />
      <AgentQuestionSheet
        request={pendingQuestion}
        onSubmit={(answers) => finishQuestion({ answers, cancelled: false })}
        onCancel={() => finishQuestion({ answers: [], cancelled: true })}
      />
    </Screen>
  );
}

const styles = themedStyles((colors) => StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.6 },
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  mutedText: { color: colors.textMuted },
  iconButton: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  // 顶部的三个胶囊：当前对话 / 当前模型 / 创作文风。合并在一行里，不再堆三条横栏。
  contextBar: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
  chip: {
    flex: 1,
    minWidth: 0,
    minHeight: 38,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipFixed: { flex: 0, maxWidth: "42%" },
  chipCompact: { flex: 0, paddingRight: spacing.md },
  chipText: { flexShrink: 1, minWidth: 0, color: colors.text, fontSize: 13, fontWeight: "600" },
  chipTextFixed: { color: colors.primary },
  chipTextActive: { color: colors.primary },
  messages: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.md },
  liveTrace: { marginTop: spacing.md },
  liveText: { color: colors.text, marginTop: spacing.sm },
  emptyMessages: { flexGrow: 1 },
  emptyContent: { flex: 1 },
  jumpToBottom: {
    position: "absolute",
    right: spacing.lg,
    bottom: spacing.md,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    elevation: 4,
    shadowColor: colors.shadow,
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  userMessage: { alignItems: "flex-end", gap: spacing.xs },
  userBubble: { maxWidth: "86%", paddingHorizontal: spacing.lg - 2, paddingVertical: spacing.md - 2, borderRadius: 20, borderBottomRightRadius: 6, backgroundColor: colors.primary },
  userBubbleText: { color: colors.onPrimary, fontSize: 16, lineHeight: 23 },
  messageEditButton: { minHeight: 32, flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: spacing.sm },
  messageEditText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  assistantMessage: { alignSelf: "stretch", gap: spacing.sm },
  messageText: { color: colors.text, fontSize: 16, lineHeight: 24 },
  failureCard: { marginTop: spacing.xs },
  failureRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md },
  failureIcon: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: colors.dangerSoft },
  failureCopy: { flex: 1, minWidth: 0, gap: 2 },
  failureTitle: { color: colors.danger, fontSize: 14, fontWeight: "700" },
  failureText: { color: colors.textMuted, fontSize: 12 },
  executionRecordHint: { color: colors.textMuted, fontSize: 12, lineHeight: 17, paddingHorizontal: spacing.xs },
  errorDetails: { borderRadius: radius.md, backgroundColor: colors.surfaceMuted, paddingHorizontal: spacing.md },
  errorDetailsToggle: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  errorDetailsLabel: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  errorDetailsText: { color: colors.textMuted, fontSize: 12, lineHeight: 17, paddingBottom: spacing.md },
  // 输入区：圆角胶囊里放附件按钮和多行输入，右侧是圆形发送键（iOS 备忘录式）。
  errorWrap: { paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  composer: { gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.background },
  composerRow: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  composerField: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "flex-end", borderRadius: 22, backgroundColor: colors.surfaceMuted },
  composerInput: { flex: 1, maxHeight: 120, minHeight: 44, paddingTop: 11, paddingBottom: 11, paddingRight: spacing.md, fontSize: 16, color: colors.text },
  attachButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  editingBanner: { flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.sm },
  editingCopy: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  editingText: { flex: 1, color: colors.primary, fontSize: 12 },
  planBar: { gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surface },
  planHeader: { minHeight: 28, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  planTitle: { flex: 1, minWidth: 0, color: colors.text, fontSize: 13, fontWeight: "600" },
  planRow: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm, paddingVertical: 3 },
  planText: { flex: 1, color: colors.text, fontSize: 13, lineHeight: 19 },
  planTextDone: { color: colors.textMuted, textDecorationLine: "line-through" },
  attachmentList: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  attachmentChip: { maxWidth: "100%", minHeight: 32, flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.md, borderRadius: 16, backgroundColor: colors.surface },
  attachmentName: { flexShrink: 1, color: colors.text, fontSize: 12 },
  sendButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary },
  stopButton: { backgroundColor: colors.danger },
  sendDisabled: { opacity: 0.4 },
  // 父层只有 maxHeight，ScrollView/FlatList 默认不收缩会把超出部分顶出可视区且滚不动，必须允许它收缩。
  sheet: { maxHeight: "80%", paddingBottom: spacing.lg },
  sheetListScroll: { flexShrink: 1, paddingHorizontal: spacing.md },
  sheetList: { gap: spacing.sm, paddingBottom: spacing.sm },
  sheetRowWrap: { flexDirection: "row", alignItems: "center", borderRadius: radius.lg, backgroundColor: colors.surfaceMuted },
  sheetRow: { flex: 1, minWidth: 0, minHeight: 60, flexDirection: "row", alignItems: "center", gap: spacing.md, paddingLeft: spacing.lg },
  sheetRowText: { flex: 1, minWidth: 0 },
  sheetRowTitle: { color: colors.text, fontSize: 15, fontWeight: "600" },
  sheetRowTitleActive: { color: colors.primary },
  sheetRowMeta: { marginTop: 3, color: colors.textMuted, fontSize: 12 },
  sheetRowAction: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
}));
