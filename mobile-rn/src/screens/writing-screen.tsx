import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Modal,
  Pressable,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";

import { Button, Card, EmptyState, ErrorNotice, Field, Header, IconButton, Screen, Sheet, SheetBackdrop, SheetHeader } from "@/components/ui";
import { StyleProfilePickerSheet } from "@/components/style-profile-picker";
import { exportNovel, type ExportScope } from "@/lib/export";
import { styleProfileLabel } from "@/lib/style-label";
import { countNotesUnder, deleteNotesUnder } from "@/data/note-repositories";
import {
  createChapter,
  createVolume,
  deleteChapter,
  deleteVolume,
  getProject,
  getSetting,
  listChapters,
  listVolumes,
  renameChapter,
  renameVolume,
  saveChapter,
} from "@/data/repositories";
import {
  getPendingChapterStyleEvolution,
  markChapterStyleEvolved,
  recordLatestAuthorRevision,
} from "@/data/chapter-draft-repositories";
import {
  getActiveStyleProfile,
  setActiveStyleProfile,
} from "@/data/style-repositories";
import { resolveModelSelection } from "@/llm/selection";
import { evolveAuthorStyle } from "@/settings/lorn-style-plugin";
import { listStyleProfileOptions, type StyleProfileOption } from "@/style/profile-options";
import { useAppStore } from "@/store/app-store";
import { colors, radius, spacing, useResolvedScheme } from "@/theme";
import { themedStyles } from "@/themed-styles";
import type { Chapter, ChapterDraftSnapshot, Project, StyleProfile, Volume } from "@/types";

const AUTO_SAVE_DELAY_MS = 1_000;

type DraftState = {
  chapterId: string;
  title: string;
  content: string;
  dirty: boolean;
  version: number;
};

type DirectoryTarget =
  | { kind: "volume"; volume: Volume }
  | { kind: "chapter"; chapter: Chapter };

type NameDialog =
  | { kind: "create-volume" }
  | { kind: "rename-volume"; volume: Volume }
  | { kind: "create-chapter"; volume: Volume }
  | { kind: "rename-chapter"; chapter: Chapter };

export function WritingScreen() {
  const projectId = useAppStore((state) => state.currentProjectId);
  const currentChapterId = useAppStore((state) => state.currentChapterId);
  const setCurrentChapter = useAppStore((state) => state.setCurrentChapter);
  const refreshData = useAppStore((state) => state.refreshData);
  const revision = useAppStore((state) => state.dataRevision);
  const [project, setProject] = useState<Project | null>(null);
  const [volumes, setVolumes] = useState<Volume[]>([]);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [autoSaveDelay, setAutoSaveDelay] = useState(AUTO_SAVE_DELAY_MS);
  const [editorFontSize, setEditorFontSize] = useState(17);
  const [chapterPickerVisible, setChapterPickerVisible] = useState(false);
  const [directoryTarget, setDirectoryTarget] = useState<DirectoryTarget | null>(null);
  const [nameDialog, setNameDialog] = useState<NameDialog | null>(null);
  const [nameValue, setNameValue] = useState("");
  const [nameSaving, setNameSaving] = useState(false);
  const [exportPickerVisible, setExportPickerVisible] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [styleOptions, setStyleOptions] = useState<StyleProfileOption[]>([]);
  const [activeStyleProfile, setActiveStyleProfileState] = useState<StyleProfile | null>(null);
  const [stylePickerVisible, setStylePickerVisible] = useState(false);
  const [pendingEvolution, setPendingEvolution] = useState<ChapterDraftSnapshot | null>(null);
  const [evolvingStyle, setEvolvingStyle] = useState(false);
  const draftRef = useRef<DraftState>({ chapterId: "", title: "", content: "", dirty: false, version: 0 });
  const savingRef = useRef(false);
  const previewScrollRef = useRef<ScrollView>(null);
  const persistDraftRef = useRef<(force: boolean) => Promise<boolean>>(async () => true);

  useEffect(() => {
    void Promise.all([
      getSetting("general.autoSaveDelay"),
      getSetting("general.editorFontSize"),
    ]).then(([delayValue, fontValue]) => {
      const delay = Number(delayValue);
      const fontSize = Number(fontValue);
      if (Number.isInteger(delay) && delay >= 250 && delay <= 10_000) setAutoSaveDelay(delay);
      if (Number.isFinite(fontSize) && fontSize >= 14 && fontSize <= 28) setEditorFontSize(fontSize);
    }).catch((settingsError) => {
      setError(settingsError instanceof Error ? settingsError.message : String(settingsError));
    });
  }, []);

  const activeChapter = useMemo(
    () => chapters.find((chapter) => chapter.id === currentChapterId) ?? chapters[0] ?? null,
    [chapters, currentChapterId],
  );

  const activeVolume = useMemo(
    () => volumes.find((volume) => volume.id === activeChapter?.volumeId) ?? null,
    [activeChapter?.volumeId, volumes],
  );

  const directorySections = useMemo(() => {
    const grouped = new Map<string, Chapter[]>();
    for (const chapter of chapters) {
      const items = grouped.get(chapter.volumeId) ?? [];
      items.push(chapter);
      grouped.set(chapter.volumeId, items);
    }
    return volumes.map((volume) => ({ volume, data: grouped.get(volume.id) ?? [] }));
  }, [chapters, volumes]);

  // 阅读顺序（卷序 → 章序）拍平后的章节，用于“上一章 / 下一章”快捷切换。
  const orderedChapters = useMemo(() => directorySections.flatMap((section) => section.data), [directorySections]);
  const activeChapterIndex = activeChapter ? orderedChapters.findIndex((chapter) => chapter.id === activeChapter.id) : -1;
  const previousChapter = activeChapterIndex > 0 ? orderedChapters[activeChapterIndex - 1] : null;
  const nextChapter = activeChapterIndex >= 0 && activeChapterIndex < orderedChapters.length - 1
    ? orderedChapters[activeChapterIndex + 1]
    : null;
  // 订阅明暗：标题栏、章节栏和预览正文都按当前配色重渲染。
  useResolvedScheme();

  useEffect(() => {
    let cancelled = false;
    if (!projectId) {
      setProject(null);
      setVolumes([]);
      setChapters([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    void Promise.all([
      getProject(projectId),
      listVolumes(projectId),
      listChapters(projectId),
      listStyleProfileOptions(projectId),
      getActiveStyleProfile(projectId),
    ])
      .then(([nextProject, nextVolumes, nextChapters, nextStyleOptions, nextActiveStyle]) => {
        if (cancelled) return;
        setProject(nextProject);
        setVolumes(nextVolumes);
        setChapters(nextChapters);
        setStyleOptions(nextStyleOptions);
        setActiveStyleProfileState(nextActiveStyle);
        const selectedId = useAppStore.getState().currentChapterId;
        if (!selectedId || !nextChapters.some((chapter) => chapter.id === selectedId)) {
          setCurrentChapter(nextChapters[0]?.id ?? null);
        }
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : String(loadError));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, revision, setCurrentChapter]);

  useEffect(() => {
    if (!activeChapter || (draftRef.current.chapterId === activeChapter.id && draftRef.current.dirty)) return;
    setTitle(activeChapter.title);
    setContent(activeChapter.content);
    setSavedAt(null);
    setDirty(false);
    draftRef.current = {
      chapterId: activeChapter.id,
      title: activeChapter.title,
      content: activeChapter.content,
      dirty: false,
      version: draftRef.current.version + 1,
    };
    void getPendingChapterStyleEvolution(activeChapter.id)
      .then(setPendingEvolution)
      .catch((snapshotError) => setError(snapshotError instanceof Error ? snapshotError.message : String(snapshotError)));
  }, [activeChapter?.id, activeChapter?.updatedAt]);

  useEffect(() => {
    setEditing(false);
  }, [activeChapter?.id]);

  const clearDraft = () => {
    setTitle("");
    setContent("");
    setSavedAt(null);
    setDirty(false);
    draftRef.current = {
      chapterId: "",
      title: "",
      content: "",
      dirty: false,
      version: draftRef.current.version + 1,
    };
  };

  const persistDraft = async (force: boolean): Promise<boolean> => {
    const draft = draftRef.current;
    if (!draft.chapterId || (!force && !draft.dirty)) return true;
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const nextTitle = draft.title.trim() || "未命名章节";
      await saveChapter(draft.chapterId, nextTitle, draft.content);
      const snapshot = await recordLatestAuthorRevision(draft.chapterId, draft.content);
      const updatedAt = new Date().toISOString();
      const savedTime = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      setChapters((current) => current.map((chapter) => chapter.id === draft.chapterId
        ? { ...chapter, title: nextTitle, content: draft.content, updatedAt }
        : chapter));
      if (draftRef.current.chapterId === draft.chapterId && draftRef.current.version === draft.version) {
        setTitle(nextTitle);
        draftRef.current = { ...draftRef.current, title: nextTitle, dirty: false };
        setDirty(false);
      }
      setSavedAt(savedTime);
      setPendingEvolution(snapshot?.status === "revised" && snapshot.authorRevision !== snapshot.aiDraft ? snapshot : null);
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  useEffect(() => {
    persistDraftRef.current = persistDraft;
  });

  useEffect(() => {
    if (!dirty || saving) return;
    const timeout = setTimeout(() => {
      void persistDraft(false);
    }, autoSaveDelay);
    return () => clearTimeout(timeout);
  }, [dirty, title, content, activeChapter?.id, autoSaveDelay, saving]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") void persistDraftRef.current(false);
    });
    return () => {
      subscription.remove();
      void persistDraftRef.current(false);
    };
  }, []);

  const updateDraft = (nextTitle: string, nextContent: string) => {
    setTitle(nextTitle);
    setContent(nextContent);
    setSavedAt(null);
    setDirty(true);
    draftRef.current = {
      chapterId: activeChapter?.id ?? draftRef.current.chapterId,
      title: nextTitle,
      content: nextContent,
      dirty: true,
      version: draftRef.current.version + 1,
    };
  };

  const selectChapter = async (chapterId: string) => {
    if (chapterId === activeChapter?.id) {
      setChapterPickerVisible(false);
      return;
    }
    if (savingRef.current) {
      setError("章节正在保存，请稍后再切换");
      return;
    }
    if (!await persistDraft(false)) return;
    setCurrentChapter(chapterId);
    setChapterPickerVisible(false);
    // 切章后让预览回到开头，否则会停在上一章的滚动位置。
    previewScrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  // 上一章 / 下一章：和目录里选章走同一条路径，保存与切换规则完全一致。
  const goToAdjacentChapter = (chapter: Chapter | null) => {
    if (!chapter) return;
    void selectChapter(chapter.id);
  };

  const openNameDialog = async (dialog: NameDialog, initialValue: string) => {
    if (savingRef.current) {
      setError("章节正在保存，请稍后再操作");
      return;
    }
    if (!await persistDraft(false)) return;
    setDirectoryTarget(null);
    setChapterPickerVisible(false);
    setNameValue(initialValue);
    setNameDialog(dialog);
  };

  const submitNameDialog = async () => {
    if (!projectId || !nameDialog || !nameValue.trim()) return;
    setNameSaving(true);
    setError(null);
    try {
      if (nameDialog.kind === "create-volume") {
        const volume = await createVolume(projectId, nameValue);
        setVolumes((current) => [...current, volume].sort((left, right) => left.orderIndex - right.orderIndex));
      } else if (nameDialog.kind === "rename-volume") {
        const volume = await renameVolume(nameDialog.volume.id, nameValue);
        setVolumes((current) => current.map((item) => item.id === volume.id ? volume : item));
      } else if (nameDialog.kind === "create-chapter") {
        const chapter = await createChapter(projectId, nameDialog.volume.id, nameValue);
        setChapters((current) => [...current, chapter]);
        setCurrentChapter(chapter.id);
      } else {
        const chapter = await renameChapter(nameDialog.chapter.id, nameValue);
        setChapters((current) => current.map((item) => item.id === chapter.id ? chapter : item));
        if (activeChapter?.id === chapter.id) {
          setTitle(chapter.title);
          draftRef.current = {
            ...draftRef.current,
            title: chapter.title,
            dirty: false,
            version: draftRef.current.version + 1,
          };
          setDirty(false);
        }
      }
      setNameDialog(null);
      setNameValue("");
      refreshData();
    } catch (nameError) {
      setError(nameError instanceof Error ? nameError.message : String(nameError));
    } finally {
      setNameSaving(false);
    }
  };

  const removeChapter = async (chapter: Chapter, removeNotes: boolean) => {
    if (savingRef.current) {
      setError("章节正在保存，请稍后再删除");
      return;
    }
    if (chapter.id === activeChapter?.id && !await persistDraft(false)) return;
    setError(null);
    try {
      // 先删笔记再删章节；不删的话外键 SET NULL 会让这些笔记上浮到卷级。
      if (removeNotes) await deleteNotesUnder({ chapterId: chapter.id });
      await deleteChapter(chapter.id);
      const nextChapters = chapters.filter((item) => item.id !== chapter.id);
      setChapters(nextChapters);
      if (chapter.id === activeChapter?.id) {
        const nextChapter = nextChapters[0] ?? null;
        setCurrentChapter(nextChapter?.id ?? null);
        if (!nextChapter) clearDraft();
      }
      refreshData();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : String(deleteError));
    }
  };

  const confirmDeleteChapter = async (chapter: Chapter) => {
    setDirectoryTarget(null);
    setChapterPickerVisible(false);
    const noteCount = await countNotesUnder({ chapterId: chapter.id }).catch(() => 0);
    if (!noteCount) {
      Alert.alert("删除章节", "确定删除《" + chapter.title + "》？正文和本地索引会一并删除。", [
        { text: "取消", style: "cancel" },
        { text: "删除", style: "destructive", onPress: () => { void removeChapter(chapter, false); } },
      ]);
      return;
    }
    Alert.alert(
      "删除章节",
      "《" + chapter.title + "》有 " + noteCount + " 条笔记。正文和本地索引会一并删除，笔记怎么处理？",
      [
        { text: "取消", style: "cancel" },
        { text: "保留笔记", onPress: () => { void removeChapter(chapter, false); } },
        { text: "一并删除", style: "destructive", onPress: () => { void removeChapter(chapter, true); } },
      ],
    );
  };

  const removeVolume = async (volume: Volume, removeNotes: boolean) => {
    if (savingRef.current) {
      setError("章节正在保存，请稍后再删除");
      return;
    }
    const removesActiveChapter = activeChapter?.volumeId === volume.id;
    if (removesActiveChapter && !await persistDraft(false)) return;
    setError(null);
    try {
      if (removeNotes) await deleteNotesUnder({ volumeId: volume.id });
      await deleteVolume(volume.id);
      const nextVolumes = volumes.filter((item) => item.id !== volume.id);
      const nextChapters = chapters.filter((chapter) => chapter.volumeId !== volume.id);
      setVolumes(nextVolumes);
      setChapters(nextChapters);
      if (removesActiveChapter) {
        const nextChapter = nextChapters[0] ?? null;
        setCurrentChapter(nextChapter?.id ?? null);
        if (!nextChapter) clearDraft();
      }
      refreshData();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : String(deleteError));
    }
  };

  const confirmDeleteVolume = (volume: Volume) => {
    setDirectoryTarget(null);
    setChapterPickerVisible(false);
    if (volumes.length <= 1) {
      Alert.alert("无法删除", "每部作品至少需要保留一卷，可以改为重命名。");
      return;
    }
    const chapterCount = chapters.filter((chapter) => chapter.volumeId === volume.id).length;
    const detail = chapterCount
      ? "其中 " + chapterCount + " 章正文和本地索引会一并删除。"
      : "该卷目前没有章节。";
    void countNotesUnder({ volumeId: volume.id }).catch(() => 0).then((noteCount) => {
      if (!noteCount) {
        Alert.alert("删除卷", "确定删除《" + volume.title + "》？" + detail, [
          { text: "取消", style: "cancel" },
          { text: "删除", style: "destructive", onPress: () => { void removeVolume(volume, false); } },
        ]);
        return;
      }
      Alert.alert(
        "删除卷",
        "《" + volume.title + "》及其章节共有 " + noteCount + " 条笔记。" + detail + "笔记怎么处理？",
        [
          { text: "取消", style: "cancel" },
          { text: "保留笔记", onPress: () => { void removeVolume(volume, false); } },
          { text: "一并删除", style: "destructive", onPress: () => { void removeVolume(volume, true); } },
        ],
      );
    });
  };

  const openNewChapter = () => {
    const volume = activeVolume ?? volumes[0];
    if (volume) {
      void openNameDialog(
        { kind: "create-chapter", volume },
        "第" + (chapters.length + 1) + "章",
      );
    } else {
      void openNameDialog({ kind: "create-volume" }, "第一卷");
    }
  };

  const saveAndPreview = async () => {
    if (await persistDraft(true)) setEditing(false);
  };

  const chooseStyle = async (profile: StyleProfile | null) => {
    if (!projectId || evolvingStyle) return;
    setError(null);
    try {
      await setActiveStyleProfile(projectId, profile?.id ?? null);
      setActiveStyleProfileState(profile);
      setStylePickerVisible(false);
    } catch (styleError) {
      setError(styleError instanceof Error ? styleError.message : String(styleError));
    }
  };

  const evolveFromRevision = async () => {
    if (!projectId || !activeChapter || !pendingEvolution || evolvingStyle) return;
    setEvolvingStyle(true);
    setError(null);
    try {
      if (!await persistDraft(false)) return;
      const selection = await resolveModelSelection();
      const evolved = await evolveAuthorStyle({
        projectId,
        aiDraft: pendingEvolution.aiDraft,
        authorRevision: pendingEvolution.authorRevision ?? content,
        selection,
      });
      await markChapterStyleEvolved(pendingEvolution.id);
      setStyleOptions(await listStyleProfileOptions(projectId));
      setActiveStyleProfileState(evolved.profile);
      setPendingEvolution(null);
      refreshData();
      Alert.alert("作者文风已进化", "已保存为“" + evolved.profile.name + " V" + evolved.profile.version + "”，后续创作将使用这个版本。");
    } catch (evolutionError) {
      setError(evolutionError instanceof Error ? evolutionError.message : String(evolutionError));
    } finally {
      setEvolvingStyle(false);
    }
  };

  const handleExport = async (scope: ExportScope) => {
    if (!project) return;
    const chapterId = activeChapter?.id;
    const volumeId = activeVolume?.id;
    setExporting(true);
    setError(null);
    try {
      if (!await persistDraft(false)) return;
      const [freshVolumes, freshChapters] = await Promise.all([
        listVolumes(project.id),
        listChapters(project.id),
      ]);
      await exportNovel({ project, volumes: freshVolumes, chapters: freshChapters, scope, chapterId, volumeId });
      setExportPickerVisible(false);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : String(exportError));
    } finally {
      setExporting(false);
    }
  };

  const nameDialogTitle = nameDialog?.kind === "create-volume"
    ? "新建卷"
    : nameDialog?.kind === "rename-volume"
      ? "重命名卷"
      : nameDialog?.kind === "create-chapter"
        ? "新建章节"
        : "重命名章节";
  const nameDialogLabel = nameDialog?.kind === "create-volume" || nameDialog?.kind === "rename-volume"
    ? "卷名"
    : "章节名";

  if (!projectId) return <Screen><Header title="写作" /><EmptyState title="请先从书架选择一部作品" /></Screen>;
  if (loading) return <Screen><Header title="写作" subtitle="正在打开作品…" /><View style={styles.loading}><ActivityIndicator color={colors.primary} /></View></Screen>;

  return (
    <Screen>
      <Header
        title={project?.title ?? "写作"}
        subtitle={activeVolume ? `${activeVolume.title} · 共 ${chapters.length} 章` : undefined}
        action={(
          <>
            <IconButton label="导出作品" name="share-outline" onPress={() => setExportPickerVisible(true)} />
            <IconButton
              label={volumes.length ? "新建章节" : "新建卷"}
              name={volumes.length ? "add" : "folder-open-outline"}
              onPress={openNewChapter}
            />
          </>
        )}
      />
      <KeyboardAvoidingView style={styles.flex} behavior="height" automaticOffset>
        <View style={styles.contextBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`打开目录，当前 ${activeChapter?.title ?? "未选择章节"}`}
            onPress={() => setChapterPickerVisible(true)}
            style={({ pressed }) => [styles.chapterChip, pressed && styles.pressed]}
          >
            <View style={styles.chapterChipCopy}>
              <Text style={styles.chapterChipTitle} numberOfLines={1}>{activeChapter?.title ?? "选择章节"}</Text>
            </View>
            <Text style={styles.chapterPosition}>{activeChapter ? `${activeChapterIndex + 1}/${orderedChapters.length}` : ""}</Text>
            <Ionicons name="chevron-down" size={16} color={colors.textMuted} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`切换创作文风，当前 ${activeStyleProfile ? styleProfileLabel(activeStyleProfile) : "不使用创作文风"}`}
            onPress={() => setStylePickerVisible(true)}
            style={({ pressed }) => [styles.styleChip, pressed && styles.pressed]}
          >
            <Ionicons name="color-wand-outline" size={16} color={activeStyleProfile ? colors.primary : colors.textMuted} />
            <Text style={[styles.styleChipText, activeStyleProfile ? styles.chipTextActive : styles.mutedText]} numberOfLines={1}>
              {activeStyleProfile ? "文风" : "无文风"}
            </Text>
          </Pressable>
        </View>
        {error ? <View style={styles.errorWrap}><ErrorNotice message={error} /></View> : null}
        {activeChapter ? (
          editing ? (
            <View style={styles.editor}>
              <Card style={styles.editorCard}>
                <TextInput
                  value={title}
                  onChangeText={(value) => updateDraft(value, content)}
                  style={styles.titleInput}
                  placeholder="章节标题"
                  placeholderTextColor={colors.textMuted}
                  selectionColor={colors.primary}
                  cursorColor={colors.primary}
                  maxLength={200}
                />
                <View style={styles.hairline} />
                <TextInput
                  value={content}
                  onChangeText={(value) => updateDraft(title, value)}
                  style={[styles.contentInput, { fontSize: editorFontSize, lineHeight: Math.round(editorFontSize * 1.65) }]}
                  placeholder="开始写作..."
                  placeholderTextColor={colors.textMuted}
                  selectionColor={colors.primary}
                  cursorColor={colors.primary}
                  multiline
                  textAlignVertical="top"
                  autoCorrect
                />
              </Card>
              <View style={styles.editorFooter}>
                <Text style={styles.counter}>
                  {content.replace(/\s/g, "").length + " 字" + (dirty ? " · 未保存" : savedAt ? " · " + savedAt + " 已保存" : "")}
                </Text>
                <Button label={saving ? "保存中" : "完成并预览"} size="small" icon="checkmark" onPress={() => { void saveAndPreview(); }} disabled={saving} loading={saving} />
              </View>
            </View>
          ) : (
            <View style={styles.preview}>
              <ScrollView ref={previewScrollRef} style={styles.previewScroll} contentContainerStyle={styles.previewContent} showsVerticalScrollIndicator>
                <Card style={styles.previewCard}>
                  {activeVolume ? <Text style={styles.previewVolume} numberOfLines={1}>{activeVolume.title}</Text> : null}
                  <Text style={styles.previewTitle}>{title || "未命名章节"}</Text>
                  <View style={styles.previewMetaRow}>
                    <Text style={styles.previewMeta}>{content.replace(/\s/g, "").length + " 字" + (savedAt ? " · " + savedAt + " 已保存" : "")}</Text>
                    {dirty ? <Text style={styles.previewMeta}>{activeChapterIndex + 1} / {orderedChapters.length}</Text> : null}
                  </View>
                  <View style={styles.hairline} />
                  <Text selectable style={[styles.previewText, { fontSize: editorFontSize, lineHeight: Math.round(editorFontSize * 1.65) }]}>
                    {content || "本章暂无正文，点击下方“编辑”开始写作。"}
                  </Text>
                </Card>
              </ScrollView>
              {/* 阅读时最常用的动作：上一章 / 目录 / 下一章，不必再点正文唤起目录。 */}
              <View style={styles.chapterNav}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={previousChapter ? `上一章 ${previousChapter.title}` : "已经是第一章"}
                  disabled={!previousChapter || saving}
                  onPress={() => goToAdjacentChapter(previousChapter)}
                  style={({ pressed }) => [styles.navButton, pressed && styles.pressed]}
                >
                  <Ionicons name="chevron-back" size={20} color={previousChapter ? colors.primary : colors.textMuted} />
                  <Text style={[styles.navText, !previousChapter && styles.mutedText]} numberOfLines={1}>
                    {previousChapter?.title ?? "第一章"}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="打开目录"
                  onPress={() => setChapterPickerVisible(true)}
                  style={({ pressed }) => [styles.navCenter, pressed && styles.pressed]}
                >
                  <Ionicons name="list-outline" size={18} color={colors.primary} />
                  <Text style={styles.navCenterText}>目录</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={nextChapter ? `下一章 ${nextChapter.title}` : "已经是最后一章"}
                  disabled={!nextChapter || saving}
                  onPress={() => goToAdjacentChapter(nextChapter)}
                  style={({ pressed }) => [styles.navButtonRight, pressed && styles.pressed]}
                >
                  <Text style={[styles.navText, !nextChapter && styles.mutedText]} numberOfLines={1}>
                    {nextChapter?.title ?? "最后一章"}
                  </Text>
                  <Ionicons name="chevron-forward" size={20} color={nextChapter ? colors.primary : colors.textMuted} />
                </Pressable>
              </View>
              <View style={styles.editorFooter}>
                <Text style={styles.counter}>{dirty ? "正在保存修改..." : "预览模式"}</Text>
                <View style={styles.previewActions}>
                  {pendingEvolution ? (
                    <Button label="进化作者文风" size="small" variant="secondary" onPress={() => { void evolveFromRevision(); }} disabled={saving || evolvingStyle} loading={evolvingStyle} />
                  ) : null}
                  {dirty ? <Button label="保存" size="small" variant="secondary" onPress={() => { void persistDraft(true); }} disabled={saving} loading={saving} /> : null}
                  <Button label="编辑" size="small" icon="create-outline" onPress={() => setEditing(true)} />
                </View>
              </View>
            </View>
          )
        ) : volumes[0] ? (
          <EmptyState
            title={"《" + volumes[0].title + "》还没有章节"}
            action={<Button label="新建章节" icon="add" onPress={openNewChapter} />}
          />
        ) : (
          <EmptyState
            title="还没有卷"
            action={<Button label="新建卷" icon="add" onPress={() => { void openNameDialog({ kind: "create-volume" }, "第一卷"); }} />}
          />
        )}
      </KeyboardAvoidingView>

      <StyleProfilePickerSheet
        visible={stylePickerVisible}
        subtitle="会用于助手后续生成或修改正文"
        options={styleOptions}
        activeProfileId={activeStyleProfile?.id ?? null}
        onSelect={(profile) => void chooseStyle(profile)}
        onClose={() => setStylePickerVisible(false)}
      />

      <Modal visible={chapterPickerVisible} transparent animationType="slide" onRequestClose={() => setChapterPickerVisible(false)}>
        <SheetBackdrop onPress={() => setChapterPickerVisible(false)}>
          <Sheet style={styles.directorySheet}>
            <SheetHeader
              title="作品目录"
              subtitle={`${volumes.length} 卷 · ${chapters.length} 章`}
              actions={(
                <>
                  <IconButton
                    label="新建卷"
                    name="folder-open-outline"
                    size={20}
                    onPress={() => { void openNameDialog({ kind: "create-volume" }, "第" + (volumes.length + 1) + "卷"); }}
                  />
                  <IconButton label="关闭目录" name="close" tint="muted" onPress={() => setChapterPickerVisible(false)} />
                </>
              )}
            />
            <SectionList
              sections={directorySections}
              keyExtractor={(item) => item.id}
              stickySectionHeadersEnabled={false}
              style={styles.directoryListScroll}
              contentContainerStyle={styles.directoryList}
              keyboardShouldPersistTaps="handled"
              renderSectionHeader={({ section }) => (
                <View style={styles.volumeHeader}>
                  <Text numberOfLines={1} style={styles.volumeTitle}>{section.volume.title}</Text>
                  <Text style={styles.volumeCount}>{section.data.length + " 章"}</Text>
                  <IconButton
                    label={"在" + section.volume.title + "中新建章节"}
                    name="add"
                    size={20}
                    onPress={() => {
                      void openNameDialog(
                        { kind: "create-chapter", volume: section.volume },
                        "第" + (chapters.length + 1) + "章",
                      );
                    }}
                  />
                  <IconButton
                    label={"管理" + section.volume.title}
                    name="ellipsis-horizontal"
                    size={18}
                    tint="muted"
                    onPress={() => setDirectoryTarget({ kind: "volume", volume: section.volume })}
                  />
                </View>
              )}
              renderItem={({ section, index, item }) => {
                const selected = item.id === activeChapter?.id;
                const first = index === 0;
                const last = index === section.data.length - 1;
                return (
                  <View style={[styles.chapterRow, !first && styles.chapterRowDivider, first && styles.chapterRowFirst, last && styles.chapterRowLast]}>
                    <Pressable onPress={() => { void selectChapter(item.id); }} style={styles.chapterRowMain}>
                      <Text numberOfLines={1} style={[styles.chapterRowText, selected && styles.chapterRowTextActive]}>
                        {item.title}
                      </Text>
                    </Pressable>
                    {selected ? <Ionicons name="checkmark-circle" size={20} color={colors.primary} /> : null}
                    <IconButton
                      label={"管理" + item.title}
                      name="ellipsis-horizontal"
                      size={18}
                      tint="muted"
                      onPress={() => setDirectoryTarget({ kind: "chapter", chapter: item })}
                    />
                  </View>
                );
              }}
              ListEmptyComponent={(
                <EmptyState
                  title="还没有卷"
                  action={<Button label="新建卷" onPress={() => { void openNameDialog({ kind: "create-volume" }, "第一卷"); }} />}
                />
              )}
            />
          </Sheet>
        </SheetBackdrop>
      </Modal>

      <Modal visible={exportPickerVisible} transparent animationType="fade" onRequestClose={() => setExportPickerVisible(false)}>
        <SheetBackdrop onPress={() => setExportPickerVisible(false)}>
          <Sheet style={styles.actionSheet}>
            <SheetHeader title="导出作品" subtitle="导出为 Markdown，交给系统分享面板" actions={<IconButton label="关闭导出选项" name="close" tint="muted" onPress={() => setExportPickerVisible(false)} />} />
            <Card style={styles.actionCard}>
              <Pressable disabled={exporting || !activeChapter} onPress={() => { void handleExport("chapter"); }} style={[styles.actionRow, (!activeChapter || exporting) && styles.actionRowDisabled]}>
                <Ionicons name="document-text-outline" size={22} color={colors.primary} />
                <View style={styles.actionTextCopy}>
                  <Text style={styles.actionText}>当前章节</Text>
                  <Text style={styles.actionMeta} numberOfLines={1}>{activeChapter?.title ?? "没有可导出的章节"}</Text>
                </View>
                {exporting ? <ActivityIndicator color={colors.primary} /> : <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />}
              </Pressable>
              <View style={styles.hairline} />
              <Pressable disabled={exporting || !activeVolume} onPress={() => { void handleExport("volume"); }} style={[styles.actionRow, (!activeVolume || exporting) && styles.actionRowDisabled]}>
                <Ionicons name="folder-open-outline" size={22} color={colors.primary} />
                <View style={styles.actionTextCopy}>
                  <Text style={styles.actionText}>当前卷</Text>
                  <Text style={styles.actionMeta} numberOfLines={1}>{activeVolume?.title ?? "没有可导出的卷"}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </Pressable>
              <View style={styles.hairline} />
              <Pressable disabled={exporting || !volumes.length} onPress={() => { void handleExport("book"); }} style={[styles.actionRow, (!volumes.length || exporting) && styles.actionRowDisabled]}>
                <Ionicons name="library-outline" size={22} color={colors.primary} />
                <View style={styles.actionTextCopy}>
                  <Text style={styles.actionText}>整本小说</Text>
                  <Text style={styles.actionMeta}>{volumes.length + " 卷 · " + chapters.length + " 章"}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </Pressable>
            </Card>
          </Sheet>
        </SheetBackdrop>
      </Modal>

      <Modal visible={Boolean(directoryTarget)} transparent animationType="fade" onRequestClose={() => setDirectoryTarget(null)}>
        <SheetBackdrop onPress={() => setDirectoryTarget(null)}>
          <Sheet style={styles.actionSheet}>
            <SheetHeader
              title={directoryTarget?.kind === "volume" ? directoryTarget.volume.title : directoryTarget?.chapter.title ?? ""}
              actions={<IconButton label="关闭" name="close" tint="muted" onPress={() => setDirectoryTarget(null)} />}
            />
            <Card style={styles.actionCard}>
              {directoryTarget?.kind === "volume" ? (
                <>
                  <Pressable
                    onPress={() => {
                      void openNameDialog(
                        { kind: "create-chapter", volume: directoryTarget.volume },
                        "第" + (chapters.length + 1) + "章",
                      );
                    }}
                    style={styles.actionRow}
                  >
                    <Ionicons name="add-circle-outline" size={22} color={colors.primary} />
                    <Text style={styles.actionText}>新建章节</Text>
                  </Pressable>
                  <View style={styles.hairline} />
                </>
              ) : null}
              <Pressable
                onPress={() => {
                  if (directoryTarget?.kind === "volume") {
                    void openNameDialog({ kind: "rename-volume", volume: directoryTarget.volume }, directoryTarget.volume.title);
                  } else if (directoryTarget?.kind === "chapter") {
                    void openNameDialog({ kind: "rename-chapter", chapter: directoryTarget.chapter }, directoryTarget.chapter.title);
                  }
                }}
                style={styles.actionRow}
              >
                <Ionicons name="create-outline" size={22} color={colors.text} />
                <Text style={styles.actionText}>重命名</Text>
              </Pressable>
              <View style={styles.hairline} />
              <Pressable
                onPress={() => {
                  if (directoryTarget?.kind === "volume") confirmDeleteVolume(directoryTarget.volume);
                  else if (directoryTarget?.kind === "chapter") void confirmDeleteChapter(directoryTarget.chapter);
                }}
                style={styles.actionRow}
              >
                <Ionicons name="trash-outline" size={22} color={colors.danger} />
                <Text style={styles.actionTextDanger}>{directoryTarget?.kind === "volume" ? "删除卷" : "删除章节"}</Text>
              </Pressable>
            </Card>
          </Sheet>
        </SheetBackdrop>
      </Modal>

      <Modal visible={Boolean(nameDialog)} transparent animationType="fade" onRequestClose={() => setNameDialog(null)}>
        <KeyboardAvoidingView style={styles.centeredBackdrop} behavior="height" automaticOffset>
          <View style={styles.nameDialog}>
            <Text style={styles.nameDialogTitle}>{nameDialogTitle}</Text>
            <Field
              label={nameDialogLabel}
              value={nameValue}
              onChangeText={setNameValue}
              maxLength={200}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={() => { void submitNameDialog(); }}
            />
            <View style={styles.nameDialogActions}>
              <Button label="取消" variant="secondary" onPress={() => setNameDialog(null)} />
              <Button label="确定" onPress={() => { void submitNameDialog(); }} disabled={!nameValue.trim()} loading={nameSaving} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}

const styles = themedStyles((colors) => StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.6 },
  hairline: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  mutedText: { color: colors.textMuted },
  chipTextActive: { color: colors.primary },
  contextBar: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  chapterChip: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  chapterChipCopy: { flex: 1, minWidth: 0 },
  chapterChipTitle: { color: colors.text, fontSize: 16, fontWeight: "700" },
  chapterPosition: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  styleChip: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  styleChipText: { color: colors.text, fontSize: 13, fontWeight: "600" },
  errorWrap: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  editor: { flex: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, gap: spacing.sm },
  editorCard: { flex: 1, paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  titleInput: { color: colors.text, fontSize: 22, fontWeight: "700", paddingVertical: spacing.md },
  contentInput: { flex: 1, minHeight: 220, color: colors.text, fontSize: 17, lineHeight: 28, paddingTop: spacing.md },
  preview: { flex: 1, gap: spacing.sm },
  previewScroll: { flex: 1 },
  previewContent: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.sm },
  previewCard: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg, paddingBottom: spacing.xl },
  previewVolume: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  previewTitle: { marginTop: 2, color: colors.text, fontSize: 24, fontWeight: "800", letterSpacing: -0.3 },
  previewMetaRow: { marginTop: spacing.xs, marginBottom: spacing.md, flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  previewMeta: { color: colors.textMuted, fontSize: 12 },
  previewText: { marginTop: spacing.lg, color: colors.text },
  // 章节导航条：两端是上一章/下一章（显示相邻章节标题），中间是目录入口。
  chapterNav: {
    marginTop: spacing.xs,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
  },
  navButton: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surface },
  navButtonRight: { justifyContent: "flex-end" },
  navText: { flexShrink: 1, color: colors.primary, fontSize: 13, fontWeight: "600" },
  navCenter: { minWidth: 72, minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, borderRadius: radius.md, backgroundColor: colors.primarySoft },
  navCenterText: { color: colors.primary, fontSize: 13, fontWeight: "700" },
  editorFooter: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: spacing.sm, paddingHorizontal: spacing.lg },
  previewActions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end", gap: spacing.sm },
  counter: { flex: 1, color: colors.textMuted, fontSize: 12 },
  centeredBackdrop: { flex: 1, justifyContent: "center", padding: spacing.lg, backgroundColor: colors.overlay },
  nameDialog: { gap: spacing.lg, padding: spacing.xl, borderRadius: radius.xl, backgroundColor: colors.surface },
  nameDialogTitle: { color: colors.text, fontSize: 19, fontWeight: "700", textAlign: "center" },
  nameDialogActions: { flexDirection: "row", gap: spacing.sm },
  directorySheet: { maxHeight: "84%", minHeight: "50%", paddingBottom: spacing.lg },
  // 父层只有 maxHeight，ScrollView/FlatList 默认不收缩会把超出部分顶出可视区且滚不动，必须允许它收缩。
  directoryListScroll: { flexShrink: 1 },
  directoryList: { paddingHorizontal: spacing.md, paddingBottom: spacing.lg },
  volumeHeader: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingLeft: spacing.sm,
  },
  volumeTitle: { flex: 1, minWidth: 0, color: colors.textMuted, fontSize: 13, fontWeight: "700" },
  volumeCount: { color: colors.textMuted, fontSize: 12 },
  // 同一卷的章节收进一张卡片：首行圆上角、末行圆下角。
  chapterRow: {
    minHeight: 50,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    backgroundColor: colors.surface,
  },
  chapterRowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  chapterRowFirst: { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  chapterRowLast: { borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg, marginBottom: spacing.md },
  chapterRowMain: { flex: 1, minHeight: 50, justifyContent: "center" },
  chapterRowText: { color: colors.text, fontSize: 15 },
  chapterRowTextActive: { color: colors.primary, fontWeight: "700" },
  actionSheet: { paddingBottom: spacing.xl, paddingHorizontal: spacing.lg },
  actionCard: { marginTop: spacing.md },
  actionRow: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  actionRowDisabled: { opacity: 0.45 },
  actionTextCopy: { flex: 1, minWidth: 0, gap: 2 },
  actionText: { flexShrink: 1, color: colors.text, fontSize: 16, fontWeight: "600" },
  actionMeta: { color: colors.textMuted, fontSize: 12 },
  actionTextDanger: { color: colors.danger, fontSize: 16, fontWeight: "600" },
}));
