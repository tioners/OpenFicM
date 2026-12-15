import type { LocalModelKind } from "./remote-resources";
import type { IndexSettings } from "./config";

/** 当前索引配置实际依赖的本地 GGUF 模型；云端嵌入/重排不需要下载对应的本地模型。 */
export function requiredLocalModelKinds(settings: IndexSettings): LocalModelKind[] {
  const kinds: LocalModelKind[] = [];
  if (settings.embeddingBackend === "local") kinds.push("embedding");
  if (settings.rerankEnabled && settings.rerankBackend === "local") kinds.push("rerank");
  return kinds;
}
