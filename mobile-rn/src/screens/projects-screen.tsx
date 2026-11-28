import type { BottomTabNavigationProp } from "@react-navigation/bottom-tabs";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";

import { Button, Card, EmptyState, ErrorNotice, Field, Header, IconButton, Screen } from "@/components/ui";
import { createProject, deleteProject, listProjects, renameProject } from "@/data/repositories";
import { exportBackup } from "@/lib/backup";
import { importBookFile } from "@/lib/book-import";
import type { RootStackParamList, RootTabParamList } from "@/navigation/types";
import { useAppStore } from "@/store/app-store";
import { colors, radius, spacing, useResolvedScheme } from "@/theme";
import { themedStyles } from "@/themed-styles";
import type { Project } from "@/types";

// 封面色按书名稳定取色，同一本书每次都是同一个颜色。
const COVER_COLORS = ["#176B57", "#3B6EA8", "#8E6BBF", "#B5573E", "#2F7F8F", "#A8742F"];

function coverColor(title: string): string {
  let hash = 0;
  for (const char of title) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return COVER_COLORS[hash % COVER_COLORS.length];
}

export function ProjectsScreen() {
  // 订阅明暗：切换模式后整页按当前配色重渲染。
  useResolvedScheme();
  const navigation = useNavigation<BottomTabNavigationProp<RootTabParamList>>();
  const rootNavigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [renameTarget, setRenameTarget] = useState<Project | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [importing, setImporting] = useState(false);
  const setCurrentProject = useAppStore((state) => state.setCurrentProject);
  const currentProjectId = useAppStore((state) => state.currentProjectId);
  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setProjects(await listProjects());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void loadProjects();
  }, [loadProjects]));

  const openProject = (project: Project) => {
    setCurrentProject(project.id);
    navigation.navigate("Writing");
  };

  const submit = async () => {
    if (!title.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const project = await createProject(title, description);
      setTitle("");
      setDescription("");
      setShowCreate(false);
      setProjects((current) => [project, ...current.filter((item) => item.id !== project.id)]);
      openProject(project);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : String(submitError));
    } finally {
      setSaving(false);
    }
  };

  const importBook = async () => {
    if (importing) return;
    setImporting(true);
    setError(null);
    try {
      const imported = await importBookFile();
      if (!imported) return;
      setProjects(await listProjects());
      Alert.alert(
        "导入完成",
        `《${imported.project.title}》已导入：${imported.volumeCount} 卷、${imported.chapterCount} 章。`
          + (imported.splitByLength ? "\n\n没有识别到“第X章”这样的标题，正文是按长度切分的。" : ""),
        [
          { text: "留在书架", style: "cancel" },
          { text: "打开作品", onPress: () => openProject(imported.project) },
        ],
      );
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : String(importError));
    } finally {
      setImporting(false);
    }
  };

  const showProjectActions = (project: Project) => {
    Alert.alert(project.title, undefined, [
      {
        text: "重命名",
        onPress: () => {
          setRenameTitle(project.title);
          setRenameTarget(project);
        },
      },
      { text: "删除作品", style: "destructive", onPress: () => confirmDelete(project) },
      { text: "取消", style: "cancel" },
    ]);
  };

  const submitRename = async () => {
    if (!renameTarget || !renameTitle.trim()) return;
    setRenaming(true);
    setError(null);
    try {
      const updated = await renameProject(renameTarget.id, renameTitle);
      setProjects((current) => current.map((item) => item.id === updated.id ? updated : item));
      setRenameTarget(null);
    } catch (renameError) {
      setError(renameError instanceof Error ? renameError.message : String(renameError));
    } finally {
      setRenaming(false);
    }
  };

  const confirmDelete = (project: Project) => {
    Alert.alert("删除作品", `确定删除《${project.title}》及全部本地数据？此操作不可恢复。`, [
      { text: "取消", style: "cancel" },
      {
        text: "先备份再删除",
        onPress: () => {
          void exportBackup().catch((backupError) => setError(backupError instanceof Error ? backupError.message : String(backupError)));
        },
      },
      {
        text: "直接删除",
        style: "destructive",
        onPress: () => {
          void deleteProject(project.id)
            .then(() => {
              setProjects((current) => current.filter((item) => item.id !== project.id));
              if (currentProjectId === project.id) setCurrentProject(null);
            })
            .catch((deleteError) => setError(deleteError instanceof Error ? deleteError.message : String(deleteError)));
        },
      },
    ]);
  };

  return (
    <Screen>
      <Header
        title="书架"
        subtitle={projects.length ? `${projects.length} 部作品` : "从第一本书开始"}
        action={(
          <>
            <IconButton label="导入书籍" name="folder-open-outline" size={20} disabled={importing} loading={importing} onPress={() => void importBook()} />
            <IconButton label="新建作品" name="add" onPress={() => setShowCreate(true)} />
          </>
        )}
      />
      <FlatList
        data={projects}
        keyExtractor={(item) => item.id}
        contentContainerStyle={projects.length ? styles.list : styles.emptyList}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={styles.intro}>
            <View style={styles.quickActions}>
              {[
                { key: "characters", label: "角色", icon: "people-outline" as const, disabled: !currentProjectId, onPress: () => rootNavigation.navigate("Characters") },
                { key: "world", label: "世界书", icon: "globe-outline" as const, disabled: !currentProjectId, onPress: () => rootNavigation.navigate("WorldInfo") },
                { key: "notes", label: "笔记", icon: "reader-outline" as const, disabled: !currentProjectId, onPress: () => rootNavigation.navigate("Notes") },
                { key: "style", label: "文风库", icon: "color-wand-outline" as const, disabled: false, onPress: () => rootNavigation.navigate("StyleLibrary") },
              ].map((entry) => (
                <Pressable
                  key={entry.key}
                  accessibilityRole="button"
                  accessibilityLabel={entry.label}
                  accessibilityState={{ disabled: entry.disabled }}
                  disabled={entry.disabled}
                  onPress={entry.onPress}
                  style={({ pressed }) => [styles.quickAction, entry.disabled && styles.disabled, pressed && styles.pressed]}
                >
                  <View style={styles.quickActionIcon}>
                    <Ionicons name={entry.icon} size={22} color={entry.disabled ? colors.textMuted : colors.primary} />
                  </View>
                  <Text style={[styles.quickActionText, entry.disabled && styles.mutedText]}>{entry.label}</Text>
                </Pressable>
              ))}
            </View>
            {!currentProjectId ? <Text style={styles.quickHint}>先打开一部作品，角色 / 世界书 / 笔记才有归属。</Text> : null}
            {error ? <ErrorNotice message={error} onRetry={() => void loadProjects()} /> : null}
          </View>
        }
        ListEmptyComponent={loading ? <ActivityIndicator color={colors.primary} /> : <EmptyState title="还没有作品" action={<Button label="新建作品" icon="add" onPress={() => setShowCreate(true)} />} />}
        renderItem={({ item }) => (
          <Card style={styles.row}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`打开作品 ${item.title}`}
              onPress={() => openProject(item)}
              onLongPress={() => showProjectActions(item)}
              style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}
            >
              <View style={[styles.cover, { backgroundColor: coverColor(item.title) }]}>
                <Text style={styles.coverText}>{item.title.slice(0, 1)}</Text>
              </View>
              <View style={styles.rowText}>
                <Text style={styles.title} numberOfLines={1}>{item.title}</Text>
                <Text style={styles.description} numberOfLines={2}>{item.description || "暂无简介"}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </Pressable>
            <IconButton label="作品操作" name="ellipsis-horizontal" size={20} tint="muted" onPress={() => showProjectActions(item)} />
          </Card>
        )}
      />

      <Modal visible={showCreate} transparent animationType="fade" onRequestClose={() => setShowCreate(false)}>
        <KeyboardAvoidingView style={styles.centeredBackdrop} behavior="height" automaticOffset>
          <View style={styles.dialog}>
            <Text style={styles.dialogTitle}>新建作品</Text>
            <Field label="书名" value={title} onChangeText={setTitle} autoFocus returnKeyType="next" />
            <Field label="简介（可不填）" value={description} onChangeText={setDescription} multiline />
            <View style={styles.dialogActions}>
              <Button label="取消" variant="secondary" style={styles.grow} onPress={() => setShowCreate(false)} />
              <Button label="创建" icon="add" style={styles.grow} onPress={() => void submit()} disabled={!title.trim()} loading={saving} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={renameTarget !== null} transparent animationType="fade" onRequestClose={() => setRenameTarget(null)}>
        <KeyboardAvoidingView style={styles.centeredBackdrop} behavior="height" automaticOffset>
          <View style={styles.dialog}>
            <Text style={styles.dialogTitle}>重命名作品</Text>
            <Field label="书名" value={renameTitle} onChangeText={setRenameTitle} autoFocus returnKeyType="done" onSubmitEditing={() => void submitRename()} />
            <View style={styles.dialogActions}>
              <Button label="取消" variant="secondary" style={styles.grow} onPress={() => setRenameTarget(null)} />
              <Button label="保存" icon="checkmark" style={styles.grow} onPress={() => void submitRename()} disabled={!renameTitle.trim()} loading={renaming} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}

const styles = themedStyles((colors) => StyleSheet.create({
  pressed: { opacity: 0.6 },
  disabled: { opacity: 0.45 },
  grow: { flex: 1 },
  mutedText: { color: colors.textMuted },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  emptyList: { flexGrow: 1, paddingHorizontal: spacing.lg },
  intro: { gap: spacing.md, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  quickActions: { flexDirection: "row", gap: spacing.sm },
  quickAction: { flex: 1, minHeight: 76, alignItems: "center", justifyContent: "center", gap: 6, borderRadius: radius.lg, backgroundColor: colors.surface },
  quickActionIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.primarySoft },
  quickActionText: { color: colors.text, fontSize: 13, fontWeight: "600" },
  quickHint: { color: colors.textMuted, fontSize: 12, paddingHorizontal: spacing.xs },
  row: { flexDirection: "row", alignItems: "center", marginBottom: spacing.md, paddingLeft: spacing.md, paddingRight: spacing.xs },
  rowMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md },
  cover: { width: 52, height: 68, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  coverText: { color: "#FFFFFF", fontSize: 24, fontWeight: "800" },
  rowText: { flex: 1, minWidth: 0, gap: spacing.xs },
  title: { color: colors.text, fontSize: 16, fontWeight: "700" },
  description: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
  centeredBackdrop: { flex: 1, justifyContent: "center", padding: spacing.lg, backgroundColor: colors.overlay },
  dialog: { gap: spacing.lg, padding: spacing.xl, borderRadius: radius.xl, backgroundColor: colors.surface },
  dialogTitle: { color: colors.text, fontSize: 19, fontWeight: "700", textAlign: "center" },
  dialogActions: { flexDirection: "row", gap: spacing.sm },
}));
