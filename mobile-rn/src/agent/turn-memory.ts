import type { AgentSkill } from "@/settings/config";
import type { ActivatedSkillMemory, ToolDigestEntry, TurnToolMemory } from "@/types";

/**
 * 跨轮精简工具与技能记忆。
 *
 * 手机版不直接跨轮重放原始 tool_calls / tool 消息（不同供应商对思考签名、tool block 格式要求冲突，
 * 且原始章节正文会迅速撑爆上下文）。改为在每条完成的 assistant 消息 metadata 中保存精简记忆：
 * - 已读取/写入的章节、角色、世界书、笔记的 ID、字数与核心摘要（章节保留首尾节选）；
 * - 最近激活的技能 ID/名称（下一轮仍启用时直接注入其指令并声明无需重复 activate_skill）。
 *
 * 纯函数，不依赖 expo 或数据库，可转译后在 Node 中直接断言。
 */

export const MAX_TURN_MEMORY_ENTRIES = 16;
export const MAX_TURN_MEMORY_TOTAL_CHARS = 12_000;
export const MAX_REPLAY_TURNS = 3;
export const MAX_REPLAY_DIGEST_CHARS = 14_000;
export const MAX_REPLAY_SKILLS = 2;
export const MAX_REPLAY_SKILL_INSTRUCTIONS_CHARS = 18_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function clip(value: string, maximum: number): string {
  const normalized = value.trim();
  if (!normalized) return "";
  return normalized.length > maximum ? `${normalized.slice(0, maximum)}…` : normalized;
}

function nonWhitespaceCount(value: string): number {
  return value.replace(/\s/g, "").length;
}

function chapterHeadTailDigest(content: string): string {
  const trimmed = content.trim();
  const charCount = nonWhitespaceCount(trimmed);
  if (!trimmed) return "空章节（0 字）";
  if (trimmed.length <= 1_600) {
    return `共 ${charCount} 字\n${trimmed}`;
  }
  const head = trimmed.slice(0, 420).trimEnd();
  const tail = trimmed.slice(-880).trimStart();
  return `共 ${charCount} 字\n[开头节选] ${head}…\n[结尾节选] …${tail}`;
}

function buildEntryFromToolCall(
  toolName: string,
  args: Record<string, unknown>,
  result: Record<string, unknown>,
): ToolDigestEntry | null {
  if (toolName === "list_chapters" && Array.isArray(result.chapters)) {
    const chapters = result.chapters.filter(isRecord);
    if (!chapters.length) return { tool: toolName, kind: "read", target: "章节列表", digest: "当前项目暂无章节" };
    const tail = chapters.slice(-12);
    const items = tail.map((chapter) => {
      const title = typeof chapter.title === "string" ? chapter.title : "未命名";
      const id = typeof chapter.id === "string" ? chapter.id : "";
      const count = typeof chapter.character_count === "number" ? `，${chapter.character_count}字` : "";
      return `${title}（id: ${id}${count}）`;
    });
    const prefix = chapters.length > tail.length ? `共 ${chapters.length} 章，最近 ${tail.length} 章：` : `共 ${chapters.length} 章：`;
    return { tool: toolName, kind: "read", target: "章节列表", digest: clip(`${prefix}${items.join("；")}`, 1_400) };
  }

  if (toolName === "list_volumes" && Array.isArray(result.volumes)) {
    const volumes = result.volumes.filter(isRecord);
    const items = volumes.slice(0, 12).map((volume) => {
      const title = typeof volume.title === "string" ? volume.title : "未命名";
      const id = typeof volume.id === "string" ? volume.id : "";
      const count = typeof volume.chapter_count === "number" ? `，${volume.chapter_count}章` : "";
      return `${title}（id: ${id}${count}）`;
    });
    return { tool: toolName, kind: "read", target: "卷列表", digest: clip(`共 ${volumes.length} 卷：${items.join("；")}`, 600) };
  }

  if (toolName === "list_characters" && Array.isArray(result.characters)) {
    const characters = result.characters.filter(isRecord);
    if (!characters.length) return { tool: toolName, kind: "read", target: "角色列表", digest: "当前项目暂无角色" };
    const items = characters.slice(0, 20).map((character) => {
      const name = typeof character.name === "string" ? character.name : "未命名";
      const id = typeof character.id === "string" ? character.id : "";
      return `${name}（id: ${id}）`;
    });
    return { tool: toolName, kind: "read", target: "角色列表", digest: clip(`共 ${characters.length} 个角色：${items.join("；")}`, 900) };
  }

  if (toolName === "list_world_entries" && Array.isArray(result.entries)) {
    const entries = result.entries.filter(isRecord);
    if (!entries.length) return { tool: toolName, kind: "read", target: "世界书列表", digest: "当前项目暂无启用世界书条目" };
    const items = entries.slice(0, 20).map((entry) => {
      const name = typeof entry.name === "string" ? entry.name : "未命名";
      const id = typeof entry.id === "string" ? entry.id : "";
      return `${name}（id: ${id}）`;
    });
    return { tool: toolName, kind: "read", target: "世界书列表", digest: clip(`共 ${entries.length} 条：${items.join("；")}`, 900) };
  }

  if (toolName === "list_notes" && Array.isArray(result.notes)) {
    const notes = result.notes.filter(isRecord);
    if (!notes.length) return { tool: toolName, kind: "read", target: "笔记列表", digest: "当前项目暂无笔记" };
    const items = notes.slice(0, 16).map((note) => {
      const title = typeof note.title === "string" ? note.title : "未命名";
      const id = typeof note.id === "string" ? note.id : "";
      return `${title}（id: ${id}）`;
    });
    return { tool: toolName, kind: "read", target: "笔记列表", digest: clip(`共 ${notes.length} 条笔记：${items.join("；")}`, 800) };
  }

  if (toolName === "read_chapter" && isRecord(result.chapter)) {
    const title = typeof result.chapter.title === "string" ? result.chapter.title : "章节";
    const id = typeof result.chapter.id === "string" ? result.chapter.id : undefined;
    const content = typeof result.chapter.content === "string" ? result.chapter.content : "";
    return {
      tool: toolName,
      kind: "read",
      target: `章节《${title}》`,
      targetId: id,
      digest: chapterHeadTailDigest(content),
    };
  }

  if (toolName === "read_character" && isRecord(result.character)) {
    const name = typeof result.character.name === "string" ? result.character.name : "角色";
    const id = typeof result.character.id === "string" ? result.character.id : undefined;
    const description = typeof result.character.description === "string" ? result.character.description : "";
    const relations = Array.isArray(result.relationships)
      ? result.relationships
        .filter(isRecord)
        .slice(0, 8)
        .map((rel) => `${String(rel.with ?? "")}:${String(rel.relationship ?? "")}`)
        .filter(Boolean)
      : [];
    const relationText = relations.length ? `\n关系：${relations.join("、")}` : "";
    return {
      tool: toolName,
      kind: "read",
      target: `角色「${name}」`,
      targetId: id,
      digest: clip(`${description}${relationText}`, 1_000),
    };
  }

  if (toolName === "read_world_entry" && isRecord(result.entry)) {
    const name = typeof result.entry.name === "string" ? result.entry.name : "世界书";
    const id = typeof result.entry.id === "string" ? result.entry.id : undefined;
    const content = typeof result.entry.content === "string" ? result.entry.content : "";
    return {
      tool: toolName,
      kind: "read",
      target: `世界书「${name}」`,
      targetId: id,
      digest: clip(content, 1_000),
    };
  }

  if (toolName === "read_note" && isRecord(result.note)) {
    const title = typeof result.note.title === "string" ? result.note.title : "笔记";
    const id = typeof result.note.id === "string" ? result.note.id : undefined;
    const content = typeof result.note.content === "string" ? result.note.content : "";
    return {
      tool: toolName,
      kind: "read",
      target: `笔记「${title}」`,
      targetId: id,
      digest: clip(content, 1_000),
    };
  }

  if (toolName === "write_chapter" && result.success === true) {
    const title = typeof result.title === "string" ? result.title : "新章节";
    const id = typeof result.chapter_id === "string" ? result.chapter_id : undefined;
    const content = typeof args.content === "string" ? args.content : "";
    const summary = content ? `已新建章节，${chapterHeadTailDigest(content)}` : "已新建章节";
    return {
      tool: toolName,
      kind: "write",
      target: `章节《${title}》`,
      targetId: id,
      digest: clip(summary, 1_100),
    };
  }

  if (toolName === "edit_chapter" && result.success === true) {
    const title = typeof result.title === "string" ? result.title : "章节";
    const id = typeof result.chapter_id === "string" ? result.chapter_id : undefined;
    const fullContent = typeof args.content === "string" ? args.content : "";
    const newSegment = typeof args.new_content === "string" ? args.new_content : "";
    const replacements = typeof result.replacements === "number" ? result.replacements : undefined;
    const digest = fullContent
      ? `已重写章节，${chapterHeadTailDigest(fullContent)}`
      : replacements !== undefined
        ? `已局部修改（替换 ${replacements} 处）${newSegment ? `，新片段：${clip(newSegment, 400)}` : ""}`
        : "已更新章节标题或内容";
    return {
      tool: toolName,
      kind: "write",
      target: `章节《${title}》`,
      targetId: id,
      digest: clip(digest, 1_100),
    };
  }

  if ((toolName === "create_character" || toolName === "edit_character") && result.success === true) {
    const name = typeof result.name === "string" ? result.name : "角色";
    const id = typeof result.character_id === "string" ? result.character_id : undefined;
    const desc = typeof args.description === "string" ? clip(args.description, 450) : "";
    return {
      tool: toolName,
      kind: "write",
      target: `角色「${name}」`,
      targetId: id,
      digest: `${toolName === "create_character" ? "已创建" : "已更新"}角色${desc ? `：${desc}` : ""}`,
    };
  }

  if ((toolName === "create_world_entry" || toolName === "edit_world_entry") && result.success === true) {
    const title = typeof result.title === "string" ? result.title : "世界书";
    const id = typeof result.entry_id === "string" ? result.entry_id : undefined;
    const content = typeof args.content === "string" ? clip(args.content, 450) : "";
    return {
      tool: toolName,
      kind: "write",
      target: `世界书「${title}」`,
      targetId: id,
      digest: `${toolName === "create_world_entry" ? "已创建" : "已更新"}世界书条目${content ? `：${content}` : ""}`,
    };
  }

  if ((toolName === "write_note" || toolName === "edit_note") && result.success === true) {
    const title = typeof result.title === "string" ? result.title : "笔记";
    const id = typeof result.note_id === "string" ? result.note_id : undefined;
    const content = typeof args.content === "string" ? clip(args.content, 450) : "";
    return {
      tool: toolName,
      kind: "write",
      target: `笔记「${title}」`,
      targetId: id,
      digest: `${toolName === "write_note" ? "已创建" : "已更新"}笔记${content ? `：${content}` : ""}`,
    };
  }

  if (toolName === "delegate_agent" && typeof result.result === "string") {
    const agentName = typeof result.agent_name === "string" ? result.agent_name : "子智能体";
    const agentId = typeof result.agent_id === "string" ? result.agent_id : undefined;
    return {
      tool: toolName,
      kind: "delegate",
      target: `子智能体「${agentName}」`,
      targetId: agentId,
      digest: clip(result.result, 1_200),
    };
  }

  if ((toolName === "search_chapters" || toolName === "search_knowledge") && Array.isArray(result.results)) {
    const query = typeof args.query === "string" ? args.query : "";
    const hits = result.results
      .filter(isRecord)
      .slice(0, 5)
      .map((item) => {
        const title = typeof item.title === "string" ? item.title : "";
        const id = typeof item.id === "string" ? item.id : typeof item.source_id === "string" ? item.source_id : "";
        const excerpt = typeof item.excerpt === "string"
          ? item.excerpt
          : typeof item.content === "string"
            ? item.content
            : "";
        return `${title}${id ? `（id: ${id}）` : ""}：${clip(excerpt, 140)}`;
      });
    return {
      tool: toolName,
      kind: "read",
      target: `检索「${clip(query, 40)}」`,
      digest: hits.length ? clip(hits.join("\n"), 700) : "未找到匹配结果",
    };
  }

  return null;
}

function entryKey(entry: ToolDigestEntry): string {
  // 对同一对象的读/写按 targetId 归并，保证最新写入或读取覆盖旧版本。
  if (entry.targetId) {
    if (entry.tool === "read_chapter" || entry.tool === "write_chapter" || entry.tool === "edit_chapter") {
      return `chapter:${entry.targetId}`;
    }
    if (entry.tool === "read_character" || entry.tool === "create_character" || entry.tool === "edit_character") {
      return `character:${entry.targetId}`;
    }
    if (entry.tool === "read_world_entry" || entry.tool === "create_world_entry" || entry.tool === "edit_world_entry") {
      return `world:${entry.targetId}`;
    }
    if (entry.tool === "read_note" || entry.tool === "write_note" || entry.tool === "edit_note") {
      return `note:${entry.targetId}`;
    }
    return `${entry.tool}:${entry.targetId}`;
  }
  return `${entry.tool}:${entry.target ?? ""}`;
}

export function createTurnMemoryCollector() {
  const skills: ActivatedSkillMemory[] = [];
  const entries = new Map<string, ToolDigestEntry>();

  return {
    recordSkill(skill: ActivatedSkillMemory): void {
      const existingIndex = skills.findIndex((item) => item.id === skill.id);
      if (existingIndex >= 0) skills.splice(existingIndex, 1);
      skills.push({ id: skill.id, name: skill.name });
    },

    recordToolResult(toolName: string, args: Record<string, unknown>, result: Record<string, unknown>): void {
      if (toolName === "activate_skill") {
        if (typeof result.skill_id === "string" && typeof result.skill_name === "string") {
          this.recordSkill({ id: result.skill_id, name: result.skill_name });
        }
        return;
      }
      const entry = buildEntryFromToolCall(toolName, args, result);
      if (!entry) return;
      const key = entryKey(entry);
      // 重新插入以维持最新顺序在末尾。
      entries.delete(key);
      entries.set(key, entry);
    },

    build(): TurnToolMemory | undefined {
      if (!skills.length && !entries.size) return undefined;
      const ordered = [...entries.values()];
      const bounded: ToolDigestEntry[] = [];
      let totalChars = 0;
      for (let index = ordered.length - 1; index >= 0 && bounded.length < MAX_TURN_MEMORY_ENTRIES; index -= 1) {
        const item = ordered[index];
        const size = item.digest.length + (item.target?.length ?? 0) + (item.targetId?.length ?? 0);
        if (bounded.length > 0 && totalChars + size > MAX_TURN_MEMORY_TOTAL_CHARS) continue;
        bounded.unshift(item);
        totalChars += size;
      }
      return {
        version: 1,
        activatedSkills: skills.slice(-4),
        entries: bounded,
      };
    },
  };
}

export function parseTurnMemory(value: unknown): TurnToolMemory | null {
  if (!isRecord(value) || value.version !== 1) return null;
  const activatedSkills = Array.isArray(value.activatedSkills)
    ? value.activatedSkills.flatMap((item) => isRecord(item)
      && typeof item.id === "string" && item.id.trim()
      && typeof item.name === "string" && item.name.trim()
      ? [{ id: item.id, name: item.name }]
      : [])
    : [];
  const entries: ToolDigestEntry[] = Array.isArray(value.entries)
    ? value.entries.flatMap<ToolDigestEntry>((item) => {
      if (!isRecord(item) || typeof item.tool !== "string" || !item.tool.trim()) return [];
      const kind = item.kind === "read" || item.kind === "write" || item.kind === "delegate" ? item.kind : null;
      if (!kind || typeof item.digest !== "string" || !item.digest.trim()) return [];
      return [{
        tool: item.tool,
        kind,
        ...(typeof item.target === "string" && item.target ? { target: item.target } : {}),
        ...(typeof item.targetId === "string" && item.targetId ? { targetId: item.targetId } : {}),
        digest: item.digest,
      }];
    })
    : [];
  if (!activatedSkills.length && !entries.length) return null;
  return { version: 1, activatedSkills, entries };
}

/** 从 agent.pendingConsistency 的 JSON 字符串中提取外部刚修改过的章节 ID。 */
export function extractModifiedChapterId(consistencyReason: string | null): string | null {
  if (!consistencyReason) return null;
  try {
    const parsed: unknown = JSON.parse(consistencyReason);
    if (isRecord(parsed) && typeof parsed.chapterId === "string" && parsed.chapterId.trim()) {
      return parsed.chapterId.trim();
    }
  } catch {
    return null;
  }
  return null;
}

export interface FormattedCrossTurnMemory {
  memorySection: string | null;
  skillSection: string | null;
  preActivatedSkillIds: Set<string>;
}

/**
 * 聚合最近若干轮 assistant 消息中的精简工具/技能记忆，生成可注入系统提示词的片段。
 * 所有输出严格受字符预算限制，并自动对外部刚修改的章节做失效提醒。
 */
export function formatCrossTurnMemoryForPrompt(input: {
  memories: readonly TurnToolMemory[];
  availableSkills: readonly AgentSkill[];
  skipSkillIds?: ReadonlySet<string>;
  modifiedChapterId?: string | null;
  maxDigestChars?: number;
  maxSkillChars?: number;
}): FormattedCrossTurnMemory {
  const recent = input.memories.slice(-MAX_REPLAY_TURNS);
  if (!recent.length) {
    return { memorySection: null, skillSection: null, preActivatedSkillIds: new Set() };
  }

  const maxDigestChars = input.maxDigestChars ?? MAX_REPLAY_DIGEST_CHARS;
  const maxSkillChars = input.maxSkillChars ?? MAX_REPLAY_SKILL_INSTRUCTIONS_CHARS;

  const mergedEntries = new Map<string, ToolDigestEntry>();
  const recentSkillIds: string[] = [];
  for (const memory of recent) {
    for (const entry of memory.entries) {
      const key = entryKey(entry);
      mergedEntries.delete(key);
      mergedEntries.set(key, entry);
    }
    for (const skill of memory.activatedSkills) {
      const idx = recentSkillIds.indexOf(skill.id);
      if (idx >= 0) recentSkillIds.splice(idx, 1);
      recentSkillIds.push(skill.id);
    }
  }

  // 组装跨轮工具/读取摘要（优先保留最新条目）。
  const formattedLines: string[] = [];
  let usedDigestChars = 0;
  const orderedEntries = [...mergedEntries.values()];
  for (let index = orderedEntries.length - 1; index >= 0; index -= 1) {
    const entry = orderedEntries[index];
    const isStaleChapter = Boolean(
      input.modifiedChapterId
      && entry.targetId === input.modifiedChapterId
      && entry.kind === "read"
      && entry.tool === "read_chapter",
    );
    const label = [
      entry.target || entry.tool,
      entry.targetId ? `id: ${entry.targetId}` : "",
    ].filter(Boolean).join(" · ");
    const body = isStaleChapter
      ? `（该章节在编辑器中有外部变动，如需最新正文请直接用 id: ${entry.targetId} 调用 read_chapter）`
      : entry.digest;
    const block = `- [${entry.tool}] ${label}\n  ${body.replace(/\n/g, "\n  ")}`;
    if (formattedLines.length > 0 && usedDigestChars + block.length > maxDigestChars) continue;
    if (block.length > maxDigestChars) {
      formattedLines.unshift(clip(block, maxDigestChars));
      usedDigestChars = maxDigestChars;
      break;
    }
    formattedLines.unshift(block);
    usedDigestChars += block.length;
  }

  const memorySection = formattedLines.length
    ? [
      "# 本会话近期已读取与操作记忆（跨轮保留）",
      "以下是最近几轮对话中已获取的作品 ID、字数、设定摘要与写操作记录。若信息已足够请直接使用，不要重复调用 list_* 或重读相同内容；若需精确局部替换且下方仅有首尾节选，或章节标注了外部变动，请直接用已知 ID 调用 read_chapter。",
      formattedLines.join("\n"),
    ].join("\n")
    : null;

  // 组装最近激活的技能指令（最多 MAX_REPLAY_SKILLS 个且受字符预算保护）。
  const skillById = new Map(input.availableSkills.map((skill) => [skill.id, skill]));
  const preActivatedSkillIds = new Set<string>();
  const skillBlocks: string[] = [];
  let usedSkillChars = 0;
  for (let index = recentSkillIds.length - 1; index >= 0 && skillBlocks.length < MAX_REPLAY_SKILLS; index -= 1) {
    const id = recentSkillIds[index];
    if (input.skipSkillIds?.has(id)) continue;
    const skill = skillById.get(id);
    if (!skill || !skill.enabled) continue;
    if (skill.instructions.length > maxSkillChars) continue;
    if (skillBlocks.length > 0 && usedSkillChars + skill.instructions.length > maxSkillChars) continue;
    preActivatedSkillIds.add(skill.id);
    skillBlocks.unshift(`## 已激活技能：${skill.name}（${skill.id}）\n${skill.instructions}`);
    usedSkillChars += skill.instructions.length;
  }

  const skillSection = skillBlocks.length
    ? [
      "# 本会话近期已激活技能",
      "以下技能已在最近对话中激活，完整指令已保留在下方；如本轮继续相关工作请直接遵循，无需重复调用 activate_skill。",
      skillBlocks.join("\n\n"),
    ].join("\n\n")
    : null;

  return { memorySection, skillSection, preActivatedSkillIds };
}
