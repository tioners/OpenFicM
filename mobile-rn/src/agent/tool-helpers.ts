/**
 * 工具返回格式与按名解析的纯函数辅助模块。
 * 不依赖 Expo 或 SQLite，便于在 Node 回归测试中直接断言。
 */

export const LIST_CHAPTERS_PREVIEW_MAX_CHARS = 180;
export const LIST_CHAPTERS_PREVIEW_TOTAL_BUDGET = 12_000;
export const LIST_WORLD_PREVIEW_MAX_CHARS = 200;
export const LIST_WORLD_PREVIEW_TOTAL_BUDGET = 12_000;

/** 与编辑器 writing-screen.tsx 一致的字数统计（去除空白字符）。 */
export function countNonWhitespace(text: string): number {
  return text.replace(/\s/g, "").length;
}

export function compactPreview(text: string, maxLength: number): string {
  const normalized = text.trim().replace(/\s+/g, " ");
  if (!normalized) return "";
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength)}…` : normalized;
}

export interface ChapterListInput {
  id: string;
  title: string;
  volumeId: string;
  orderIndex: number;
  content: string;
  updatedAt: string;
}

export interface ChapterListOutput {
  id: string;
  title: string;
  volumeId: string;
  orderIndex: number;
  character_count: number;
  preview?: string;
  updatedAt: string;
}

/**
 * 组装 list_chapters 返回项：每章都带精确字数，预览优先分配给最近章节并在总预算内截断，
 * 避免几百章长书仅列目录就撑爆上下文。
 */
export function buildChapterListItems(
  chapters: readonly ChapterListInput[],
  options?: { maxPreviewChars?: number; totalPreviewBudget?: number },
): ChapterListOutput[] {
  const maxChars = options?.maxPreviewChars ?? LIST_CHAPTERS_PREVIEW_MAX_CHARS;
  let remainingBudget = options?.totalPreviewBudget ?? LIST_CHAPTERS_PREVIEW_TOTAL_BUDGET;
  const previews = new Array<string>(chapters.length).fill("");
  for (let index = chapters.length - 1; index >= 0; index -= 1) {
    if (remainingBudget <= 0) break;
    const preview = compactPreview(chapters[index].content, Math.min(maxChars, remainingBudget));
    if (!preview) continue;
    previews[index] = preview;
    remainingBudget -= preview.length;
  }
  return chapters.map((chapter, index) => ({
    id: chapter.id,
    title: chapter.title,
    volumeId: chapter.volumeId,
    orderIndex: chapter.orderIndex,
    character_count: countNonWhitespace(chapter.content),
    ...(previews[index] ? { preview: previews[index] } : {}),
    updatedAt: chapter.updatedAt,
  }));
}

export interface WorldEntryListInput {
  id: string;
  uid: number;
  name: string;
  content: string;
  tokenCount: number;
  isEnabled: boolean;
  updatedAt: string;
}

export interface WorldEntryListOutput {
  id: string;
  uid: number;
  name: string;
  character_count: number;
  preview?: string;
  token_count: number;
  updated_at: string;
}

export function buildWorldEntryListItems(
  entries: readonly WorldEntryListInput[],
  options?: { maxPreviewChars?: number; totalPreviewBudget?: number },
): WorldEntryListOutput[] {
  const maxChars = options?.maxPreviewChars ?? LIST_WORLD_PREVIEW_MAX_CHARS;
  let remainingBudget = options?.totalPreviewBudget ?? LIST_WORLD_PREVIEW_TOTAL_BUDGET;
  return entries
    .filter((entry) => entry.isEnabled)
    .map((entry) => {
      let preview = "";
      if (remainingBudget > 0) {
        preview = compactPreview(entry.content, Math.min(maxChars, remainingBudget));
        remainingBudget -= preview.length;
      }
      return {
        id: entry.id,
        uid: entry.uid,
        name: entry.name,
        character_count: countNonWhitespace(entry.content),
        ...(preview ? { preview } : {}),
        token_count: entry.tokenCount,
        updated_at: entry.updatedAt,
      };
    });
}

const WRAPPED_REFERENCE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["`", "`"], ['"', '"'], ["'", "'"], ["“", "”"], ["‘", "’"], ["「", "」"], ["『", "』"],
];

/**
 * 把模型传入的引用（ID 或标题/名称）整理成依次尝试的候选值：
 * 先保留原样 trim，再逐层剥掉成对包裹的引号或反引号。
 * 模型偶尔会输出 `"id"`、`“章节标题”` 这类带装饰的字符串，按原样查询会误报未找到。
 */
export function lookupReferenceCandidates(value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed) return [];
  const candidates = [trimmed];
  let unwrapped = trimmed;
  for (let depth = 0; depth < 3; depth += 1) {
    const pair = WRAPPED_REFERENCE_PAIRS.find(([open, close]) =>
      unwrapped.length >= open.length + close.length + 1
      && unwrapped.startsWith(open)
      && unwrapped.endsWith(close));
    if (!pair) break;
    unwrapped = unwrapped.slice(pair[0].length, unwrapped.length - pair[1].length).trim();
    if (!unwrapped) break;
    if (!candidates.includes(unwrapped)) candidates.push(unwrapped);
  }
  return candidates;
}

/**
 * 按 ID 或名称/标题解析本作品内的唯一条目：
 * 1) 先精确匹配 ID；
 * 2) 再精确匹配去首尾空白后的名称；
 * 3) 最后尝试大小写不敏感匹配。
 * 若存在多个同名条目，返回明确歧义错误并列出候选 ID，避免读错对象。
 */
export function resolveNamedRecord<T extends { id: string }>(
  items: readonly T[],
  reference: string,
  getLabel: (item: T) => string,
  kindLabel: string,
): T {
  const query = reference.trim();
  if (!query) throw new Error(`未找到${kindLabel}`);
  const byId = items.find((item) => item.id === query);
  if (byId) return byId;

  const exactMatches = items.filter((item) => getLabel(item).trim() === query);
  if (exactMatches.length === 1) return exactMatches[0];
  if (exactMatches.length > 1) {
    const candidates = exactMatches.slice(0, 5).map((item) => `${getLabel(item)}（id: ${item.id}）`).join("、");
    throw new Error(`找到多个同名${kindLabel}“${query}”，请改用 ID 指定：${candidates}`);
  }

  const lower = query.toLowerCase();
  const ciMatches = items.filter((item) => getLabel(item).trim().toLowerCase() === lower);
  if (ciMatches.length === 1) return ciMatches[0];
  if (ciMatches.length > 1) {
    const candidates = ciMatches.slice(0, 5).map((item) => `${getLabel(item)}（id: ${item.id}）`).join("、");
    throw new Error(`找到多个同名${kindLabel}“${query}”，请改用 ID 指定：${candidates}`);
  }

  throw new Error(`未找到${kindLabel}`);
}
