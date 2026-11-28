import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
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

import { Button, Card, EmptyState, ErrorNotice, Field, Header, IconButton, Screen, SectionTitle, Sheet, SheetHeader } from "@/components/ui";
import { deleteCharacter, getProject, listCharacters, saveCharacter } from "@/data/repositories";
import { deleteRelationship, listRelationships, saveRelationship } from "@/data/workspace-repositories";
import { exportCharacters, type LibraryExportFormat } from "@/lib/export";
import type { RootStackParamList } from "@/navigation/types";
import { useAppStore } from "@/store/app-store";
import { colors, spacing, useResolvedScheme } from "@/theme";
import { themedStyles } from "@/themed-styles";
import type { Character, CharacterRelationship, Project } from "@/types";

export function CharactersScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const projectId = useAppStore((state) => state.currentProjectId);
  const [project, setProject] = useState<Project | null>(null);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editorVisible, setEditorVisible] = useState(false);
  const [editing, setEditing] = useState<Character | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isFavorited, setIsFavorited] = useState(false);
  const [relationships, setRelationships] = useState<CharacterRelationship[]>([]);
  const [allCharacters, setAllCharacters] = useState<Character[]>([]);
  const [relationTargetId, setRelationTargetId] = useState("");
  const [relationName, setRelationName] = useState("");
  const [relationDescription, setRelationDescription] = useState("");
  const [savingRelation, setSavingRelation] = useState(false);

  // 订阅明暗：列表卡片、输入框和弹层都按当前配色重渲染。
  useResolvedScheme();

  const load = useCallback(async () => {
    if (!projectId) {
      setProject(null);
      setCharacters([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [nextProject, nextCharacters, everyCharacter, nextRelationships] = await Promise.all([
        getProject(projectId),
        listCharacters(projectId, query),
        listCharacters(projectId),
        listRelationships(projectId),
      ]);
      if (!nextProject) throw new Error("作品不存在");
      setProject(nextProject);
      setCharacters(nextCharacters);
      setAllCharacters(everyCharacter);
      setRelationships(nextRelationships);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setLoading(false);
    }
  }, [projectId, query]);

  useFocusEffect(useCallback(() => {
    void load();
  }, [load]));

  const openEditor = (character?: Character) => {
    setEditing(character ?? null);
    setName(character?.name ?? "");
    setDescription(character?.description ?? "");
    setIsFavorited(character?.isFavorited ?? false);
    setRelationTargetId("");
    setRelationName("");
    setRelationDescription("");
    setEditorVisible(true);
  };

  const editingRelationships = editing
    ? relationships
      .filter((relation) => relation.sourceCharacterId === editing.id || relation.targetCharacterId === editing.id)
      .map((relation) => ({
        relation,
        other: allCharacters.find((character) => character.id
          === (relation.sourceCharacterId === editing.id ? relation.targetCharacterId : relation.sourceCharacterId)),
      }))
      .filter((item) => item.other)
    : [];

  const submitRelationship = async () => {
    if (!projectId || !editing || !relationTargetId || !relationName.trim()) return;
    setSavingRelation(true);
    setError(null);
    try {
      await saveRelationship({
        projectId,
        firstCharacterId: editing.id,
        secondCharacterId: relationTargetId,
        name: relationName,
        description: relationDescription,
      });
      setRelationships(await listRelationships(projectId));
      setRelationTargetId("");
      setRelationName("");
      setRelationDescription("");
    } catch (relationError) {
      setError(relationError instanceof Error ? relationError.message : String(relationError));
    } finally {
      setSavingRelation(false);
    }
  };

  const removeRelationship = (relation: CharacterRelationship, otherName: string) => {
    Alert.alert("删除关系", `删除与“${otherName}”的关系“${relation.name}”？`, [
      { text: "取消", style: "cancel" },
      {
        text: "删除",
        style: "destructive",
        onPress: () => {
          void deleteRelationship(relation.id)
            .then(() => setRelationships((current) => current.filter((item) => item.id !== relation.id)))
            .catch((deleteError) => setError(deleteError instanceof Error ? deleteError.message : String(deleteError)));
        },
      },
    ]);
  };

  const submit = async () => {
    if (!projectId || !name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveCharacter({
        id: editing?.id,
        projectId,
        name,
        description,
        isFavorited,
      });
      setCharacters((current) => {
        const withoutSaved = current.filter((item) => item.id !== saved.id);
        return [saved, ...withoutSaved];
      });
      setAllCharacters(await listCharacters(projectId));
      setEditorVisible(false);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setSaving(false);
    }
  };

  const remove = (character: Character) => {
    Alert.alert("删除角色", `确定删除“${character.name}”吗？`, [
      { text: "取消", style: "cancel" },
      {
        text: "删除",
        style: "destructive",
        onPress: () => {
          void deleteCharacter(character.id)
            .then(() => {
              setCharacters((current) => current.filter((item) => item.id !== character.id));
              setAllCharacters((current) => current.filter((item) => item.id !== character.id));
              setRelationships((current) => current.filter((item) => item.sourceCharacterId !== character.id && item.targetCharacterId !== character.id));
            })
            .catch((deleteError) => setError(deleteError instanceof Error ? deleteError.message : String(deleteError)));
        },
      },
    ]);
  };

  const runExport = async (items: Character[], format: LibraryExportFormat): Promise<void> => {
    if (!project || exporting) return;
    setExporting(true);
    setError(null);
    try {
      await exportCharacters(project, items, format);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : String(exportError));
    } finally {
      setExporting(false);
    }
  };

  const chooseExport = (items: Character[], title: string) => {
    Alert.alert(title, "选择导出格式", [
      { text: "取消", style: "cancel" },
      { text: "JSON", onPress: () => void runExport(items, "json") },
      { text: "Markdown", onPress: () => void runExport(items, "markdown") },
    ]);
  };

  const exportAll = async (format: LibraryExportFormat): Promise<void> => {
    if (!projectId) return;
    setError(null);
    try {
      await runExport(await listCharacters(projectId), format);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : String(exportError));
    }
  };

  const chooseBulkExport = () => {
    if (!projectId || !project || exporting) return;
    Alert.alert("导出全部角色", "选择导出格式", [
      { text: "取消", style: "cancel" },
      { text: "JSON", onPress: () => void exportAll("json") },
      { text: "Markdown", onPress: () => void exportAll("markdown") },
    ]);
  };

  if (!projectId) return <Screen><Header title="角色" onBack={() => navigation.goBack()} /><EmptyState title="请先从书架打开一部作品" /></Screen>;

  return (
    <Screen>
      <Header
        title="角色"
        subtitle={project ? `${project.title} · ${characters.length} 个角色` : `${characters.length} 个角色`}
        onBack={() => navigation.goBack()}
        action={(
          <>
            <IconButton
              label="批量导出角色"
              name="download-outline"
              size={20}
              disabled={exporting}
              loading={exporting}
              onPress={chooseBulkExport}
            />
            <IconButton label="新建角色" name="add" onPress={() => openEditor()} />
          </>
        )}
      />
      <View style={styles.searchWrap}>
        <Field label="搜索角色" value={query} onChangeText={setQuery} placeholder="按名称或设定搜索" returnKeyType="search" />
      </View>
      {error ? <View style={styles.errorWrap}><ErrorNotice message={error} onRetry={() => void load()} /></View> : null}
      <FlatList
        data={characters}
        keyExtractor={(item) => item.id}
        contentContainerStyle={characters.length ? styles.list : styles.emptyList}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ItemSeparatorComponent={() => <View style={styles.rowGap} />}
        ListEmptyComponent={loading ? <ActivityIndicator color={colors.primary} /> : <EmptyState title="还没有角色" action={<Button label="新建角色" icon="add" onPress={() => openEditor()} />} />}
        renderItem={({ item }) => (
          <Card style={styles.row}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`编辑角色 ${item.name}`}
              onPress={() => openEditor(item)}
              style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}
            >
              <View style={styles.avatar}><Text style={styles.avatarText}>{item.name.slice(0, 1)}</Text></View>
              <View style={styles.rowText}>
                <View style={styles.nameLine}>
                  <Text numberOfLines={1} style={styles.name}>{item.name}</Text>
                  {item.isFavorited ? <Ionicons name="star" size={15} color={colors.accent} /> : null}
                </View>
                <Text numberOfLines={3} style={styles.description}>{item.description || "暂无角色设定"}</Text>
                {relationships.some((relation) => relation.sourceCharacterId === item.id || relation.targetCharacterId === item.id) ? (
                  <Text numberOfLines={1} style={styles.relationSummary}>
                    关系：{relationships
                      .filter((relation) => relation.sourceCharacterId === item.id || relation.targetCharacterId === item.id)
                      .map((relation) => {
                        const otherId = relation.sourceCharacterId === item.id ? relation.targetCharacterId : relation.sourceCharacterId;
                        return `${allCharacters.find((character) => character.id === otherId)?.name ?? "?"}（${relation.name}）`;
                      })
                      .join("、")}
                  </Text>
                ) : null}
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </Pressable>
            <View style={styles.rowActions}>
              <IconButton
                label={`导出角色 ${item.name}`}
                name="download-outline"
                size={18}
                tint="muted"
                disabled={exporting}
                onPress={() => chooseExport([item], `导出角色“${item.name}”`)}
              />
              <IconButton label="删除角色" name="trash-outline" size={18} tint="muted" onPress={() => remove(item)} />
            </View>
          </Card>
        )}
      />

      {/*
        编辑弹层：KeyboardAvoidingView（height）让弹层只占键盘以上的高度，
        内部的 KeyboardAwareScrollView 把光标所在处滚进可视区，长设定也不会被键盘盖住。
      */}
      <Modal visible={editorVisible} transparent animationType="slide" onRequestClose={() => setEditorVisible(false)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior="height" automaticOffset>
          <Sheet style={styles.modalBody}>
            <SheetHeader
              title={editing ? "编辑角色" : "新建角色"}
              subtitle={project?.title}
              actions={<IconButton label="关闭角色编辑" name="close" tint="muted" onPress={() => setEditorVisible(false)} />}
            />
            <KeyboardAwareScrollView
              style={styles.formScroll}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              bottomOffset={spacing.lg}
              extraKeyboardSpace={spacing.md}
              contentContainerStyle={styles.form}
            >
              <Field label="角色名称" value={name} onChangeText={setName} autoFocus={!editing} returnKeyType="next" />
              <Field label="角色设定" value={description} onChangeText={setDescription} multiline style={styles.descriptionInput} placeholder="外貌、性格、经历、关系和写作注意事项" />
              <View style={styles.switchRow}>
                <Text style={styles.switchLabel}>收藏角色</Text>
                <Switch value={isFavorited} onValueChange={setIsFavorited} trackColor={{ false: colors.border, true: colors.primary }} thumbColor={colors.surface} />
              </View>
              <View style={styles.modalActions}>
                <Button label="取消" variant="secondary" style={styles.grow} onPress={() => setEditorVisible(false)} />
                <Button label="保存" icon="checkmark" style={styles.grow} onPress={() => void submit()} disabled={!name.trim()} loading={saving} />
              </View>
              {editing ? (
                <View style={styles.relationSection}>
                  <SectionTitle>角色关系</SectionTitle>
                  <Card>
                    {editingRelationships.length ? editingRelationships.map(({ relation, other }, index) => (
                      <View key={relation.id} style={[styles.relationRow, index > 0 && styles.rowDivider]}>
                        <Pressable
                          style={({ pressed }) => [styles.relationCopy, pressed && styles.pressed]}
                          onPress={() => {
                            setRelationTargetId(other?.id ?? "");
                            setRelationName(relation.name);
                            setRelationDescription(relation.description);
                          }}
                        >
                          <Text style={styles.relationName} numberOfLines={1}>{other?.name} · {relation.name}</Text>
                          {relation.description ? <Text style={styles.relationDescription} numberOfLines={2}>{relation.description}</Text> : null}
                        </Pressable>
                        <IconButton label="删除关系" name="trash-outline" size={18} tint="muted" onPress={() => removeRelationship(relation, other?.name ?? "")} />
                      </View>
                    )) : <Text style={styles.relationHint}>还没有关系。两个角色之间只保留一条关系，点已有关系可以修改。</Text>}
                  </Card>
                  {allCharacters.length > 1 ? (
                    <>
                      <Text style={styles.fieldLabel}>选择对方角色</Text>
                      <View style={styles.relationChoices}>
                        {allCharacters.filter((character) => character.id !== editing.id).map((character) => (
                          <Pressable
                            key={character.id}
                            onPress={() => setRelationTargetId(character.id)}
                            style={[styles.chip, relationTargetId === character.id && styles.chipActive]}
                          >
                            <Text style={[styles.chipText, relationTargetId === character.id && styles.chipTextActive]} numberOfLines={1}>{character.name}</Text>
                          </Pressable>
                        ))}
                      </View>
                      <Field label="关系名称" value={relationName} onChangeText={setRelationName} placeholder="师徒、宿敌、青梅竹马…" maxLength={200} />
                      <Field label="关系说明（可不填）" value={relationDescription} onChangeText={setRelationDescription} multiline />
                      <Button
                        label="保存关系"
                        variant="secondary"
                        onPress={() => void submitRelationship()}
                        disabled={!relationTargetId || !relationName.trim()}
                        loading={savingRelation}
                      />
                    </>
                  ) : <Text style={styles.relationHint}>再添加一个角色后就能建立关系。</Text>}
                </View>
              ) : null}
            </KeyboardAwareScrollView>
          </Sheet>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}

const styles = themedStyles((colors) => StyleSheet.create({
  pressed: { opacity: 0.6 },
  grow: { flex: 1 },
  searchWrap: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  errorWrap: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  emptyList: { flexGrow: 1, paddingHorizontal: spacing.lg },
  rowGap: { height: spacing.md },
  row: { flexDirection: "row", alignItems: "center", paddingLeft: spacing.md, paddingRight: spacing.xs },
  rowMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md },
  avatar: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary },
  avatarText: { color: colors.onPrimary, fontSize: 20, fontWeight: "700" },
  rowText: { flex: 1, minWidth: 0, gap: spacing.xs },
  rowActions: { flexDirection: "row", alignItems: "center" },
  nameLine: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  name: { flexShrink: 1, color: colors.text, fontSize: 16, fontWeight: "700" },
  description: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
  modalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: colors.overlay },
  modalBody: { maxHeight: "90%", paddingBottom: spacing.lg },
  // 父层只有 maxHeight，ScrollView 默认不收缩会把超出部分顶出可视区且滚不动，必须允许它收缩。
  formScroll: { flexShrink: 1 },
  form: { gap: spacing.lg, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  descriptionInput: { minHeight: 200 },
  switchRow: { minHeight: 50, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.md },
  switchLabel: { color: colors.text, fontSize: 15, fontWeight: "600" },
  modalActions: { flexDirection: "row", gap: spacing.sm },
  fieldLabel: { color: colors.textMuted, fontSize: 13, fontWeight: "600", paddingHorizontal: spacing.xs },
  chip: {
    minHeight: 34,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    borderRadius: 17,
    backgroundColor: colors.surfaceMuted,
  },
  chipActive: { backgroundColor: colors.primary },
  chipText: { color: colors.text, fontSize: 13, fontWeight: "600" },
  chipTextActive: { color: colors.onPrimary },
  relationSummary: { color: colors.primary, fontSize: 12 },
  rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  relationSection: { gap: spacing.md, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  relationHint: { color: colors.textMuted, fontSize: 13, lineHeight: 19, padding: spacing.md },
  relationRow: { flexDirection: "row", alignItems: "center", paddingLeft: spacing.lg, paddingRight: spacing.xs },
  relationCopy: { flex: 1, minWidth: 0, paddingVertical: spacing.md },
  relationName: { color: colors.text, fontSize: 14, fontWeight: "600" },
  relationDescription: { marginTop: 2, color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  relationChoices: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
}));
