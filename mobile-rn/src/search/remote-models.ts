/**
 * 云端嵌入 / 重排序模型 API 适配器。
 *
 * 目前云运营商常见的接入方式可以归为几类协议，这里按协议适配而不是按厂商写死：
 * - 嵌入 openai：POST {base}/embeddings，Bearer 鉴权。OpenAI、硅基流动、阿里云百炼
 *   （compatible-mode）、火山方舟、智谱、百度千帆、Jina、Voyage、Mistral、NVIDIA 等
 *   都提供这套 OpenAI 兼容接口。
 * - 嵌入 cohere：POST {base}/embed，texts + input_type。兼容 v1 的数组响应和 v2 的
 *   embeddings.float 响应。
 * - 嵌入 gemini：POST {base}/models/{model}:batchEmbedContents，x-goog-api-key 鉴权，
 *   查询 / 文档分别使用 RETRIEVAL_QUERY / RETRIEVAL_DOCUMENT。
 * - 重排 standard：POST {base}/rerank，model + query + documents + top_n。Cohere、Jina、
 *   硅基流动、Together、Fireworks、Infinity、OpenRouter、Azure AI 以及阿里云百炼
 *   compatible-api /reranks 都使用同一套请求形状；响应兼容 results 与 Voyage 的 data。
 * - 重排 voyage：POST {base}/rerank，使用 top_k，响应在 data 数组。
 * - 重排 dashscope：阿里云百炼原生 text-rerank，input.query / input.documents，
 *   响应 output.results。
 * - 重排 nvidia：NVIDIA NIM /v1/retrieval/{model}/reranking，query.text + passages，
 *   响应 rankings[].logit。
 *
 * 需要 AWS SigV4、Google OAuth 等云平台签名鉴权的接口不在这里直接适配，可以经过
 * OpenAI 兼容网关代理后使用。
 */

export type EmbeddingProtocol = "openai" | "cohere" | "gemini";
export type RerankProtocol = "standard" | "voyage" | "dashscope" | "nvidia";
export type EmbeddingPurpose = "query" | "passage";

export interface EmbeddingApiConfig {
  protocol: EmbeddingProtocol;
  baseUrl: string;
  model: string;
  /** 留空表示使用模型默认维度。 */
  dimensions: number | null;
  /** 单次 HTTP 请求最多提交多少条文本，默认 16。 */
  batchSize: number;
}

export interface RerankApiConfig {
  protocol: RerankProtocol;
  baseUrl: string;
  model: string;
}

export const DEFAULT_EMBEDDING_API: EmbeddingApiConfig = {
  protocol: "openai",
  baseUrl: "",
  model: "",
  dimensions: null,
  batchSize: 16,
};

export const DEFAULT_RERANK_API: RerankApiConfig = {
  protocol: "standard",
  baseUrl: "",
  model: "",
};

export const DEFAULT_REMOTE_TIMEOUT_MS = 30_000;

export interface RemoteRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface RemoteRerankResult {
  index: number;
  score: number;
}

export interface RemoteModelPreset<TProtocol extends string> {
  id: string;
  label: string;
  protocol: TProtocol;
  baseUrl: string;
  model: string;
  dimensions?: number | null;
  hint: string;
}

/** 嵌入 API 的常见云运营商模板；选择后仍可自由修改 Base URL、模型和维度。 */
export const EMBEDDING_PRESETS: Array<RemoteModelPreset<EmbeddingProtocol>> = [
  {
    id: "openai",
    label: "OpenAI",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "text-embedding-3-small",
    dimensions: 1536,
    hint: "OpenAI 兼容 /embeddings",
  },
  {
    id: "dashscope",
    label: "阿里云百炼",
    protocol: "openai",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "text-embedding-v4",
    dimensions: 1024,
    hint: "百炼 OpenAI 兼容模式",
  },
  {
    id: "siliconflow",
    label: "硅基流动",
    protocol: "openai",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "BAAI/bge-m3",
    dimensions: null,
    hint: "OpenAI 兼容 /embeddings；bge-m3 固定输出 1024 维，维度请留空",
  },
  {
    id: "zhipu",
    label: "智谱",
    protocol: "openai",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "embedding-3",
    dimensions: 2048,
    hint: "OpenAI 兼容 /embeddings",
  },
  {
    id: "jina",
    label: "Jina AI",
    protocol: "openai",
    baseUrl: "https://api.jina.ai/v1",
    model: "jina-embeddings-v3",
    dimensions: 1024,
    hint: "OpenAI 兼容 /embeddings",
  },
  {
    id: "cohere",
    label: "Cohere",
    protocol: "cohere",
    baseUrl: "https://api.cohere.com/v2",
    model: "embed-multilingual-v3.0",
    dimensions: null,
    hint: "Cohere 原生 /embed；v2 用 embeddings.float 返回",
  },
  {
    id: "gemini",
    label: "Google Gemini",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-embedding-001",
    dimensions: null,
    hint: "Gemini 原生 batchEmbedContents；维度留空使用模型默认值",
  },
  {
    id: "voyage",
    label: "Voyage AI",
    protocol: "openai",
    baseUrl: "https://api.voyageai.com/v1",
    model: "voyage-3",
    dimensions: null,
    hint: "OpenAI 兼容 /embeddings；维度未知时留空使用模型默认值",
  },
  {
    id: "volcengine",
    label: "火山方舟",
    protocol: "openai",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    model: "",
    dimensions: null,
    hint: "填写方舟推理接入点或嵌入模型 ID",
  },
  {
    id: "qianfan",
    label: "百度千帆",
    protocol: "openai",
    baseUrl: "https://qianfan.baidubce.com/v2",
    model: "",
    dimensions: null,
    hint: "填写千帆嵌入模型 ID",
  },
  {
    id: "nvidia",
    label: "NVIDIA NIM",
    protocol: "openai",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    model: "",
    dimensions: null,
    hint: "填写 NIM 嵌入模型 ID",
  },
  {
    id: "custom",
    label: "自定义",
    protocol: "openai",
    baseUrl: "",
    model: "",
    dimensions: null,
    hint: "任意 OpenAI 兼容 /embeddings 端点",
  },
];

/** 重排 API 的常见云运营商模板；选择后仍可自由修改 Base URL 和模型。 */
export const RERANK_PRESETS: Array<RemoteModelPreset<RerankProtocol>> = [
  {
    id: "siliconflow",
    label: "硅基流动",
    protocol: "standard",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "BAAI/bge-reranker-v2-m3",
    hint: "通用 /rerank",
  },
  {
    id: "dashscope",
    label: "阿里云百炼",
    protocol: "standard",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-api/v1/reranks",
    model: "qwen3-rerank",
    hint: "百炼 compatible-api /reranks（已填完整地址）",
  },
  {
    id: "dashscope-native",
    label: "百炼原生",
    protocol: "dashscope",
    baseUrl: "https://dashscope.aliyuncs.com",
    model: "gte-rerank-v2",
    hint: "百炼原生 text-rerank 接口",
  },
  {
    id: "jina",
    label: "Jina AI",
    protocol: "standard",
    baseUrl: "https://api.jina.ai/v1",
    model: "jina-reranker-v2-base-multilingual",
    hint: "通用 /rerank",
  },
  {
    id: "cohere",
    label: "Cohere",
    protocol: "standard",
    baseUrl: "https://api.cohere.com/v2",
    model: "rerank-v3.5",
    hint: "通用 /rerank",
  },
  {
    id: "voyage",
    label: "Voyage AI",
    protocol: "voyage",
    baseUrl: "https://api.voyageai.com/v1",
    model: "rerank-2.5",
    hint: "Voyage /rerank（top_k，响应在 data）",
  },
  {
    id: "together",
    label: "Together AI",
    protocol: "standard",
    baseUrl: "https://api.together.xyz/v1",
    model: "",
    hint: "填写 Together 重排模型 ID",
  },
  {
    id: "fireworks",
    label: "Fireworks",
    protocol: "standard",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    model: "",
    hint: "填写 Fireworks 重排模型 ID",
  },
  {
    id: "zhipu",
    label: "智谱",
    protocol: "standard",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "",
    hint: "填写智谱重排模型 ID（具体以控制台文档为准）",
  },
  {
    id: "qianfan",
    label: "百度千帆",
    protocol: "standard",
    baseUrl: "https://qianfan.baidubce.com/v2",
    model: "",
    hint: "填写千帆重排模型 ID（具体以控制台文档为准）",
  },
  {
    id: "nvidia",
    label: "NVIDIA NIM",
    protocol: "nvidia",
    baseUrl: "https://ai.api.nvidia.com",
    model: "",
    hint: "填写 NIM 重排模型 ID，如 nvidia/llama-3_2-nv-rerankqa-1b-v2",
  },
  {
    id: "custom",
    label: "自定义 /rerank",
    protocol: "standard",
    baseUrl: "",
    model: "",
    hint: "通用 /rerank，或任意 OpenAI 兼容 /reranks 完整地址",
  },
];

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeBaseUrl(value: string): string {
  const normalized = value.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s]+$/i.test(normalized)) {
    throw new Error("API Base URL 无效，需要以 http:// 或 https:// 开头");
  }
  return normalized;
}

/** 拼接接口路径；如果 Base URL 已经是完整接口地址（如百炼的 /reranks），保持原样。 */
function joinEndpoint(baseUrl: string, path: string, completeSuffixes: string[] = [path]): string {
  const base = normalizeBaseUrl(baseUrl);
  if (completeSuffixes.some((suffix) => base.endsWith(suffix))) return base;
  return `${base}${path}`;
}

export function assertEmbeddingApiConfig(config: EmbeddingApiConfig): void {
  normalizeBaseUrl(config.baseUrl);
  if (!config.model.trim()) throw new Error("请先填写云端嵌入模型 ID（设置 → 索引）");
}

export function assertRerankApiConfig(config: RerankApiConfig): void {
  normalizeBaseUrl(config.baseUrl);
  if (!config.model.trim()) throw new Error("请先填写云端重排模型 ID（设置 → 索引）");
}

function bearerHeaders(apiKey: string, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...extra };
  const key = apiKey.trim();
  if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

function errorDetail(value: unknown, raw: string): string {
  if (isRecord(value)) {
    const candidates: unknown[] = [];
    if (isRecord(value.error)) {
      candidates.push(value.error.message, value.error.detail, value.error.code);
    }
    candidates.push(value.message, value.detail, value.error, value.code);
    for (const candidate of candidates) {
      if (typeof candidate === "string" && candidate.trim()) return candidate.trim().slice(0, 400);
    }
  }
  return raw.trim().slice(0, 300);
}

async function postJson(
  url: string,
  label: string,
  headers: Record<string, string>,
  body: unknown,
  options: RemoteRequestOptions,
): Promise<Record<string, any>> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_REMOTE_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      clearTimeout(timer);
      throw new Error("已取消本次请求");
    }
    options.signal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    let parsed: unknown = {};
    let parsedJson = false;
    try {
      parsed = text ? JSON.parse(text) : {};
      parsedJson = true;
    } catch {
      parsedJson = false;
    }
    if (!response.ok) {
      const detail = parsedJson ? errorDetail(parsed, text) : text.trim().slice(0, 300);
      throw new Error(`${label} HTTP ${response.status}${detail ? `：${detail}` : ""}`);
    }
    if (!parsedJson) throw new Error(`${label}返回了无法解析的响应：${text.trim().slice(0, 300)}`);
    if (!isRecord(parsed)) throw new Error(`${label}返回的 JSON 不是对象`);
    return parsed;
  } catch (error) {
    if (timedOut) throw new Error(`${label}请求超时（${Math.round(timeoutMs / 1000)} 秒）`);
    if (options.signal?.aborted) throw new Error("已取消本次请求");
    if (error instanceof TypeError) throw new Error(`无法连接${label}，请检查网络、Base URL 和证书`);
    throw error;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

function validateEmbeddings(values: unknown[], expectedCount: number, dimensions: number | null): number[][] {
  if (values.length !== expectedCount) {
    throw new Error(`嵌入 API 返回了 ${values.length} 条向量，预期 ${expectedCount} 条`);
  }
  if (values.length && !values.every((value) => Array.isArray(value) && value.length > 0
    && value.every((entry) => typeof entry === "number" && Number.isFinite(entry)))) {
    throw new Error("嵌入 API 返回了空向量或无效数值");
  }
  const vectors = values as number[][];
  const size = vectors[0]?.length ?? 0;
  if (vectors.some((vector) => vector.length !== size)) {
    throw new Error("嵌入 API 返回的向量维度不一致");
  }
  if (dimensions && size && size !== dimensions) {
    throw new Error(`嵌入 API 返回的向量维度为 ${size}，与配置的 ${dimensions} 不一致，请检查模型或维度设置`);
  }
  return vectors.map((vector) => [...vector]);
}

function clampBatchSize(value: number): number {
  if (!Number.isInteger(value) || value < 1) return DEFAULT_EMBEDDING_API.batchSize;
  return Math.min(value, 128);
}

async function requestOpenAiEmbedding(
  config: EmbeddingApiConfig,
  apiKey: string,
  texts: string[],
  options: RemoteRequestOptions,
): Promise<unknown[]> {
  const url = joinEndpoint(config.baseUrl, "/embeddings", ["/embeddings"]);
  const body: Record<string, unknown> = { model: config.model.trim(), input: texts };
  if (config.dimensions) body.dimensions = config.dimensions;
  const data = await postJson(url, "嵌入 API", bearerHeaders(apiKey), body, options);
  if (!Array.isArray(data.data)) throw new Error("嵌入 API 响应缺少 data 数组");
  return data.data
    .map((item: unknown, index: number) => ({
      index: isRecord(item) && typeof item.index === "number" ? item.index : index,
      embedding: isRecord(item) ? item.embedding : undefined,
    }))
    .sort((left: { index: number }, right: { index: number }) => left.index - right.index)
    .map((item: { embedding: unknown }) => item.embedding);
}

async function requestCohereEmbedding(
  config: EmbeddingApiConfig,
  apiKey: string,
  texts: string[],
  purpose: EmbeddingPurpose,
  options: RemoteRequestOptions,
): Promise<unknown[]> {
  const url = joinEndpoint(config.baseUrl, "/embed", ["/embed"]);
  const isV2 = /\/v2\/embed(?:[?#]|$)/i.test(url);
  const body: Record<string, unknown> = {
    model: config.model.trim(),
    texts,
    input_type: purpose === "query" ? "search_query" : "search_document",
  };
  if (isV2) body.embedding_types = ["float"];
  if (config.dimensions) body.output_dimension = config.dimensions;
  const data = await postJson(url, "Cohere 嵌入 API", bearerHeaders(apiKey), body, options);
  let embeddings: unknown = data.embeddings;
  if (isRecord(embeddings) && Array.isArray(embeddings.float)) embeddings = embeddings.float;
  if (!Array.isArray(embeddings)) throw new Error("Cohere 嵌入响应缺少 embeddings");
  return embeddings;
}

async function requestGeminiEmbedding(
  config: EmbeddingApiConfig,
  apiKey: string,
  texts: string[],
  purpose: EmbeddingPurpose,
  options: RemoteRequestOptions,
): Promise<unknown[]> {
  const model = config.model.trim().replace(/^models\//, "");
  const url = `${normalizeBaseUrl(config.baseUrl)}/models/${encodeURIComponent(model)}:batchEmbedContents`;
  const body = {
    requests: texts.map((text) => ({
      model: `models/${model}`,
      content: { parts: [{ text }] },
      taskType: purpose === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
      ...(config.dimensions ? { outputDimensionality: config.dimensions } : {}),
    })),
  };
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey.trim()) headers["x-goog-api-key"] = apiKey.trim();
  const data = await postJson(url, "Gemini 嵌入 API", headers, body, options);
  if (!Array.isArray(data.embeddings)) throw new Error("Gemini 嵌入 API 响应缺少 embeddings");
  return data.embeddings.map((item: unknown) => (isRecord(item) ? item.values : undefined));
}

async function requestEmbeddingBatch(
  config: EmbeddingApiConfig,
  apiKey: string,
  texts: string[],
  purpose: EmbeddingPurpose,
  options: RemoteRequestOptions,
): Promise<unknown[]> {
  if (config.protocol === "cohere") return requestCohereEmbedding(config, apiKey, texts, purpose, options);
  if (config.protocol === "gemini") return requestGeminiEmbedding(config, apiKey, texts, purpose, options);
  return requestOpenAiEmbedding(config, apiKey, texts, options);
}

export async function embedTexts(
  config: EmbeddingApiConfig,
  apiKey: string,
  texts: string[],
  purpose: EmbeddingPurpose,
  options: RemoteRequestOptions = {},
): Promise<number[][]> {
  if (!texts.length) return [];
  assertEmbeddingApiConfig(config);
  const batchSize = clampBatchSize(config.batchSize);
  const vectors: number[][] = [];
  for (let start = 0; start < texts.length; start += batchSize) {
    if (options.signal?.aborted) throw new Error("已取消本次请求");
    const batch = texts.slice(start, start + batchSize);
    const raw = await requestEmbeddingBatch(config, apiKey, batch, purpose, options);
    vectors.push(...validateEmbeddings(raw, batch.length, config.dimensions));
  }
  return vectors;
}

function parseRankedItems(
  rawItems: unknown[],
  documentCount: number,
  scoreField: "relevance_score" | "logit",
): RemoteRerankResult[] {
  const results: RemoteRerankResult[] = [];
  for (const item of rawItems) {
    if (!isRecord(item)) throw new Error("重排 API 返回了无效的结果项");
    const index = item.index;
    const score = item[scoreField];
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= documentCount) {
      throw new Error("重排 API 返回的 index 超出候选范围");
    }
    if (typeof score !== "number" || !Number.isFinite(score)) {
      throw new Error("重排 API 返回了无效的相关性分数");
    }
    results.push({ index, score });
  }
  if (!results.length) throw new Error("重排 API 没有返回排序结果");
  return results.sort((left, right) => right.score - left.score);
}

async function requestStandardRerank(
  config: RerankApiConfig,
  apiKey: string,
  query: string,
  documents: string[],
  limit: number,
  options: RemoteRequestOptions,
): Promise<RemoteRerankResult[]> {
  const url = joinEndpoint(config.baseUrl, "/rerank", ["/rerank", "/reranks"]);
  const body = { model: config.model.trim(), query, documents, top_n: limit };
  const data = await postJson(url, "重排 API", bearerHeaders(apiKey), body, options);
  let raw: unknown = data.results;
  if (!Array.isArray(raw) && Array.isArray(data.data)) raw = data.data;
  if (!Array.isArray(raw)) throw new Error("重排 API 响应缺少 results/data 数组");
  return parseRankedItems(raw, documents.length, "relevance_score").slice(0, limit);
}

async function requestVoyageRerank(
  config: RerankApiConfig,
  apiKey: string,
  query: string,
  documents: string[],
  limit: number,
  options: RemoteRequestOptions,
): Promise<RemoteRerankResult[]> {
  const url = joinEndpoint(config.baseUrl, "/rerank", ["/rerank"]);
  const body = { model: config.model.trim(), query, documents, top_k: limit };
  const data = await postJson(url, "Voyage 重排 API", bearerHeaders(apiKey), body, options);
  if (!Array.isArray(data.data)) throw new Error("Voyage 重排 API 响应缺少 data 数组");
  return parseRankedItems(data.data, documents.length, "relevance_score").slice(0, limit);
}

async function requestDashScopeRerank(
  config: RerankApiConfig,
  apiKey: string,
  query: string,
  documents: string[],
  limit: number,
  options: RemoteRequestOptions,
): Promise<RemoteRerankResult[]> {
  const path = "/api/v1/services/rerank/text-rerank/text-rerank";
  const url = joinEndpoint(config.baseUrl, path, [path]);
  const body = {
    model: config.model.trim(),
    input: { query, documents },
    parameters: { top_n: limit, return_documents: false },
  };
  const data = await postJson(url, "DashScope 重排 API", bearerHeaders(apiKey), body, options);
  const results = isRecord(data.output) ? data.output.results : undefined;
  if (!Array.isArray(results)) throw new Error("DashScope 重排 API 响应缺少 output.results 数组");
  return parseRankedItems(results, documents.length, "relevance_score").slice(0, limit);
}

async function requestNvidiaRerank(
  config: RerankApiConfig,
  apiKey: string,
  query: string,
  documents: string[],
  limit: number,
  options: RemoteRequestOptions,
): Promise<RemoteRerankResult[]> {
  const model = config.model.trim().replace(/^nvidia_nim\//, "");
  const base = normalizeBaseUrl(config.baseUrl);
  const url = base.includes("/retrieval/") ? base : `${base}/v1/retrieval/${model}/reranking`;
  const body = {
    // NIM 的 URL 路径使用下划线写法，请求体里的模型名使用点号写法。
    model: model.replace(/_/g, "."),
    query: { text: query },
    passages: documents.map((text) => ({ text })),
    top_k: limit,
  };
  const data = await postJson(url, "NVIDIA 重排 API", bearerHeaders(apiKey), body, options);
  if (!Array.isArray(data.rankings)) throw new Error("NVIDIA 重排 API 响应缺少 rankings 数组");
  return parseRankedItems(data.rankings, documents.length, "logit").slice(0, limit);
}

export async function rerankDocumentsRemote(
  config: RerankApiConfig,
  apiKey: string,
  query: string,
  documents: string[],
  topN: number,
  options: RemoteRequestOptions = {},
): Promise<RemoteRerankResult[]> {
  if (!documents.length) return [];
  assertRerankApiConfig(config);
  const limit = Math.max(1, Math.min(Math.trunc(topN) || documents.length, documents.length));
  if (config.protocol === "voyage") {
    return requestVoyageRerank(config, apiKey, query, documents, limit, options);
  }
  if (config.protocol === "dashscope") {
    return requestDashScopeRerank(config, apiKey, query, documents, limit, options);
  }
  if (config.protocol === "nvidia") {
    return requestNvidiaRerank(config, apiKey, query, documents, limit, options);
  }
  return requestStandardRerank(config, apiKey, query, documents, limit, options);
}
