import type { AgentMessage } from "@/llm/types";

/**
 * 上下文裁剪：当单轮任务累计工具结果过大时，从最旧的只读大结果开始增量折叠为占位说明。
 *
 * 主循环每一轮都会把此前的工具结果重发给模型，读多章正文后体量会迅速上涨。
 * 这里只清理"只读工具"的较大结果，写入类结果、技能指令、子智能体结论和短元数据都保留；
 * 一旦累计体量回落到阈值以内就立刻停止，避免误伤刚刚读取的资料并诱发重复重读。
 *
 * 纯函数，不依赖 expo 或数据库，可转译后在 Node 里断言。
 */

/** 默认模式下累计工具结果低于这个字符数就整体不动。 */
export const PRUNE_MINIMUM_CHARACTERS = 100_000;
/** 最近这么多条工具结果完整保留，覆盖多章+多设定正常写作工作集。 */
export const PRUNE_KEEP_RECENT = 10;
/** 小于该字符数的短元信息不折叠（例如简短列表或短条目），折叠反而容易诱发重新列目录。 */
export const PRUNE_SKIP_SMALL_CHARACTERS = 600;
const PRUNE_DYNAMIC_MIN_CHARACTERS = 60_000;
const PRUNE_DYNAMIC_MAX_CHARACTERS = 240_000;

/** 只读工具：结果在超出预算时可按需折叠。 */
const READ_ONLY_TOOL_PATTERN = /^(list_|read_|search_|web_|query_|get_)/;

/** 按当前请求的 Token 预算推导动态裁剪阈值；未开启 Token 限制时回退默认值。 */
export function resolvePruneThresholdCharacters(messageTokenBudget: number | null): number {
  if (messageTokenBudget === null || !Number.isFinite(messageTokenBudget) || messageTokenBudget <= 0) {
    return PRUNE_MINIMUM_CHARACTERS;
  }
  return Math.min(
    PRUNE_DYNAMIC_MAX_CHARACTERS,
    Math.max(PRUNE_DYNAMIC_MIN_CHARACTERS, Math.floor(messageTokenBudget * 0.65)),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function extractTargetLabel(content: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(content);
    if (!isRecord(parsed)) return undefined;
    if (isRecord(parsed.chapter) && typeof parsed.chapter.title === "string") {
      const id = typeof parsed.chapter.id === "string" ? `（id: ${parsed.chapter.id}）` : "";
      return `章节《${parsed.chapter.title}》${id}`;
    }
    if (isRecord(parsed.character) && typeof parsed.character.name === "string") {
      const id = typeof parsed.character.id === "string" ? `（id: ${parsed.character.id}）` : "";
      return `角色「${parsed.character.name}」${id}`;
    }
    if (isRecord(parsed.entry) && typeof parsed.entry.name === "string") {
      const id = typeof parsed.entry.id === "string" ? `（id: ${parsed.entry.id}）` : "";
      return `世界书「${parsed.entry.name}」${id}`;
    }
    if (isRecord(parsed.note) && typeof parsed.note.title === "string") {
      const id = typeof parsed.note.id === "string" ? `（id: ${parsed.note.id}）` : "";
      return `笔记「${parsed.note.title}」${id}`;
    }
    if (isRecord(parsed.profile) && typeof parsed.profile.name === "string") {
      return `文风「${parsed.profile.name}」`;
    }
    if (typeof parsed.file_name === "string" && parsed.file_name.trim()) {
      return `附件「${parsed.file_name.trim()}」`;
    }
    if (typeof parsed.title === "string" && parsed.title.trim()) {
      return `网页「${parsed.title.trim()}」`;
    }
    if (typeof parsed.final_url === "string" && parsed.final_url.trim()) {
      return `网页 ${parsed.final_url.trim()}`;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function prunedContent(message: AgentMessage): string {
  const characters = message.content.length;
  const name = message.toolName ?? "该工具";
  const target = extractTargetLabel(message.content);
  // 保持合法 JSON：Gemini 的 functionResponse 与 OpenAI 的 tool 消息都按 JSON 解析。
  return JSON.stringify({
    pruned: true,
    tool: name,
    ...(target ? { target } : {}),
    original_characters: characters,
    note: `较早的读取结果已从上下文折叠（原 ${characters} 字符）。如前面步骤已提取所需信息请直接继续，切勿反复重读同一内容；仅在确实缺失关键原文细节时再按需读取。`,
  });
}

function isPrunable(message: AgentMessage): boolean {
  return message.role === "tool" && READ_ONLY_TOOL_PATTERN.test(message.toolName ?? "");
}

export function pruneToolOutputs(
  messages: AgentMessage[],
  options?: { minimumCharacters?: number; keepRecent?: number; targetCharacters?: number },
): AgentMessage[] {
  const minimum = options?.minimumCharacters ?? PRUNE_MINIMUM_CHARACTERS;
  const keepRecent = options?.keepRecent ?? PRUNE_KEEP_RECENT;
  const targetCharacters = options?.targetCharacters ?? minimum;

  const toolIndexes: number[] = [];
  let totalCharacters = 0;
  messages.forEach((message, index) => {
    if (message.role !== "tool") return;
    toolIndexes.push(index);
    totalCharacters += message.content.length;
  });
  if (totalCharacters <= minimum) return messages;

  const candidates = toolIndexes
    .slice(0, Math.max(0, toolIndexes.length - keepRecent))
    .filter((index) => isPrunable(messages[index]) && messages[index].content.length >= PRUNE_SKIP_SMALL_CHARACTERS);
  if (!candidates.length) return messages;

  const replacements = new Map<number, string>();
  let remainingCharacters = totalCharacters;
  for (const index of candidates) {
    if (remainingCharacters <= targetCharacters) break;
    const message = messages[index];
    const placeholder = prunedContent(message);
    if (placeholder.length >= message.content.length) continue;
    replacements.set(index, placeholder);
    remainingCharacters -= message.content.length - placeholder.length;
  }
  if (!replacements.size) return messages;
  return messages.map((message, index) => {
    const replacement = replacements.get(index);
    return replacement === undefined ? message : { ...message, content: replacement };
  });
}
