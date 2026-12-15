import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Button, Field } from "@/components/ui";
import { getRetrievalApiKey, saveRetrievalApiKey } from "@/data/repositories";
import {
  EMBEDDING_PRESETS,
  RERANK_PRESETS,
  embedTexts,
  rerankDocumentsRemote,
  type EmbeddingApiConfig,
  type EmbeddingProtocol,
  type RemoteModelPreset,
  type RerankApiConfig,
  type RerankProtocol,
} from "@/search/remote-models";
import type { IndexSettings } from "@/settings/config";
import { radius, spacing, useResolvedScheme } from "@/theme";
import { themedStyles } from "@/themed-styles";

type Status = { kind: "ok" | "error"; text: string } | null;

const BACKEND_OPTIONS: Array<["local" | "api", string]> = [
  ["local", "本地模型"],
  ["api", "云端 API"],
];
const EMBEDDING_PROTOCOL_OPTIONS: Array<[EmbeddingProtocol, string]> = [
  ["openai", "OpenAI 兼容 /embeddings"],
  ["cohere", "Cohere /embed"],
  ["gemini", "Gemini batchEmbedContents"],
];
const RERANK_PROTOCOL_OPTIONS: Array<[RerankProtocol, string]> = [
  ["standard", "通用 /rerank"],
  ["voyage", "Voyage /rerank"],
  ["dashscope", "DashScope 原生"],
  ["nvidia", "NVIDIA NIM"],
];

const EMBEDDING_PROTOCOL_HINTS: Record<EmbeddingProtocol, string> = {
  openai: "向 {Base URL}/embeddings 发送 model + input，Bearer 鉴权。OpenAI、硅基流动、阿里云百炼兼容模式、火山方舟、智谱、Jina、Voyage、Mistral、NVIDIA 等都提供此类接口；Base URL 以 /v1 结尾即可。向量维度只在模型支持时填写，像 bge-m3 这类固定维度模型请留空，否则部分服务会返回参数无效。",
  cohere: "向 Base URL 追加 /embed，发送 texts + input_type（查询 search_query、建索引 search_document）。Base URL 包含版本前缀，例如 https://api.cohere.com/v2。",
  gemini: "调用 {Base URL}/models/{模型}:batchEmbedContents，使用 x-goog-api-key 鉴权；查询与文档会自动区分 RETRIEVAL_QUERY / RETRIEVAL_DOCUMENT。Base URL 通常以 /v1beta 结尾。",
};

const RERANK_PROTOCOL_HINTS: Record<RerankProtocol, string> = {
  standard: "向 {Base URL}/rerank 发送 model、query、documents、top_n；兼容 Cohere、Jina、硅基流动、Together、Fireworks、Azure AI 等。阿里云百炼 qwen3-rerank 请直接把 Base URL 写成完整地址 https://dashscope.aliyuncs.com/compatible-api/v1/reranks。",
  voyage: "向 {Base URL}/rerank 发送 top_k，并从响应 data 数组读取 relevance_score。",
  dashscope: "阿里云百炼原生 text-rerank：POST {Base URL}/api/v1/services/rerank/text-rerank/text-rerank，响应读取 output.results。",
  nvidia: "NVIDIA NIM：POST {Base URL}/v1/retrieval/{模型}/reranking，发送 query.text 与 passages，响应读取 rankings[].logit。",
};

function matchEmbeddingPreset(api: EmbeddingApiConfig): string {
  const preset = EMBEDDING_PRESETS.find((item) => item.id !== "custom"
    && item.protocol === api.protocol && item.baseUrl === api.baseUrl && item.model === api.model);
  return preset?.id ?? "";
}

function matchRerankPreset(api: RerankApiConfig): string {
  const preset = RERANK_PRESETS.find((item) => item.id !== "custom"
    && item.protocol === api.protocol && item.baseUrl === api.baseUrl && item.model === api.model);
  return preset?.id ?? "";
}

function OptionChips<T extends string>({ options, value, onChange, disabled = false }: {
  options: Array<[T, string]>;
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.chips}>
      {options.map(([option, label]) => (
        <Pressable
          key={option}
          accessibilityRole="button"
          accessibilityState={{ selected: value === option }}
          disabled={disabled}
          onPress={() => onChange(option)}
          style={[styles.chip, value === option && styles.chipActive, disabled && styles.chipDisabled]}
        >
          <Text style={[styles.chipText, value === option && styles.chipTextActive]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function RetrievalModelsSection({ settings, onSave, onError }: {
  settings: IndexSettings;
  /** 持久化整份索引设置并刷新父级状态；返回是否保存成功。 */
  onSave: (next: IndexSettings) => Promise<boolean>;
  onError: (message: string | null) => void;
}) {
  useResolvedScheme();
  const [embeddingProtocol, setEmbeddingProtocol] = useState<EmbeddingProtocol>(settings.embeddingApi.protocol);
  const [embeddingBaseUrl, setEmbeddingBaseUrl] = useState(settings.embeddingApi.baseUrl);
  const [embeddingModel, setEmbeddingModel] = useState(settings.embeddingApi.model);
  const [embeddingDimensions, setEmbeddingDimensions] = useState(settings.embeddingApi.dimensions === null ? "" : String(settings.embeddingApi.dimensions));
  const [embeddingBatchSize, setEmbeddingBatchSize] = useState(String(settings.embeddingApi.batchSize));
  const [embeddingPresetId, setEmbeddingPresetId] = useState("");
  const [embeddingKey, setEmbeddingKey] = useState("");
  const [embeddingKeySaved, setEmbeddingKeySaved] = useState(false);
  const [embeddingBusy, setEmbeddingBusy] = useState<"save" | "test" | null>(null);
  const [embeddingStatus, setEmbeddingStatus] = useState<Status>(null);

  const [rerankProtocol, setRerankProtocol] = useState<RerankProtocol>(settings.rerankApi.protocol);
  const [rerankBaseUrl, setRerankBaseUrl] = useState(settings.rerankApi.baseUrl);
  const [rerankModel, setRerankModel] = useState(settings.rerankApi.model);
  const [rerankPresetId, setRerankPresetId] = useState("");
  const [rerankKey, setRerankKey] = useState("");
  const [rerankKeySaved, setRerankKeySaved] = useState(false);
  const [rerankBusy, setRerankBusy] = useState<"save" | "test" | null>(null);
  const [rerankStatus, setRerankStatus] = useState<Status>(null);

  useEffect(() => {
    setEmbeddingProtocol(settings.embeddingApi.protocol);
    setEmbeddingBaseUrl(settings.embeddingApi.baseUrl);
    setEmbeddingModel(settings.embeddingApi.model);
    setEmbeddingDimensions(settings.embeddingApi.dimensions === null ? "" : String(settings.embeddingApi.dimensions));
    setEmbeddingBatchSize(String(settings.embeddingApi.batchSize));
    setEmbeddingPresetId(matchEmbeddingPreset(settings.embeddingApi));
  }, [settings.embeddingApi]);

  useEffect(() => {
    setRerankProtocol(settings.rerankApi.protocol);
    setRerankBaseUrl(settings.rerankApi.baseUrl);
    setRerankModel(settings.rerankApi.model);
    setRerankPresetId(matchRerankPreset(settings.rerankApi));
  }, [settings.rerankApi]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([getRetrievalApiKey("embedding"), getRetrievalApiKey("rerank")])
      .then(([embeddingSaved, rerankSaved]) => {
        if (cancelled) return;
        setEmbeddingKeySaved(Boolean(embeddingSaved.trim()));
        setRerankKeySaved(Boolean(rerankSaved.trim()));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedEmbeddingPreset = EMBEDDING_PRESETS.find((preset) => preset.id === embeddingPresetId);
  const selectedRerankPreset = RERANK_PRESETS.find((preset) => preset.id === rerankPresetId);

  const applyEmbeddingPreset = (preset: RemoteModelPreset<EmbeddingProtocol>) => {
    setEmbeddingPresetId(preset.id);
    setEmbeddingProtocol(preset.protocol);
    setEmbeddingBaseUrl(preset.baseUrl);
    setEmbeddingModel(preset.model);
    setEmbeddingDimensions(preset.dimensions ? String(preset.dimensions) : "");
    setEmbeddingStatus(null);
  };

  const applyRerankPreset = (preset: RemoteModelPreset<RerankProtocol>) => {
    setRerankPresetId(preset.id);
    setRerankProtocol(preset.protocol);
    setRerankBaseUrl(preset.baseUrl);
    setRerankModel(preset.model);
    setRerankStatus(null);
  };

  const parseEmbeddingDraft = (): { config: EmbeddingApiConfig | null; error: string | null } => {
    const dimensionsText = embeddingDimensions.trim();
    const dimensions = dimensionsText === "" ? null : Number(dimensionsText);
    if (dimensions !== null && (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > 16384)) {
      return { config: null, error: "向量维度必须是 1 到 16384 之间的整数，留空表示使用模型默认维度" };
    }
    const batchSize = Number(embeddingBatchSize);
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 128) {
      return { config: null, error: "单批文本数必须是 1 到 128 之间的整数" };
    }
    return {
      config: {
        protocol: embeddingProtocol,
        baseUrl: embeddingBaseUrl.trim(),
        model: embeddingModel.trim(),
        dimensions,
        batchSize,
      },
      error: null,
    };
  };

  const saveEmbedding = async () => {
    onError(null);
    const { config, error } = parseEmbeddingDraft();
    if (error || !config) {
      setEmbeddingStatus({ kind: "error", text: error ?? "配置无效" });
      return;
    }
    setEmbeddingBusy("save");
    setEmbeddingStatus(null);
    try {
      const next: IndexSettings = { ...settings, embeddingBackend: "api", embeddingApi: config };
      const saved = await onSave(next);
      if (!saved) {
        setEmbeddingStatus({ kind: "error", text: "保存云端嵌入配置失败" });
        return;
      }
      const key = embeddingKey.trim();
      if (key) {
        await saveRetrievalApiKey("embedding", key);
        setEmbeddingKey("");
        setEmbeddingKeySaved(true);
      }
      setEmbeddingStatus({ kind: "ok", text: "云端嵌入配置已保存；更换协议、地址、模型或维度后旧索引会自动清空并重建" });
    } catch (saveError) {
      setEmbeddingStatus({ kind: "error", text: saveError instanceof Error ? saveError.message : String(saveError) });
    } finally {
      setEmbeddingBusy(null);
    }
  };

  const testEmbedding = async () => {
    onError(null);
    const { config, error } = parseEmbeddingDraft();
    if (error || !config) {
      setEmbeddingStatus({ kind: "error", text: error ?? "配置无效" });
      return;
    }
    setEmbeddingBusy("test");
    setEmbeddingStatus(null);
    try {
      const key = embeddingKey.trim() || await getRetrievalApiKey("embedding");
      if (!key.trim()) throw new Error("请先填写并保存 API Key");
      const vectors = await embedTexts(config, key, ["OpenFicM 嵌入连接测试"], "query");
      setEmbeddingStatus({ kind: "ok", text: `连接成功：返回 ${vectors[0]?.length ?? 0} 维向量` });
    } catch (testError) {
      setEmbeddingStatus({ kind: "error", text: testError instanceof Error ? testError.message : String(testError) });
    } finally {
      setEmbeddingBusy(null);
    }
  };

  const clearEmbeddingKey = async () => {
    onError(null);
    try {
      await saveRetrievalApiKey("embedding", "");
      setEmbeddingKey("");
      setEmbeddingKeySaved(false);
      setEmbeddingStatus({ kind: "ok", text: "已清除保存的嵌入 API Key" });
    } catch (clearError) {
      setEmbeddingStatus({ kind: "error", text: clearError instanceof Error ? clearError.message : String(clearError) });
    }
  };

  const saveRerank = async () => {
    onError(null);
    const config: RerankApiConfig = {
      protocol: rerankProtocol,
      baseUrl: rerankBaseUrl.trim(),
      model: rerankModel.trim(),
    };
    setRerankBusy("save");
    setRerankStatus(null);
    try {
      const next: IndexSettings = { ...settings, rerankBackend: "api", rerankApi: config };
      const saved = await onSave(next);
      if (!saved) {
        setRerankStatus({ kind: "error", text: "保存云端重排配置失败" });
        return;
      }
      const key = rerankKey.trim();
      if (key) {
        await saveRetrievalApiKey("rerank", key);
        setRerankKey("");
        setRerankKeySaved(true);
      }
      setRerankStatus({ kind: "ok", text: "云端重排配置已保存" });
    } catch (saveError) {
      setRerankStatus({ kind: "error", text: saveError instanceof Error ? saveError.message : String(saveError) });
    } finally {
      setRerankBusy(null);
    }
  };

  const testRerank = async () => {
    onError(null);
    const config: RerankApiConfig = {
      protocol: rerankProtocol,
      baseUrl: rerankBaseUrl.trim(),
      model: rerankModel.trim(),
    };
    setRerankBusy("test");
    setRerankStatus(null);
    try {
      const key = rerankKey.trim() || await getRetrievalApiKey("rerank");
      if (!key.trim()) throw new Error("请先填写并保存 API Key");
      const results = await rerankDocumentsRemote(config, key, "测试查询", ["候选文档一", "候选文档二"], 2);
      setRerankStatus({ kind: "ok", text: `连接成功：返回 ${results.length} 条排序结果` });
    } catch (testError) {
      setRerankStatus({ kind: "error", text: testError instanceof Error ? testError.message : String(testError) });
    } finally {
      setRerankBusy(null);
    }
  };

  const clearRerankKey = async () => {
    onError(null);
    try {
      await saveRetrievalApiKey("rerank", "");
      setRerankKey("");
      setRerankKeySaved(false);
      setRerankStatus({ kind: "ok", text: "已清除保存的重排 API Key" });
    } catch (clearError) {
      setRerankStatus({ kind: "error", text: clearError instanceof Error ? clearError.message : String(clearError) });
    }
  };

  const chooseEmbeddingBackend = async (value: "local" | "api") => {
    if (value === settings.embeddingBackend) return;
    onError(null);
    setEmbeddingStatus(null);
    await onSave({ ...settings, embeddingBackend: value });
  };

  const chooseRerankBackend = async (value: "local" | "api") => {
    if (value === settings.rerankBackend) return;
    onError(null);
    setRerankStatus(null);
    await onSave({ ...settings, rerankBackend: value });
  };

  return (
    <>
      <View style={styles.card}>
        <Text style={styles.title}>嵌入模型</Text>
        <Text style={styles.hint}>嵌入生成语义检索的向量。使用本地模型不需要联网；使用云端 API 时，API Key 与其他供应商 Key 一样保存在 SecureStore，不进备份。</Text>
        <OptionChips
          options={BACKEND_OPTIONS}
          value={settings.embeddingBackend}
          onChange={(value) => void chooseEmbeddingBackend(value)}
          disabled={embeddingBusy !== null}
        />
        {settings.embeddingBackend === "api" ? (
          <>
            <Text style={styles.label}>服务商模板</Text>
            <OptionChips
              options={EMBEDDING_PRESETS.map((preset): [string, string] => [preset.id, preset.label])}
              value={embeddingPresetId}
              onChange={(id) => {
                const preset = EMBEDDING_PRESETS.find((item) => item.id === id);
                if (preset) applyEmbeddingPreset(preset);
              }}
              disabled={embeddingBusy !== null}
            />
            {selectedEmbeddingPreset ? <Text style={styles.hint}>{selectedEmbeddingPreset.hint}</Text> : null}
            <Text style={styles.label}>接口协议</Text>
            <OptionChips
              options={EMBEDDING_PROTOCOL_OPTIONS}
              value={embeddingProtocol}
              onChange={(value) => {
                setEmbeddingProtocol(value);
                setEmbeddingStatus(null);
              }}
              disabled={embeddingBusy !== null}
            />
            <Text style={styles.hint}>{EMBEDDING_PROTOCOL_HINTS[embeddingProtocol]}</Text>
            <Field label="Base URL" value={embeddingBaseUrl} onChangeText={setEmbeddingBaseUrl} autoCapitalize="none" keyboardType="url" placeholder="https://api.siliconflow.cn/v1" />
            <Field label="模型 ID" value={embeddingModel} onChangeText={setEmbeddingModel} autoCapitalize="none" placeholder="BAAI/bge-m3" />
            <Field label="向量维度（可选，留空用模型默认）" value={embeddingDimensions} onChangeText={setEmbeddingDimensions} keyboardType="number-pad" placeholder="留空" />
            <Field label="单批文本数（1-128）" value={embeddingBatchSize} onChangeText={setEmbeddingBatchSize} keyboardType="number-pad" />
            <Field
              label={embeddingKeySaved ? "API Key（已保存，留空保持不变）" : "API Key"}
              value={embeddingKey}
              onChangeText={setEmbeddingKey}
              autoCapitalize="none"
              secureTextEntry
              placeholder={embeddingKeySaved ? "留空保持不变" : "填写云端嵌入 API Key"}
            />
            <View style={styles.actions}>
              <Button label="保存云端嵌入配置" onPress={() => void saveEmbedding()} disabled={embeddingBusy !== null} loading={embeddingBusy === "save"} />
              <Button label="测试嵌入 API" variant="secondary" onPress={() => void testEmbedding()} disabled={embeddingBusy !== null} loading={embeddingBusy === "test"} />
              {embeddingKeySaved ? <Button label="清除已保存的 API Key" variant="secondary" onPress={() => void clearEmbeddingKey()} disabled={embeddingBusy !== null} /> : null}
            </View>
            {embeddingStatus ? <Text style={embeddingStatus.kind === "error" ? styles.errorText : styles.okText}>{embeddingStatus.text}</Text> : null}
          </>
        ) : (
          <Text style={styles.hint}>本地模型约 15 MB，首次启动时下载并预热；也可以稍后在“设置 → 高级”重新拉取。</Text>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.title}>重排模型</Text>
        <Text style={styles.hint}>重排对向量召回结果做二次打分。使用云端 API 时不需要下载本地重排 GGUF。</Text>
        <OptionChips
          options={BACKEND_OPTIONS}
          value={settings.rerankBackend}
          onChange={(value) => void chooseRerankBackend(value)}
          disabled={rerankBusy !== null}
        />
        {settings.rerankBackend === "api" ? (
          <>
            <Text style={styles.label}>服务商模板</Text>
            <OptionChips
              options={RERANK_PRESETS.map((preset): [string, string] => [preset.id, preset.label])}
              value={rerankPresetId}
              onChange={(id) => {
                const preset = RERANK_PRESETS.find((item) => item.id === id);
                if (preset) applyRerankPreset(preset);
              }}
              disabled={rerankBusy !== null}
            />
            {selectedRerankPreset ? <Text style={styles.hint}>{selectedRerankPreset.hint}</Text> : null}
            <Text style={styles.label}>接口协议</Text>
            <OptionChips
              options={RERANK_PROTOCOL_OPTIONS}
              value={rerankProtocol}
              onChange={(value) => {
                setRerankProtocol(value);
                setRerankStatus(null);
              }}
              disabled={rerankBusy !== null}
            />
            <Text style={styles.hint}>{RERANK_PROTOCOL_HINTS[rerankProtocol]}</Text>
            <Field label="Base URL" value={rerankBaseUrl} onChangeText={setRerankBaseUrl} autoCapitalize="none" keyboardType="url" placeholder="https://api.siliconflow.cn/v1" />
            <Field label="模型 ID" value={rerankModel} onChangeText={setRerankModel} autoCapitalize="none" placeholder="BAAI/bge-reranker-v2-m3" />
            <Field
              label={rerankKeySaved ? "API Key（已保存，留空保持不变）" : "API Key"}
              value={rerankKey}
              onChangeText={setRerankKey}
              autoCapitalize="none"
              secureTextEntry
              placeholder={rerankKeySaved ? "留空保持不变" : "填写云端重排 API Key"}
            />
            <View style={styles.actions}>
              <Button label="保存云端重排配置" onPress={() => void saveRerank()} disabled={rerankBusy !== null} loading={rerankBusy === "save"} />
              <Button label="测试重排 API" variant="secondary" onPress={() => void testRerank()} disabled={rerankBusy !== null} loading={rerankBusy === "test"} />
              {rerankKeySaved ? <Button label="清除已保存的 API Key" variant="secondary" onPress={() => void clearRerankKey()} disabled={rerankBusy !== null} /> : null}
            </View>
            {rerankStatus ? <Text style={rerankStatus.kind === "error" ? styles.errorText : styles.okText}>{rerankStatus.text}</Text> : null}
          </>
        ) : (
          <Text style={styles.hint}>本地模型约 209 MB，首次启动时下载并预热；也可以稍后在“设置 → 高级”重新拉取。</Text>
        )}
      </View>
    </>
  );
}

const styles = themedStyles((colors) => StyleSheet.create({
  card: { gap: spacing.md, padding: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radius.md },
  title: { color: colors.text, fontSize: 15, fontWeight: "700" },
  label: { color: colors.text, fontSize: 13, fontWeight: "600", marginBottom: -spacing.sm },
  hint: { color: colors.textMuted, fontSize: 12, lineHeight: 18 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: { minHeight: 36, justifyContent: "center", paddingHorizontal: spacing.sm, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, backgroundColor: colors.surface },
  chipActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  chipDisabled: { opacity: 0.6 },
  chipText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  chipTextActive: { color: colors.primary, fontWeight: "700" },
  actions: { gap: spacing.sm },
  okText: { color: colors.primary, fontSize: 12, lineHeight: 18 },
  errorText: { color: colors.danger, fontSize: 12, lineHeight: 18 },
}));
