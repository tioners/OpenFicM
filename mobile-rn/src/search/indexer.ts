import { getDatabase } from "@/data/database";
import {
  getOrCreateWorldInfo,
  getRetrievalApiKey,
  listChapters,
  listCharacters,
  listWorldInfoEntries,
} from "@/data/repositories";
import { createId } from "@/lib/id";
import { getIndexSettings, type IndexSettings } from "@/settings/config";
import { LOCAL_MODEL_INFO } from "@/settings/remote-resources";
import type { IndexSourceType, LocalSearchResult } from "@/types";

import { embedPassage, embedQuery, rerankDocuments as rerankDocumentsLocal } from "./local-models";
import {
  assertEmbeddingApiConfig,
  assertRerankApiConfig,
  embedTexts,
  rerankDocumentsRemote,
  type EmbeddingApiConfig,
  type RerankApiConfig,
} from "./remote-models";

type IndexSource = {
  type: IndexSourceType;
  id: string;
  title: string;
  content: string;
  updatedAt: string;
};

type IndexedSourceRow = {
  source_id: string;
  source_updated_at: string;
};

type VectorChunkRow = {
  id: string;
  source_type: IndexSourceType;
  source_id: string;
  title: string;
  content: string;
  embedding: Uint8Array;
};

export interface IndexProgress {
  completed: number;
  total: number;
  title: string;
}

export interface IndexSummary {
  sourceCount: number;
  indexedSources: number;
  chunkCount: number;
  /** 受检索预算限制提前停止增量索引时为 true。 */
  partial?: boolean;
}

/** 助手检索前允许同步增量索引的上限：避免写入或导入长章后 CPU 嵌入长时间卡死工具调用。 */
const SEARCH_INDEX_MAX_DURATION_MS = 8_000;
const SEARCH_INDEX_MAX_CHUNKS = 24;
const INDEX_CANCELLED_MESSAGE = "已取消本次任务";
const EMBEDDING_SIGNATURE_SETTING_KEY = "index.embeddingSignature";

type EmbeddingRuntime =
  | { mode: "local"; signature: string }
  | { mode: "api"; signature: string; config: EmbeddingApiConfig; apiKey: string };

type RerankRuntime =
  | { mode: "local" }
  | { mode: "api"; config: RerankApiConfig; apiKey: string };

function throwIfIndexAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error(INDEX_CANCELLED_MESSAGE);
}

function localEmbeddingSignature(): string {
  return `local|${LOCAL_MODEL_INFO.embedding.fileName}`;
}

function embeddingSignature(settings: IndexSettings): string {
  if (settings.embeddingBackend === "api") {
    const api = settings.embeddingApi;
    return `api|${api.protocol}|${api.baseUrl.trim()}|${api.model.trim()}|${api.dimensions ?? ""}`;
  }
  return localEmbeddingSignature();
}

async function resolveEmbeddingRuntime(settings: IndexSettings): Promise<EmbeddingRuntime> {
  const signature = embeddingSignature(settings);
  if (settings.embeddingBackend !== "api") return { mode: "local", signature };
  assertEmbeddingApiConfig(settings.embeddingApi);
  const apiKey = await getRetrievalApiKey("embedding");
  if (!apiKey.trim()) throw new Error("云端嵌入模型尚未配置 API Key，请到“设置 → 索引”填写并保存");
  return { mode: "api", signature, config: settings.embeddingApi, apiKey };
}

async function resolveRerankRuntime(settings: IndexSettings): Promise<RerankRuntime> {
  if (settings.rerankBackend !== "api") return { mode: "local" };
  assertRerankApiConfig(settings.rerankApi);
  const apiKey = await getRetrievalApiKey("rerank");
  if (!apiKey.trim()) throw new Error("云端重排模型尚未配置 API Key，请到“设置 → 索引”填写并保存");
  return { mode: "api", config: settings.rerankApi, apiKey };
}

/**
 * 嵌入模型（协议 / 地址 / 模型 / 维度）变化后，旧向量不能再与新向量做余弦相似度，
 * 因此清空全部作品的向量分块，后续检索或重建时按新模型重新生成。
 * 升级前没有签名记录的旧索引只可能来自内置本地模型，本地模式直接沿用、不清空。
 */
async function syncEmbeddingSignature(
  db: Awaited<ReturnType<typeof getDatabase>>,
  signature: string,
): Promise<void> {
  const current = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM app_settings WHERE key = ?",
    EMBEDDING_SIGNATURE_SETTING_KEY,
  );
  if (current?.value === signature) return;
  const preserveExistingLocalIndex = (current?.value ?? null) === null && signature === localEmbeddingSignature();
  if (!preserveExistingLocalIndex) await db.runAsync("DELETE FROM vector_chunks");
  await db.runAsync(
    "INSERT INTO app_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    EMBEDDING_SIGNATURE_SETTING_KEY,
    signature,
  );
}

function splitIntoChunks(text: string, size: number, overlap: number): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  const chunks: string[] = [];
  const step = Math.max(1, size - overlap);
  for (let start = 0; start < normalized.length; start += step) {
    const chunk = normalized.slice(start, start + size).trim();
    if (chunk) chunks.push(chunk);
    if (start + size >= normalized.length) break;
  }
  return chunks;
}

function vectorToBlob(vector: number[]): Uint8Array {
  const values = new Float32Array(vector);
  return new Uint8Array(values.buffer);
}

function blobToVector(blob: Uint8Array): Float32Array {
  const bytes = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
  const copy = bytes.slice();
  return new Float32Array(copy.buffer);
}

function cosineSimilarity(query: number[], candidate: Float32Array): number {
  if (query.length !== candidate.length || query.length === 0) return -1;
  let dot = 0;
  let queryNorm = 0;
  let candidateNorm = 0;
  for (let index = 0; index < query.length; index += 1) {
    dot += query[index] * candidate[index];
    queryNorm += query[index] * query[index];
    candidateNorm += candidate[index] * candidate[index];
  }
  const denominator = Math.sqrt(queryNorm) * Math.sqrt(candidateNorm);
  return denominator > 0 ? dot / denominator : -1;
}

async function listIndexSources(projectId: string): Promise<IndexSource[]> {
  const [chapters, characters, worldInfo] = await Promise.all([
    listChapters(projectId),
    listCharacters(projectId),
    getOrCreateWorldInfo(projectId),
  ]);
  const worldEntries = await listWorldInfoEntries(worldInfo.id);
  return [
    ...chapters.map((chapter): IndexSource => ({
      type: "chapter",
      id: chapter.id,
      title: chapter.title,
      content: chapter.content,
      updatedAt: chapter.updatedAt,
    })),
    ...characters.map((character): IndexSource => ({
      type: "character",
      id: character.id,
      title: character.name,
      content: character.description,
      updatedAt: character.updatedAt,
    })),
    ...worldEntries.filter((entry) => entry.isEnabled).map((entry): IndexSource => ({
      type: "world-entry",
      id: entry.id,
      title: entry.name,
      content: entry.content,
      updatedAt: entry.updatedAt,
    })),
  ].filter((source) => source.content.trim().length > 0);
}

async function replaceSourceChunks(
  projectId: string,
  source: IndexSource,
  settings: IndexSettings,
  embeddingRuntime: EmbeddingRuntime,
  budget?: {
    signal?: AbortSignal;
    deadline?: number;
    remainingChunks?: number;
  },
): Promise<{ chunks: number; skippedForBudget: boolean }> {
  throwIfIndexAborted(budget?.signal);
  const db = await getDatabase();
  const texts = splitIntoChunks(source.content, settings.chunkSize, settings.chunkOverlap);
  if (budget?.remainingChunks !== undefined && texts.length > budget.remainingChunks) {
    return { chunks: 0, skippedForBudget: true };
  }
  const inputs = texts.map((text) => `${source.title}\n${text}`);
  const vectors: number[][] = [];
  if (embeddingRuntime.mode === "api") {
    throwIfIndexAborted(budget?.signal);
    vectors.push(...await embedTexts(embeddingRuntime.config, embeddingRuntime.apiKey, inputs, "passage", {
      signal: budget?.signal,
    }));
  } else {
    for (let index = 0; index < inputs.length; index += 1) {
      throwIfIndexAborted(budget?.signal);
      if (budget?.deadline !== undefined && Date.now() >= budget.deadline) {
        return { chunks: 0, skippedForBudget: true };
      }
      vectors.push(await embedPassage(inputs[index]));
    }
  }
  if (vectors.length !== texts.length) {
    throw new Error(`嵌入 API 返回了 ${vectors.length} 条向量，预期 ${texts.length} 条`);
  }
  const chunks = texts.map((text, index) => ({
    index,
    text,
    embedding: vectorToBlob(vectors[index]),
  }));
  await db.withExclusiveTransactionAsync(async (transaction) => {
    await transaction.runAsync(
      "DELETE FROM vector_chunks WHERE project_id = ? AND source_id = ?",
      projectId,
      source.id,
    );
    for (const chunk of chunks) {
      await transaction.runAsync(`
        INSERT INTO vector_chunks(
          id, project_id, source_type, source_id, chunk_index, title, content, embedding, source_updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, createId(), projectId, source.type, source.id, chunk.index, source.title, chunk.text, chunk.embedding, source.updatedAt);
    }
  });
  return { chunks: chunks.length, skippedForBudget: false };
}

export async function indexProject(
  projectId: string,
  options: {
    force?: boolean;
    onProgress?: (progress: IndexProgress) => void;
    signal?: AbortSignal;
    maxDurationMs?: number;
    maxChunks?: number;
  } = {},
): Promise<IndexSummary> {
  throwIfIndexAborted(options.signal);
  const settings = await getIndexSettings();
  if (!settings.enabled) throw new Error("本地索引已关闭");
  const embeddingRuntime = await resolveEmbeddingRuntime(settings);
  const db = await getDatabase();
  await syncEmbeddingSignature(db, embeddingRuntime.signature);
  const sources = await listIndexSources(projectId);
  const currentSourceIds = new Set(sources.map((source) => source.id));
  const indexedRows = await db.getAllAsync<IndexedSourceRow>(`
    SELECT source_id, MAX(source_updated_at) AS source_updated_at
    FROM vector_chunks WHERE project_id = ? GROUP BY source_id
  `, projectId);
  const indexedBySource = new Map(indexedRows.map((row) => [row.source_id, row.source_updated_at]));
  const removedIds = indexedRows.filter((row) => !currentSourceIds.has(row.source_id)).map((row) => row.source_id);
  for (const sourceId of removedIds) {
    await db.runAsync("DELETE FROM vector_chunks WHERE project_id = ? AND source_id = ?", projectId, sourceId);
  }
  const changed = sources.filter((source) => options.force || indexedBySource.get(source.id) !== source.updatedAt);
  const deadline = options.maxDurationMs !== undefined ? Date.now() + options.maxDurationMs : undefined;
  let remainingChunks = options.maxChunks;
  let chunkCount = 0;
  let indexedSources = 0;
  let partial = false;
  for (let index = 0; index < changed.length; index += 1) {
    throwIfIndexAborted(options.signal);
    if ((deadline !== undefined && Date.now() >= deadline)
      || (remainingChunks !== undefined && remainingChunks <= 0)) {
      partial = true;
      break;
    }
    const source = changed[index];
    options.onProgress?.({ completed: index, total: changed.length, title: source.title });
    const result = await replaceSourceChunks(projectId, source, settings, embeddingRuntime, {
      signal: options.signal,
      deadline,
      remainingChunks,
    });
    if (result.skippedForBudget) {
      partial = true;
      // 跳过超大单源后继续看下一个较小的变更源，避免一个长章堵住所有角色/世界书条目。
      continue;
    }
    chunkCount += result.chunks;
    indexedSources += 1;
    if (remainingChunks !== undefined) remainingChunks -= result.chunks;
    options.onProgress?.({ completed: index + 1, total: changed.length, title: source.title });
  }
  const count = await db.getFirstAsync<{ total: number }>(
    "SELECT COUNT(*) AS total FROM vector_chunks WHERE project_id = ?",
    projectId,
  );
  return {
    sourceCount: sources.length,
    indexedSources,
    chunkCount: count?.total ?? chunkCount,
    partial,
  };
}

export async function getProjectIndexStats(projectId: string): Promise<{
  sources: number;
  chunks: number;
}> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ sources: number; chunks: number }>(`
    SELECT COUNT(DISTINCT source_id) AS sources, COUNT(*) AS chunks
    FROM vector_chunks WHERE project_id = ?
  `, projectId);
  return { sources: row?.sources ?? 0, chunks: row?.chunks ?? 0 };
}

export async function clearProjectIndex(projectId: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync("DELETE FROM vector_chunks WHERE project_id = ?", projectId);
}

export async function searchProjectKnowledge(
  projectId: string,
  query: string,
  options?: { signal?: AbortSignal },
): Promise<LocalSearchResult[]> {
  throwIfIndexAborted(options?.signal);
  const normalized = query.trim();
  if (!normalized) return [];
  const settings = await getIndexSettings();
  if (!settings.enabled) return [];
  const embeddingRuntime = await resolveEmbeddingRuntime(settings);
  // 限制单次检索前的增量嵌入预算，避免写作或导入后同步重算全部章节导致工具长时间卡死。
  await indexProject(projectId, {
    signal: options?.signal,
    maxDurationMs: SEARCH_INDEX_MAX_DURATION_MS,
    maxChunks: SEARCH_INDEX_MAX_CHUNKS,
  });
  throwIfIndexAborted(options?.signal);
  const db = await getDatabase();
  const rows = await db.getAllAsync<VectorChunkRow>(`
    SELECT id, source_type, source_id, title, content, embedding
    FROM vector_chunks WHERE project_id = ?
  `, projectId);
  if (!rows.length) return [];
  const queryVector = embeddingRuntime.mode === "api"
    ? (await embedTexts(embeddingRuntime.config, embeddingRuntime.apiKey, [normalized], "query", {
      signal: options?.signal,
    }))[0]
    : await embedQuery(normalized);
  const candidateLimit = Math.min(rows.length, Math.max(settings.retrievalTopK * 4, 20));
  const candidates = rows
    .map((row) => ({
      id: row.id,
      sourceType: row.source_type,
      sourceId: row.source_id,
      title: row.title,
      content: row.content,
      score: cosineSimilarity(queryVector, blobToVector(row.embedding)),
    }))
    .sort((left, right) => right.score - left.score)
    .slice(0, candidateLimit);
  if (!settings.rerankEnabled || candidates.length < 2) {
    return candidates.slice(0, settings.retrievalTopK);
  }
  const documents = candidates.map((candidate) => `${candidate.title}\n${candidate.content}`);
  const rerankRuntime = await resolveRerankRuntime(settings);
  const reranked: Array<{ index: number; score: number }> = rerankRuntime.mode === "api"
    ? await rerankDocumentsRemote(
      rerankRuntime.config,
      rerankRuntime.apiKey,
      normalized,
      documents,
      settings.rerankTopK,
      { signal: options?.signal },
    )
    : (await rerankDocumentsLocal(normalized, documents))
      .sort((left, right) => right.score - left.score)
      .slice(0, settings.rerankTopK);
  return reranked
    .filter((result) => result.index >= 0 && result.index < candidates.length)
    .slice(0, settings.rerankTopK)
    .map((result) => ({
      ...candidates[result.index],
      rerankScore: result.score,
    }));
}
