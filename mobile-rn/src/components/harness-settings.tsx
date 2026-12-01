import { CliExperimentalNotice } from "@/components/cli-experimental-notice";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Button, ErrorNotice, SheetBackdrop } from "@/components/ui";
import { ASSISTANT_KERNEL_LABELS, assertKernelCompatibility, type AssistantKernel } from "@/agent/harness/kernel-policy";
import { getHarnessStatuses, type HarnessStatuses } from "@/agent/harness/native-bridge";
import { getModelAssistantKernel, setModelAssistantKernel } from "@/settings/assistant-kernels";
import { colors, radius, spacing } from "@/theme";
import { themedStyles } from "@/themed-styles";
import type { Model, Provider } from "@/types";

export function HarnessStatusPanel() {
  const [statuses, setStatuses] = useState<HarnessStatuses | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    setLoading(true); setError("");
    try { setStatuses(await getHarnessStatuses()); } catch (e) { setError(e instanceof Error ? e.message : "读取 CLI 状态失败"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return <>
    <CliExperimentalNotice />
    <View style={styles.panel}>
      <Text style={styles.title}>手机本地 CLI 内核</Text>
      <Text style={styles.hint}>每个模型可独立选择 AGY 或 Codex。无需电脑、远程服务或会员登录；未安装的内核不会回退成普通聊天助手。</Text>
      {(["agy", "codex"] as const).map(kernel => <View key={kernel} style={styles.statusRow}>
        <Text style={styles.optionTitle}>{ASSISTANT_KERNEL_LABELS[kernel]}</Text>
        <Text style={styles.hint}>{statuses ? statuses[kernel].available ? `启动探测通过 · ${statuses[kernel].version ?? "版本未知"}` : statuses[kernel].reason ?? "本地内核不可用" : "正在探测"}</Text>
        </View>)}
    <Text style={styles.hint}>oh-story 使用已安装且启用的技能内容。启动探测不等于模型 API 测试。运行包须包含在安装的 APK 中，不能通过下载到可写目录来执行。</Text>
    {error ? <ErrorNotice message={error} /> : null}
    <Button label="重新探测内核" onPress={() => void refresh()} loading={loading} />
  </View>
  </>;
}

export function ModelKernelPicker({ model, provider, onClose, onSaved }: { model: Model | null; provider: Provider | null; onClose(): void; onSaved(): void }) {
  const [selected, setSelected] = useState<AssistantKernel>("native");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true; setError("");
    if (!model) return;
    setLoading(true);
    void getModelAssistantKernel(model.id).then(value => { if (active) setSelected(value); }).catch(e => { if (active) setError(e instanceof Error ? e.message : "读取内核配置失败"); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [model]);
  const compatibility = (kernel: AssistantKernel) => {
    if (!model || !provider) return "供应商不存在";
    try { assertKernelCompatibility(kernel, { providerType: provider.type, baseUrl: provider.baseUrl, apiMode: provider.apiMode, modelId: model.modelId }); return ""; }
    catch (e) { return e instanceof Error ? e.message : "不兼容"; }
  };
  const save = async () => {
    if (!model) return;
    const invalid = compatibility(selected); if (invalid) { setError(invalid); return; }
    setSaving(true); setError("");
    try { await setModelAssistantKernel(model.id, selected); onSaved(); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : "保存内核选择失败"); }
    finally { setSaving(false); }
  };
  return <Modal transparent visible={model !== null} animationType="slide" onRequestClose={onClose}>
    <SheetBackdrop onPress={onClose} />
    <View style={styles.sheet}>
      <Text style={styles.title}>选择创作助手内核</Text>
      <Text style={styles.hint}>{model?.name} · {model?.modelId}</Text>
      {loading ? <ActivityIndicator color={colors.primary} /> : (["agy", "codex", "native"] as const).map(kernel => {
        const invalid = compatibility(kernel);
        return <Pressable key={kernel} accessibilityRole="radio" accessibilityState={{ checked: selected === kernel, disabled: Boolean(invalid) }} onPress={() => { if (invalid) setError(invalid); else { setSelected(kernel); setError(""); } }} style={[styles.option, selected === kernel && styles.selected, invalid && styles.unavailable]}>
          <Text style={styles.optionTitle}>{selected === kernel ? "●" : "○"} {ASSISTANT_KERNEL_LABELS[kernel]}</Text>
          <Text style={styles.hint}>{invalid || (kernel === "agy" ? "Gemini 兼容 API；需符合 AGY 的原生协议和接入规则" : kernel === "codex" ? "OpenAI Responses API；作品写入继续使用应用工具" : "兼容原有模型配置，不是真正的 CLI")}</Text>
        </Pressable>;
      })}
      <Text style={styles.hint}>这里只保存内核偏好。真正运行前还会检查 APK 中的内核是否可用，不会静默换内核或转换接口协议。</Text>
      {error ? <ErrorNotice message={error} /> : null}
      <Button label="保存内核选择" onPress={() => void save()} disabled={loading || Boolean(compatibility(selected))} loading={saving} />
      <Button label="取消" onPress={onClose} />
    </View>
  </Modal>;
}
const styles = themedStyles(() => StyleSheet.create({
  panel: { marginHorizontal: spacing.md, marginBottom: spacing.md, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.surface, gap: spacing.sm },
  title: { color: colors.text, fontSize: 18, fontWeight: "700" },
  hint: { color: colors.textMuted, fontSize: 12, lineHeight: 18 },
  optionTitle: { color: colors.text, fontSize: 14, fontWeight: "600" },
  statusRow: { gap: spacing.xs },
  sheet: { position: "absolute", bottom: 0, left: 0, right: 0, padding: spacing.lg, paddingBottom: 30, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, backgroundColor: colors.surface, gap: spacing.sm },
  option: { padding: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, gap: spacing.xs },
  selected: { borderColor: colors.primary },
  unavailable: { opacity: 0.55 },
}));
