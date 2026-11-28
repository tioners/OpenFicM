import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { KeyboardAwareScrollView, KeyboardAvoidingView } from "react-native-keyboard-controller";

import { Button, Card, EmptyState, ErrorNotice, Field, Header, IconButton, Screen, Sheet, SheetHeader } from "@/components/ui";
import {
  deleteWorldInfoEntry,
  getOrCreateWorldInfo,
  getProject,
  listWorldInfoEntries,
  saveWorldInfo,
  saveWorldInfoEntry,
} from "@/data/repositories";
import { exportWorldInfo, type LibraryExportFormat } from "@/lib/export";
import type { RootStackParamList } from "@/navigation/types";
import { useAppStore } from "@/store/app-store";
import { colors, spacing, useResolvedScheme } from "@/theme";
import { themedStyles } from "@/themed-styles";
import type { Project, WorldInfo, WorldInfoEntry } from "@/types";

export function WorldInfoScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const projectId = useAppStore((state) => state.currentProjectId);
  const [project, setProject] = useState<Project | null>(null);
  const [worldInfo, setWorldInfo] = useState<WorldInfo | null>(null);
  const [entries, setEntries] = useState<WorldInfoEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bookName, setBookName] = useState("");
  const [bookDescription, setBookDescription] = useState("");
  const [entryEditorVisible, setEntryEditorVisible] = useState(false);
  const [editingEntry, setEditingEntry] = useState<WorldInfoEntry | null>(null);
  const [entryName, setEntryName] = useState("");
  const [entryContent, setEntryContent] = useState("");
  const [entryEnabled, setEntryEnabled] = useState(true);

  // 订阅明暗：列表卡片、输入框和弹层都按当前配色重渲染。
  useResolvedScheme();

  const load = useCallback(async () => {
    if (!projectId) {
      setProject(null);
      setWorldInfo(null);
      setEntries([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [nextProject, nextWorldInfo] = await Promise.all([getProject(projectId), getOrCreateWorldInfo(projectId)]);
      if (!nextProject) throw new Error("作品不存在");
      setProject(nextProject);
      setWorldInfo(nextWorldInfo);
      setBookName(nextWorldInfo.name);
      setBookDescription(nextWorldInfo.description);
      setEntries(await listWorldInfoEntries(nextWorldInfo.id));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useFocusEffect(useCallback(() => {
    void load();
  }, [load]));

  const saveBook = async () => {
    if (!worldInfo || !bookName.trim()) return;
    setSaving(true);
    setError(null);
    try {
      setWorldInfo(await saveWorldInfo({ id: worldInfo.id, projectId: worldInfo.projectId, name: bookName, description: bookDescription }));
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setSaving(false);
    }
  };

  const openEntryEditor = (entry?: WorldInfoEntry) => {
    setEditingEntry(entry ?? null);
    setEntryName(entry?.name ?? "");
    setEntryContent(entry?.content ?? "");
    setEntryEnabled(entry?.isEnabled ?? true);
    setEntryEditorVisible(true);
  };

  const saveEntry = async () => {
    if (!worldInfo || !entryName.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveWorldInfoEntry({
        id: editingEntry?.id,
        worldInfoId: worldInfo.id,
        name: entryName,
        content: entryContent,
        isEnabled: entryEnabled,
      });
      setEntries((current) => [saved, ...current.filter((item) => item.id !== saved.id)].sort((left, right) => left.order - right.order));
      setEntryEditorVisible(false);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setSaving(false);
    }
  };

  const removeEntry = (entry: WorldInfoEntry) => {
    Alert.alert("删除世界书条目", `确定删除“${entry.name}”吗？`, [
      { text: "取消", style: "cancel" },
      {
        text: "删除",
        style: "destructive",
        onPress: () => {
          void deleteWorldInfoEntry(entry.id)
            .then(() => setEntries((current) => current.filter((item) => item.id !== entry.id)))
            .catch((deleteError) => setError(deleteError instanceof Error ? deleteError.message : String(deleteError)));
        },
      },
    ]);
  };

  const runExport = async (items: WorldInfoEntry[], format: LibraryExportFormat) => {
    if (!project || !worldInfo || exporting) return;
    setExporting(true);
    setError(null);
    try {
      await exportWorldInfo(project, worldInfo, items, format);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : String(exportError));
    } finally {
      setExporting(false);
    }
  };

  const chooseExport = (items: WorldInfoEntry[], title: string) => {
    Alert.alert(title, "选择导出格式", [
      { text: "取消", style: "cancel" },
      { text: "JSON", onPress: () => void runExport(items, "json") },
      { text: "Markdown", onPress: () => void runExport(items, "markdown") },
    ]);
  };

  if (!projectId) return <Screen><Header title="世界书" onBack={() => navigation.goBack()} /><EmptyState title="请先从书架打开一部作品" /></Screen>;

  return (
    <Screen>
      <Header
        title="世界书"
        subtitle={worldInfo ? `${worldInfo.name} · ${entries.length} 个条目` : undefined}
        onBack={() => navigation.goBack()}
        action={(
          <>
            <IconButton
              label="批量导出世界书"
              name="download-outline"
              size={20}
              disabled={exporting || !entries.length}
              loading={exporting}
              onPress={() => chooseExport(entries, "导出全部世界书条目")}
            />
            <IconButton label="新建世界书条目" name="add" onPress={() => openEntryEditor()} />
          </>
        )}
      />
      {error ? <View style={styles.errorWrap}><ErrorNotice message={error} onRetry={() => void load()} /></View> : null}
      {loading || !worldInfo ? <View style={styles.loading}><ActivityIndicator color={colors.primary} /></View> : (
        <KeyboardAvoidingView style={styles.flex} behavior="height" automaticOffset>
          <FlatList
            data={entries}
            keyExtractor={(item) => item.id}
            style={styles.flex}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={entries.length ? styles.list : styles.emptyList}
            ItemSeparatorComponent={() => <View style={styles.rowGap} />}
            ListHeaderComponent={
              <Card style={styles.bookForm}>
                <Field label="世界书名称" value={bookName} onChangeText={setBookName} returnKeyType="next" />
                <Field label="说明" value={bookDescription} onChangeText={setBookDescription} multiline style={styles.bookDescription} />
                <Button label="保存世界书信息" icon="checkmark" variant="secondary" onPress={() => void saveBook()} disabled={!bookName.trim()} loading={saving} />
                <Text style={styles.sectionTitle}>条目 · {entries.length}</Text>
              </Card>
            }
            ListEmptyComponent={<EmptyState title="还没有世界书条目" action={<Button label="新建条目" icon="add" onPress={() => openEntryEditor()} />} />}
            renderItem={({ item }) => (
              <Card style={styles.entryRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`编辑世界书条目 ${item.name}`}
                  onPress={() => openEntryEditor(item)}
                  style={({ pressed }) => [styles.entryMain, pressed && styles.pressed]}
                >
                  <View style={styles.entryNumber}><Text style={styles.entryNumberText}>{item.uid}</Text></View>
                  <View style={styles.entryText}>
                    <Text numberOfLines={1} style={styles.entryName}>{item.name}</Text>
                    <Text numberOfLines={2} style={styles.entryContent}>{item.content || "暂无内容"}</Text>
                  </View>
                </Pressable>
                <View style={styles.entrySide}>
                  <Switch value={item.isEnabled} onValueChange={(value) => {
                    void saveWorldInfoEntry({ ...item, worldInfoId: item.worldInfoId, isEnabled: value })
                      .then((saved) => setEntries((current) => current.map((entry) => entry.id === saved.id ? saved : entry)))
                      .catch((toggleError) => setError(toggleError instanceof Error ? toggleError.message : String(toggleError)));
                  }} trackColor={{ false: colors.border, true: colors.primary }} thumbColor={colors.surface} />
                  <View style={styles.rowActions}>
                    <IconButton
                      label={`导出世界书条目 ${item.name}`}
                      name="download-outline"
                      size={18}
                      tint="muted"
                      disabled={exporting}
                      onPress={() => chooseExport([item], `导出条目“${item.name}”`)}
                    />
                    <IconButton label="删除世界书条目" name="trash-outline" size={18} tint="muted" onPress={() => removeEntry(item)} />
                  </View>
                </View>
              </Card>
            )}
          />
        </KeyboardAvoidingView>
      )}

      <Modal visible={entryEditorVisible} transparent animationType="slide" onRequestClose={() => setEntryEditorVisible(false)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior="height" automaticOffset>
          <Sheet style={styles.modalBody}>
            <SheetHeader
              title={editingEntry ? "编辑条目" : "新建条目"}
              subtitle={worldInfo?.name}
              actions={<IconButton label="关闭世界书编辑" name="close" tint="muted" onPress={() => setEntryEditorVisible(false)} />}
            />
            <KeyboardAwareScrollView
              style={styles.formScroll}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              bottomOffset={spacing.lg}
              extraKeyboardSpace={spacing.md}
              contentContainerStyle={styles.form}
            >
              <Field label="条目名称" value={entryName} onChangeText={setEntryName} autoFocus={!editingEntry} returnKeyType="next" />
              <Field label="条目内容" value={entryContent} onChangeText={setEntryContent} multiline style={styles.entryInput} placeholder="人物关系、地点规则、时代背景等" />
              <View style={styles.switchRow}>
                <Text style={styles.switchLabel}>启用条目</Text>
                <Switch value={entryEnabled} onValueChange={setEntryEnabled} trackColor={{ false: colors.border, true: colors.primary }} thumbColor={colors.surface} />
              </View>
              <View style={styles.modalActions}>
                <Button label="取消" variant="secondary" style={styles.grow} onPress={() => setEntryEditorVisible(false)} />
                <Button label="保存" icon="checkmark" style={styles.grow} onPress={() => void saveEntry()} disabled={!entryName.trim()} loading={saving} />
              </View>
            </KeyboardAwareScrollView>
          </Sheet>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}

const styles = themedStyles((colors) => StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.6 },
  grow: { flex: 1 },
  errorWrap: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  emptyList: { flexGrow: 1, paddingHorizontal: spacing.lg },
  rowGap: { height: spacing.md },
  bookForm: { marginBottom: spacing.md, padding: spacing.lg, gap: spacing.lg },
  bookDescription: { minHeight: 90 },
  sectionTitle: { color: colors.textMuted, fontSize: 13, fontWeight: "600" },
  entryRow: { flexDirection: "row", alignItems: "center", paddingLeft: spacing.md, paddingRight: spacing.xs },
  entryMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md },
  entryNumber: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: colors.primarySoft },
  entryNumberText: { color: colors.primary, fontSize: 13, fontWeight: "700" },
  entryText: { flex: 1, minWidth: 0, gap: spacing.xs },
  entryName: { color: colors.text, fontSize: 15, fontWeight: "700" },
  entryContent: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
  entrySide: { alignItems: "flex-end", gap: spacing.xs },
  rowActions: { flexDirection: "row", alignItems: "center" },
  modalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: colors.overlay },
  modalBody: { maxHeight: "90%", paddingBottom: spacing.lg },
  // 父层只有 maxHeight，ScrollView 默认不收缩会把超出部分顶出可视区且滚不动，必须允许它收缩。
  formScroll: { flexShrink: 1 },
  form: { gap: spacing.lg, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  entryInput: { minHeight: 220 },
  switchRow: { minHeight: 50, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.md },
  switchLabel: { color: colors.text, fontSize: 15, fontWeight: "600" },
  modalActions: { flexDirection: "row", gap: spacing.sm },
}));
