import { getNote, listNoteCategories, listNotes } from "@/data/note-repositories";
import { getChapter, listChapters, listVolumes } from "@/data/repositories";
import type { Chapter, Note, NoteCategory, Volume } from "@/types";

import { lookupReferenceCandidates, resolveNamedRecord } from "./tool-helpers";

/**
 * 按 ID 或标题/名称解析当前作品内的章节、笔记、卷与笔记分类。
 *
 * 模型经常把标题当成 ID 传给 edit_chapter / edit_note 这类原先只收 ID 的参数，
 * 或给 ID 带上引号、换行；以前直接按 ID 查询会报「未找到章节 / 未找到笔记」，
 * 表现为助手时好时坏地找不到刚创建或刚保存的内容。这里统一先按 ID 精确查，
 * 再按标题/名称解析，并沿用同名冲突时列出候选 ID 的错误提示。
 */

function resolveByTitle<T extends { id: string }>(
  candidates: readonly string[],
  items: readonly T[],
  label: (item: T) => string,
  kind: string,
): T {
  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      return resolveNamedRecord(items, candidate, label, kind);
    } catch (error) {
      lastError = error;
      // 同名歧义有唯一正确提示（列出候选 ID），不要用后一个候选把它盖掉。
      if (error instanceof Error && error.message.startsWith("找到多个同名")) throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`未找到${kind}`);
}

export async function resolveChapterReference(projectId: string, reference: string): Promise<Chapter> {
  const candidates = lookupReferenceCandidates(reference);
  if (!candidates.length) throw new Error("未找到章节");
  for (const candidate of candidates) {
    const direct = await getChapter(candidate);
    if (direct && direct.projectId === projectId) return direct;
  }
  return resolveByTitle(candidates, await listChapters(projectId), (chapter) => chapter.title, "章节");
}

export async function resolveNoteReference(projectId: string, reference: string): Promise<Note> {
  const candidates = lookupReferenceCandidates(reference);
  if (!candidates.length) throw new Error("未找到笔记");
  for (const candidate of candidates) {
    const direct = await getNote(candidate);
    if (direct && direct.projectId === projectId) return direct;
  }
  return resolveByTitle(candidates, await listNotes(projectId), (note) => note.title, "笔记");
}

export async function resolveVolumeReference(projectId: string, reference: string): Promise<Volume> {
  const candidates = lookupReferenceCandidates(reference);
  if (!candidates.length) throw new Error("未找到卷");
  return resolveByTitle(candidates, await listVolumes(projectId), (volume) => volume.title, "卷");
}

export async function resolveNoteCategoryReference(projectId: string, reference: string): Promise<NoteCategory> {
  const candidates = lookupReferenceCandidates(reference);
  if (!candidates.length) throw new Error("未找到笔记分类");
  return resolveByTitle(candidates, await listNoteCategories(projectId), (category) => category.title, "笔记分类");
}
