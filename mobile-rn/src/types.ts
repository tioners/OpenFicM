export type ProviderType = "openai-compatible" | "google-genai" | "anthropic" | "chatgpt_subscription";

/** OpenAI 风格供应商的接口：chat/completions 是沿用接口，responses 是新的 Responses API。 */
export type OpenAiApiMode = "chat-completions" | "responses";

export interface Project {
  id: string;
  title: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface Volume {
  id: string;
  projectId: string;
  title: string;
  orderIndex: number;
}

export interface Chapter {
  id: string;
  projectId: string;
  volumeId: string;
  title: string;
  content: string;
  orderIndex: number;
  updatedAt: string;
}

/** 笔记的归属层级：两个外键都为空是整书，只有卷是卷级，有章是章级。 */
export type NoteScope = "project" | "volume" | "chapter";

export interface Note {
  id: string;
  projectId: string;
  volumeId: string | null;
  chapterId: string | null;
  /** 可选的分类；与整书/卷/章的归属层级互相独立。 */
  categoryId: string | null;
  title: string;
  content: string;
  orderIndex: number;
  createdAt: string;
  updatedAt: string;
}

export interface NoteCategory {
  id: string;
  projectId: string;
  title: string;
  orderIndex: number;
}

export type SearchProviderType = "tavily" | "zhipu" | "brave" | "serper" | "jina" | "exa" | "searxng";

/** 联网搜索服务：和模型供应商一样由用户自行添加，Key 存 SecureStore。 */
export interface SearchProvider {
  id: string;
  name: string;
  type: SearchProviderType;
  baseUrl: string;
  apiKeyRef: string;
  createdAt: string;
}

export type ChatAttachmentFormat = "txt" | "markdown" | "docx" | "epub";

/** 会话附件的元信息；正文只在读取工具里按需取出。 */
export interface ChatAttachment {
  id: string;
  projectId: string;
  sessionId: string;
  fileName: string;
  format: ChatAttachmentFormat;
  sizeBytes: number;
  characterCount: number;
  createdAt: string;
}

export interface CharacterRelationship {
  id: string;
  projectId: string;
  sourceCharacterId: string;
  targetCharacterId: string;
  name: string;
  description: string;
  updatedAt: string;
}

export type PlanTodoStatus = "pending" | "in_progress" | "completed";
export type PlanTodoPriority = "low" | "medium" | "high";

export interface PlanTodo {
  content: string;
  status: PlanTodoStatus;
  priority: PlanTodoPriority;
}

export type StyleSourceFormat = "txt" | "markdown" | "epub";

export interface StyleSource {
  id: string;
  title: string;
  fileName: string;
  format: StyleSourceFormat;
  fileUri: string;
  sizeBytes: number;
  contentHash: string;
  characterCount: number;
  createdAt: string;
  updatedAt: string;
}

export type StyleProfileKind = "reference" | "author";

export interface StyleProfile {
  id: string;
  seriesId: string;
  projectId: string | null;
  sourceId: string | null;
  kind: StyleProfileKind;
  name: string;
  version: number;
  guide: string;
  createdAt: string;
  updatedAt: string;
}

export type ChapterDraftStatus = "generated" | "revised" | "evolved";

export interface ChapterDraftSnapshot {
  id: string;
  projectId: string;
  chapterId: string;
  styleProfileId: string | null;
  aiDraft: string;
  authorRevision: string | null;
  status: ChapterDraftStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Provider {
  id: string;
  name: string;
  type: ProviderType;
  baseUrl: string;
  apiMode: OpenAiApiMode;
  apiKeyRef: string;
  createdAt: string;
  /** 已配置的自定义请求头名称（值只保存在 SecureStore，不随 Provider 对象回传）。 */
  customHeaderNames?: string[];
}

export interface Model {
  id: string;
  providerId: string;
  name: string;
  modelId: string;
  temperature: number;
  maxTokens: number;
}

export interface ChatSession {
  id: string;
  projectId: string;
  title: string;
  modelId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AgentRunStatus = "running" | "completed" | "error";
export type AgentTraceEventStatus = "running" | "waiting" | "completed" | "error";
export type AgentTraceEventKind = "agent" | "tool" | "skill" | "question" | "consistency";

export interface AgentTraceEvent {
  id: string;
  kind: AgentTraceEventKind;
  status: AgentTraceEventStatus;
  title: string;
  agentName: string;
  toolName?: string;
  detail?: string;
  input?: string;
  output?: string;
  startedAt: string;
  completedAt?: string;
}

export interface AgentRunTrace {
  version: 1;
  id: string;
  status: AgentRunStatus;
  primaryAgentId: string;
  primaryAgentName: string;
  collaborationRequired: boolean;
  startedAt: string;
  completedAt?: string;
  events: AgentTraceEvent[];
}

export interface AgentClarificationOption {
  label: string;
  description?: string;
}

export interface AgentClarificationQuestion {
  title: string;
  description?: string;
  options: AgentClarificationOption[];
}

export interface AgentClarificationAnswer {
  question: string;
  answer: string;
}

export interface AgentClarificationRequest {
  id: string;
  agentName: string;
  questions: AgentClarificationQuestion[];
}

export interface AgentClarificationResponse {
  answers: AgentClarificationAnswer[];
  cancelled: boolean;
}

export interface ActivatedSkillMemory {
  id: string;
  name: string;
}

export interface ToolDigestEntry {
  tool: string;
  kind: "read" | "write" | "delegate";
  target?: string;
  targetId?: string;
  digest: string;
}

export interface TurnToolMemory {
  version: 1;
  activatedSkills: ActivatedSkillMemory[];
  entries: ToolDigestEntry[];
}

export interface ChatMessageMetadata {
  agentTrace?: AgentRunTrace;
  taskStatus?: "running" | "completed" | "failed";
  errorMessage?: string;
  errorDetail?: string;
  /** 连续重试时，前几轮已经攒下的执行记录（避免第二次失败把第一次的进度也丢掉）。 */
  priorExecutionRecord?: string;
  /** 本轮主智能体读取/写入的关键摘要与已激活技能，供后续轮次跨轮复用。 */
  turnMemory?: TurnToolMemory;
  retryContext?: {
    userMessageId: string;
    modelId: string;
    agentId: string | null;
  };
}

export interface ChatMessage {
  id: string;
  projectId: string;
  sessionId: string;
  role: "user" | "assistant" | "system";
  content: string;
  metadata: ChatMessageMetadata | null;
  createdAt: string;
}

export interface Character {
  id: string;
  projectId: string;
  name: string;
  description: string;
  imagePath: string | null;
  isFavorited: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorldInfo {
  id: string;
  projectId: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorldInfoEntry {
  id: string;
  worldInfoId: string;
  uid: number;
  name: string;
  order: number;
  content: string;
  tokenCount: number;
  isEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export type IndexSourceType = "chapter" | "character" | "world-entry";

export interface LocalSearchResult {
  id: string;
  sourceType: IndexSourceType;
  sourceId: string;
  title: string;
  content: string;
  score: number;
  rerankScore?: number;
}

export interface ModelSelection {
  provider: Provider;
  model: Model;
  apiKey: string;
}
