import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useCallback, useMemo, useState } from "react";
import {
  Alert,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { KeyboardAwareScrollView, KeyboardAvoidingView } from "react-native-keyboard-controller";

import { Button, Card, EmptyState, ErrorNotice, Field, Header, IconButton, Screen, Sheet, SheetBackdrop, SheetHeader } from "@/components/ui";
import { listChapters, listVolumes } from "@/data/repositories";
import {
  createNote,
  createNoteCategory,
  deleteNote,
  deleteNoteCategory,
  listNoteCategories,
  listNotes,
  moveNote,
  noteScope,
  renameNoteCategory,
  updateNote,
} from "@/data/note-repositories";
import type { RootStackParamList } from "@/navigation/types";
import { useAppStore } from "@/store/app-store";
import { colors, radius, spacing, useResolvedScheme } from "@/theme";
import { themedStyles } from "@/themed-styles";
import type { Chapter, Note, NoteCategory, NoteScope, Volume } from "@/types";

type Group = {
  key: string;
  label: string;
  scope: NoteScope;
  volumeId: string | null;
  chapterId: string | null;
  notes: Note[];
};

const SCOPE_LABEL: Record<NoteScope, string> = {
  project: "整书",
  volume: "卷",
  chapter: "章",
};

export function NotesScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const projectId = useAppStore((state) => state.currentProjectId);
  const [allNotes, setNotes] = useState<Note[]>([]);
  const [volumes, setVolumes] = useState<Volume[]>([]);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Note | null>(null);
  const [creatingIn, setCreatingIn] = useState<Group | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [movingNote, setMovingNote] = useState<Note | null>(null);
  const [categories, setCategories] = useState<NoteCategory[]>([]);
  /** 列表筛选：null 全部，"" 未分类，其它为分类 ID。 */
  const [filterCategoryId, setFilterCategoryId] = useState<string | null>(null);
  const [noteCategoryId, setNoteCategoryId] = useState<string | null>(null);
  const [categoryDialog, setCategoryDialog] = useState<{ target: NoteCategory | null } | null>(null);
  const [categoryTitle, setCategoryTitle] = useState("");

  // 订阅明暗：列表、分类胶囊和编辑弹层都按当前配色重渲染。
  useResolvedScheme();

  const load = useCallback(async () => {
    if (!projectId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [nextNotes, nextVolumes, nextChapters, nextCategories] = await Promise.all([
        listNotes(projectId),
        listVolumes(projectId),
        listChapters(projectId),
        listNoteCategories(projectId),
      ]);
      setCategories(nextCategories);
      setFilterCategoryId((current) => (current && !nextCategories.some((category) => category.id === current) ? null : current));
      setNotes(nextNotes);
      setVolumes(nextVolumes);
      setChapters(nextChapters);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useFocusEffect(useCallback(() => {
    void load();
  }, [load]));

  // 三层分组：整书在最前，然后按卷顺序，每卷后面跟它的章。空分组也保留，方便直接在该层级新建。
  const visibleNotes = useMemo(() => (filterCategoryId === null
    ? allNotes
    : allNotes.filter((note) => (note.categoryId ?? "") === filterCategoryId)), [allNotes, filterCategoryId]);

  const groups = useMemo<Group[]>(() => {
    const notes = visibleNotes;
    const chaptersByVolume = new Map<string, Chapter[]>();
    for (const chapter of chapters) {
      const list = chaptersByVolume.get(chapter.volumeId) ?? [];
      list.push(chapter);
      chaptersByVolume.set(chapter.volumeId, list);
    }
    const output: Group[] = [{
      key: "project",
      label: "整书",
      scope: "project",
      volumeId: null,
      chapterId: null,
      notes: notes.filter((note) => noteScope(note) === "project"),
    }];
    for (const volume of volumes) {
      output.push({
        key: `volume:${volume.id}`,
        label: volume.title,
        scope: "volume",
        volumeId: volume.id,
        chapterId: null,
        notes: notes.filter((note) => note.volumeId === volume.id && !note.chapterId),
      });
      for (const chapter of chaptersByVolume.get(volume.id) ?? []) {
        const chapterNotes = notes.filter((note) => note.chapterId === chapter.id);
        if (!chapterNotes.length) continue;
        output.push({
          key: `chapter:${chapter.id}`,
          label: `　${chapter.title}`,
          scope: "chapter",
          volumeId: volume.id,
          chapterId: chapter.id,
          notes: chapterNotes,
        });
      }
    }
    return output;
  }, [visibleNotes, volumes, chapters]);

  const totalNotes = allNotes.length;

  const submitCategory = async () => {
    if (!projectId || !categoryDialog || !categoryTitle.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (categoryDialog.target) await renameNoteCategory(categoryDialog.target.id, categoryTitle);
      else setFilterCategoryId((await createNoteCategory(projectId, categoryTitle)).id);
      setCategoryDialog(null);
      await load();
    } catch (categoryError) {
      setError(categoryError instanceof Error ? categoryError.message : String(categoryError));
    } finally {
      setBusy(false);
    }
  };

  const manageCategory = (category: NoteCategory) => {
    Alert.alert(category.title, "分类只用来归拢笔记，删除分类不会删除其中的笔记。", [
      {
        text: "重命名",
        onPress: () => {
          setCategoryTitle(category.title);
          setCategoryDialog({ target: category });
        },
      },
      {
        text: "删除分类",
        style: "destructive",
        onPress: () => {
          void deleteNoteCategory(category.id)
            .then(load)
            .catch((deleteError) => setError(deleteError instanceof Error ? deleteError.message : String(deleteError)));
        },
      },
      { text: "取消", style: "cancel" },
    ]);
  };

  const openCreate = (group: Group) => {
    setCreatingIn(group);
    setEditing(null);
    setTitle("");
    setContent("");
    setNoteCategoryId(filterCategoryId || null);
  };

  const openEdit = (note: Note) => {
    setEditing(note);
    setCreatingIn(null);
    setTitle(note.title);
    setContent(note.content);
    setNoteCategoryId(note.categoryId);
  };

  const closeEditor = () => {
    if (busy) return;
    setEditing(null);
    setCreatingIn(null);
  };

  const save = async () => {
    if (!projectId || !title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        await updateNote({ id: editing.id, title, content, categoryId: noteCategoryId });
      } else if (creatingIn) {
        await createNote({
          projectId,
          title,
          content,
          volumeId: creatingIn.volumeId,
          chapterId: creatingIn.chapterId,
          categoryId: noteCategoryId,
        });
      }
      closeEditor();
      await load();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = (note: Note) => {
    Alert.alert("删除笔记", `确定删除“${note.title}”？`, [
      { text: "取消", style: "cancel" },
      {
        text: "删除",
        style: "destructive",
        onPress: () => {
          setBusy(true);
          void deleteNote(note.id)
            .then(async () => {
              closeEditor();
              await load();
            })
            .catch((deleteError) => setError(deleteError instanceof Error ? deleteError.message : String(deleteError)))
            .finally(() => setBusy(false));
        },
      },
    ]);
  };

  const applyMove = async (target: Group) => {
    if (!movingNote) return;
    setBusy(true);
    setError(null);
    try {
      await moveNote(movingNote.id, { volumeId: target.volumeId, chapterId: target.chapterId });
      setMovingNote(null);
      await load();
    } catch (moveError) {
      setError(moveError instanceof Error ? moveError.message : String(moveError));
    } finally {
      setBusy(false);
    }
  };

  // 移动目标包含所有卷和所有章，不只是已有笔记的那些分组。
  const moveTargets = useMemo<Group[]>(() => {
    const output: Group[] = [{
      key: "project", label: "整书", scope: "project", volumeId: null, chapterId: null, notes: [],
    }];
    for (const volume of volumes) {
      output.push({
        key: `volume:${volume.id}`, label: volume.title, scope: "volume",
        volumeId: volume.id, chapterId: null, notes: [],
      });
      for (const chapter of chapters.filter((item) => item.volumeId === volume.id)) {
        output.push({
          key: `chapter:${chapter.id}`, label: `　${chapter.title}`, scope: "chapter",
          volumeId: volume.id, chapterId: chapter.id, notes: [],
        });
      }
    }
    return output;
  }, [volumes, chapters]);

  if (!projectId) {
    return (
      <Screen>
        <Header title="笔记" onBack={() => navigation.goBack()} />
        <EmptyState title="请先从书架打开一部作品" />
      </Screen>
    );
  }

  const filterChips = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipStrip}>
      {[{ id: null as string | null, title: "全部" }, { id: "", title: "未分类" }].map((option) => (
        <Pressable key={option.title} onPress={() => setFilterCategoryId(option.id)} style={[styles.chip, filterCategoryId === option.id && styles.chipActive]}>
          <Text style={[styles.chipText, filterCategoryId === option.id && styles.chipTextActive]}>{option.title}</Text>
        </Pressable>
      ))}
      {categories.map((category) => (
        <Pressable
          key={category.id}
          onPress={() => setFilterCategoryId(category.id)}
          onLongPress={() => manageCategory(category)}
          style={[styles.chip, filterCategoryId === category.id && styles.chipActive]}
        >
          <Text style={[styles.chipText, filterCategoryId === category.id && styles.chipTextActive]} numberOfLines={1}>{category.title}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );

  return (
    <Screen>
      <Header
        title="笔记"
        subtitle={totalNotes ? `共 ${totalNotes} 条 · 按整书、卷、章归档` : "按整书、卷、章归档"}
        onBack={() => navigation.goBack()}
        action={(
          <IconButton
            label="新建笔记分类"
            name="folder-open-outline"
            size={20}
            onPress={() => {
              setCategoryTitle("");
              setCategoryDialog({ target: null });
            }}
          />
        )}
      />
      {error ? <View style={styles.errorWrap}><ErrorNotice message={error} onRetry={() => void load()} /></View> : null}
      <FlatList
        data={groups}
        keyExtractor={(item) => item.key}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={(
          <View style={styles.intro}>
            <Card style={styles.hintCard}>
              <View style={styles.hintRow}>
                <Ionicons name="reader-outline" size={20} color={colors.primary} />
                <Text style={styles.hintText}>
                  还没在正文里发生的内容放这里，不要写进世界书——世界书会被当成已经成立的设定。
                </Text>
              </View>
            </Card>
            {filterChips}
            {categories.length ? <Text style={styles.categoryHint}>长按分类可以重命名或删除</Text> : null}
          </View>
        )}
        renderItem={({ item }) => (
          <View style={styles.group}>
            <View style={styles.groupHeader}>
              <Text style={styles.groupLabel} numberOfLines={1}>{item.label.trim()}</Text>
              <Text style={styles.groupScope}>{SCOPE_LABEL[item.scope]}</Text>
              <IconButton label={`在${item.label.trim()}新建笔记`} name="add" size={20} onPress={() => openCreate(item)} />
            </View>
            {item.notes.length ? (
              <Card>
                {item.notes.map((note, index) => (
                  <View key={note.id} style={[styles.noteRow, index > 0 && styles.noteRowDivider]}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => openEdit(note)}
                      style={({ pressed }) => [styles.noteMain, pressed && styles.pressed]}
                    >
                      <View style={styles.noteCopy}>
                        <Text style={styles.noteTitle} numberOfLines={1}>{note.title}</Text>
                        <Text style={styles.noteMeta} numberOfLines={2}>
                          {note.content.trim().slice(0, 90).replace(/\s+/g, " ") || "（空笔记）"}
                        </Text>
                      </View>
                      <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                    </Pressable>
                    <IconButton label="移动笔记" name="swap-vertical" size={18} tint="muted" onPress={() => setMovingNote(note)} />
                  </View>
                ))}
              </Card>
            ) : <Text style={styles.groupEmpty}>还没有笔记</Text>}
          </View>
        )}
      />

      {/*
        编辑弹层：整层包在 KeyboardAvoidingView（height）里，键盘弹出时弹层只占键盘以上的
        高度；内部用焦点感知的 KeyboardAwareScrollView，光标在哪就滚到哪。
        以前这里只是一个普通 ScrollView，键盘一出来下面的正文就被直接盖住。
        弹层里没有遮罩点击关闭，避免打字时误触把正在编辑的内容丢掉。
      */}
      <Modal visible={Boolean(editing || creatingIn)} transparent animationType="slide" onRequestClose={closeEditor}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior="height" automaticOffset>
          <Sheet style={styles.sheet}>
            <SheetHeader
              title={editing ? "编辑笔记" : "新建笔记"}
              subtitle={editing
                ? `归属：${SCOPE_LABEL[noteScope(editing)]}`
                : `归属：${SCOPE_LABEL[creatingIn?.scope ?? "project"]} · ${creatingIn?.label.trim() ?? ""}`}
              actions={<IconButton label="关闭" name="close" tint="muted" onPress={closeEditor} />}
            />
            <KeyboardAwareScrollView
              style={styles.sheetScroll}
              contentContainerStyle={styles.sheetContent}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              bottomOffset={spacing.lg}
              extraKeyboardSpace={spacing.md}
            >
              <Field label="标题" value={title} onChangeText={setTitle} autoFocus={!editing} maxLength={200} returnKeyType="next" />
              <Field label="内容" value={content} onChangeText={setContent} multiline style={styles.contentInput} maxLength={100000} />
              {categories.length ? (
                <>
                  <Text style={styles.fieldLabel}>分类</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipStrip}>
                    <Pressable onPress={() => setNoteCategoryId(null)} style={[styles.chip, !noteCategoryId && styles.chipActive]}>
                      <Text style={[styles.chipText, !noteCategoryId && styles.chipTextActive]}>未分类</Text>
                    </Pressable>
                    {categories.map((category) => (
                      <Pressable key={category.id} onPress={() => setNoteCategoryId(category.id)} style={[styles.chip, noteCategoryId === category.id && styles.chipActive]}>
                        <Text style={[styles.chipText, noteCategoryId === category.id && styles.chipTextActive]} numberOfLines={1}>{category.title}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </>
              ) : null}
              <View style={styles.inlineActions}>
                <Button label={editing ? "保存修改" : "创建笔记"} icon="checkmark" onPress={() => void save()} disabled={busy || !title.trim()} loading={busy} style={styles.grow} />
                {editing ? (
                  <IconButton label="删除笔记" name="trash-outline" tint="danger" size={20} onPress={() => confirmDelete(editing)} />
                ) : null}
              </View>
            </KeyboardAwareScrollView>
          </Sheet>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={Boolean(movingNote)} transparent animationType="slide" onRequestClose={() => setMovingNote(null)}>
        <SheetBackdrop onPress={() => setMovingNote(null)}>
          <Sheet style={styles.sheet}>
            <SheetHeader
              title={`移动“${movingNote?.title ?? ""}”`}
              subtitle="选择新的归属层级"
              actions={<IconButton label="关闭" name="close" tint="muted" onPress={() => setMovingNote(null)} />}
            />
            <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetContent}>
              <Card>
                {moveTargets.map((target, index) => {
                  const current = movingNote
                    && (movingNote.chapterId ?? movingNote.volumeId ?? null) === (target.chapterId ?? target.volumeId ?? null);
                  return (
                    <Pressable
                      key={target.key}
                      disabled={busy || Boolean(current)}
                      onPress={() => void applyMove(target)}
                      style={({ pressed }) => [styles.targetRow, index > 0 && styles.noteRowDivider, pressed && styles.pressed]}
                    >
                      <Text style={styles.targetScope}>{SCOPE_LABEL[target.scope]}</Text>
                      <Text style={styles.targetLabel} numberOfLines={1}>{target.label.trim()}</Text>
                      {current ? <Text style={styles.targetCurrentText}>当前</Text> : null}
                    </Pressable>
                  );
                })}
              </Card>
            </ScrollView>
          </Sheet>
        </SheetBackdrop>
      </Modal>

      <Modal visible={categoryDialog !== null} transparent animationType="fade" onRequestClose={() => setCategoryDialog(null)}>
        <KeyboardAvoidingView style={styles.centeredBackdrop} behavior="height" automaticOffset>
          <View style={styles.dialog}>
            <Text style={styles.dialogTitle}>{categoryDialog?.target ? "重命名分类" : "新建笔记分类"}</Text>
            <Field label="分类名称" value={categoryTitle} onChangeText={setCategoryTitle} autoFocus maxLength={60} placeholder="大纲、伏笔、设定草稿…" returnKeyType="done" onSubmitEditing={() => void submitCategory()} />
            <View style={styles.dialogActions}>
              <Button label="取消" variant="secondary" onPress={() => setCategoryDialog(null)} />
              <Button label="保存" onPress={() => void submitCategory()} disabled={busy || !categoryTitle.trim()} loading={busy} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}

const styles = themedStyles((colors) => StyleSheet.create({
  pressed: { opacity: 0.6 },
  grow: { flex: 1 },
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  errorWrap: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  intro: { gap: spacing.md, paddingBottom: spacing.sm },
  hintCard: { padding: spacing.md },
  hintRow: { flexDirection: "row", gap: spacing.sm },
  hintText: { flex: 1, color: colors.textMuted, fontSize: 13, lineHeight: 19 },
  chipStrip: { gap: spacing.sm, alignItems: "center" },
  chip: {
    minHeight: 32,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    borderRadius: 16,
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: colors.primary, },
  chipText: { color: colors.text, fontSize: 13, fontWeight: "600" },
  chipTextActive: { color: colors.onPrimary },
  categoryHint: { color: colors.textMuted, fontSize: 12 },
  fieldLabel: { color: colors.textMuted, fontSize: 13, fontWeight: "600", paddingHorizontal: spacing.xs },
  group: { marginBottom: spacing.lg },
  groupHeader: { minHeight: 40, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingLeft: spacing.xs },
  groupLabel: { flex: 1, minWidth: 0, color: colors.text, fontSize: 15, fontWeight: "700" },
  groupScope: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  groupEmpty: { color: colors.textMuted, fontSize: 13, paddingVertical: spacing.md, paddingHorizontal: spacing.md },
  noteRow: { flexDirection: "row", alignItems: "center", paddingRight: spacing.xs },
  noteRowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  noteMain: { flex: 1, minWidth: 0, minHeight: 64, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingLeft: spacing.lg, paddingVertical: spacing.md },
  noteCopy: { flex: 1, minWidth: 0, gap: 3 },
  noteTitle: { color: colors.text, fontSize: 15, fontWeight: "600" },
  noteMeta: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  modalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: colors.overlay },
  sheet: { maxHeight: "90%", paddingBottom: spacing.lg },
  // 父层只有 maxHeight，ScrollView 默认不收缩会把超出部分顶出可视区且滚不动，必须允许它收缩。
  sheetScroll: { flexShrink: 1 },
  sheetContent: { gap: spacing.lg, paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xl },
  contentInput: { minHeight: 300 },
  inlineActions: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  targetRow: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg },
  targetScope: { minWidth: 32, color: colors.textMuted, fontSize: 12 },
  targetLabel: { flex: 1, minWidth: 0, color: colors.text, fontSize: 14 },
  targetCurrentText: { color: colors.primary, fontSize: 12, fontWeight: "700" },
  centeredBackdrop: { flex: 1, justifyContent: "center", padding: spacing.lg, backgroundColor: colors.overlay },
  dialog: { gap: spacing.lg, padding: spacing.xl, borderRadius: radius.xl, backgroundColor: colors.surface },
  dialogTitle: { color: colors.text, fontSize: 19, fontWeight: "700", textAlign: "center" },
  dialogActions: { flexDirection: "row", gap: spacing.sm },
}));
