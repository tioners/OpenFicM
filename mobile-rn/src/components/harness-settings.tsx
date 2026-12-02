import * as Clipboard from "expo-clipboard";
import { CliExperimentalNotice } from "@/components/cli-experimental-notice";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, AppState, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Button, ErrorNotice, SheetBackdrop } from "@/components/ui";
import { ASSISTANT_KERNEL_LABELS, assertKernelCompatibility, type AssistantKernel, type CliKernel } from "@/agent/harness/kernel-policy";
import {
  cancelRuntimeInstall, checkRuntimeUpdate, getHarnessStatuses, installRuntime,
  retryRuntimeInstall, confirmRuntimeInstall, cancelPendingRuntimeInstall, openPreparedRuntimeInstaller,
  openRuntimeInstallPermission, subscribeRuntimeInstall, uninstallRuntime,
  type HarnessRuntimeEvent, type HarnessStatuses,
} from "@/agent/harness/native-bridge";
import { getModelAssistantKernel, setModelAssistantKernel } from "@/settings/assistant-kernels";
import { colors, radius, spacing } from "@/theme";
import { themedStyles } from "@/themed-styles";
import type { Model, Provider } from "@/types";

export function HarnessStatusPanel() {
  const [statuses, setStatuses] = useState<HarnessStatuses | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<CliKernel | null>(null);
  const [progress, setProgress] = useState<HarnessRuntimeEvent | null>(null);
  const [updates, setUpdates] = useState<Partial<Record<CliKernel, string>>>({});
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    setLoading(true);
    try { setStatuses(await getHarnessStatuses()); }
    catch (e) { setError(e instanceof Error ? e.message : "读取 CLI 状态失败"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    void refresh();
    const unsubscribe = subscribeRuntimeInstall(event => {
      setProgress(event);
      if (event.stage === "installResult" || event.stage === "pendingUserAction") void refresh();
    });
    const appState = AppState.addEventListener("change", state => { if (state === "active") void refresh(); });
    return () => { unsubscribe(); appState.remove(); };
  }, [refresh]);
  const act = async (kernel: CliKernel, operation: "install" | "check" | "uninstall" | "retry" | "confirm" | "file" | "cancelPending") => {
    setBusy(kernel); setError(""); setProgress(null);
    try {
      if (operation === "check") {
        const release = await checkRuntimeUpdate(kernel);
        setUpdates(old => ({ ...old, [kernel]: release.version === release.installedVersion ? `已是当前版本 ${release.version}` : `可获取版本 ${release.version}` }));
      } else if (operation === "install") await installRuntime(kernel);
      else if (operation === "retry") await retryRuntimeInstall(kernel);
      else if (operation === "confirm") await confirmRuntimeInstall(kernel);
      else if (operation === "file") await openPreparedRuntimeInstaller(kernel);
      else if (operation === "cancelPending") await cancelPendingRuntimeInstall(kernel);
      else await uninstallRuntime(kernel);
    } catch (e) { setError(e instanceof Error ? e.message : "内核操作失败"); }
    finally { setBusy(null); await refresh(); }
  };
  const confirmInstall = (kernel: CliKernel) => Alert.alert(
    `获取 ${ASSISTANT_KERNEL_LABELS[kernel]}`,
    kernel === "agy"
      ? "由本手机直接从 Google 官方来源下载 AGY，不经过项目镜像；第三方条款仍适用。本应用会在本机组装并签名内核组件，返回此页点“确认安装（前台）”，随后在系统页面确认。无需会员登录。下载及安装需额外空间，建议使用 Wi-Fi 并预留至少 1.5 GB。"
      : "下载基于官方开源 Codex 编译的 OpenFicM Android ARM64 运行包，保留许可说明。返回此页点“确认安装（前台）”，随后确认安装独立内核组件。下载及安装需额外空间，建议使用 Wi-Fi 并预留至少 2 GB。",
    [{ text: "取消", style: "cancel" }, { text: "获取并安装", onPress: () => void act(kernel, "install") }],
  );
  return <>
    <CliExperimentalNotice />
    <View style={styles.panel}>
      <Text style={styles.title}>三个创作助手内核</Text>
      <Text style={styles.hint}>在每个模型的“助手内核”中自行选择：原版（默认）、Codex 或 AGY。原版无需下载；两个 CLI 按需获取，在手机本地运行，不依赖电脑或远程服务，不自动换内核。</Text>
      <View style={styles.statusRow}>
        <Text style={styles.optionTitle}>{ASSISTANT_KERNEL_LABELS.native}</Text>
        <Text style={styles.hint}>随应用提供 · 默认可用 · 配置模型后即可创作</Text>
      </View>
      {(["codex", "agy"] as const).map(kernel => {
        const status = statuses?.[kernel];
        return <View key={kernel} style={styles.statusRow}>
          <Text style={styles.optionTitle}>{ASSISTANT_KERNEL_LABELS[kernel]}</Text>
          <Text style={styles.hint}>{status ? status.available ? `启动探测通过 · ${status.version ?? status.installedVersion ?? "版本未知"}` : status.reason ?? "尚未获取" : "正在探测"}</Text>
          {status?.lastInstallMessage ? <Text style={styles.hint}>{status.lastInstallMessage}</Text> : null}
          {updates[kernel] ? <Text style={styles.hint}>{updates[kernel]}</Text> : null}
          {progress?.kernel === kernel ? <Text accessibilityLiveRegion="polite" style={styles.hint}>{progress.message}{progress.percent >= 0 ? ` · ${progress.percent}%` : ""}</Text> : null}
          {status?.preparedVersion ? <Text style={styles.hint}>已缓存安装包 · {status.preparedVersion} · 可免下载重试（缓存可能被系统清理）</Text> : null}
          <View style={styles.actions}>
            {status?.confirmationReady ? <Button label="确认安装（前台）" disabled={busy !== null} onPress={() => void act(kernel, "confirm")} /> : null}
            {status?.preparedVersion ? <>
              <Button label="重试安装（免下载）" disabled={busy !== null} onPress={() => void act(kernel, "retry")} />
              <Button label="使用系统文件安装" disabled={busy !== null} onPress={() => Alert.alert("使用系统文件安装", "将同一个已校验、本机签名的缓存组件交给系统 APK 安装器，不重新下载。该路径没有会话结果回调，安装后请返回并重新探测。", [{ text: "取消", style: "cancel" }, { text: "打开安装器", onPress: () => void act(kernel, "file") }])} />
            </> : null}
            {status?.confirmationReady ? <Button label="取消待确认安装" disabled={busy !== null} onPress={() => void act(kernel, "cancelPending")} /> : null}
            {status?.installDetails ? <Button label="复制安装失败详情" onPress={() => void Clipboard.setStringAsync(status.installDetails ?? "").then(() => Alert.alert("已复制", "可将完整安装状态、系统错误和设备版本发给开发者；不包含模型 API Key。")).catch(e => setError(e instanceof Error ? e.message : "复制失败"))} /> : null}
            <Button label={status?.installed ? "重新获取 / 更新" : "获取内核"} disabled={loading || busy !== null || Boolean(status?.installPending)} onPress={() => confirmInstall(kernel)} />
            <Button label="检查更新" disabled={loading || busy !== null || Boolean(status?.installPending)} onPress={() => void act(kernel, "check")} />
            {status?.source === "downloaded" ? <Button label="卸载组件" disabled={busy !== null || Boolean(status.installPending)} onPress={() => Alert.alert("卸载内核组件", "作品不会被删除；本模型仍保留内核选择，重新获取后才能继续使用。", [{ text: "取消", style: "cancel" }, { text: "打开系统卸载", style: "destructive", onPress: () => void act(kernel, "uninstall") }])} /> : null}
          </View>
        </View>;
      })}
      <Text style={styles.hint}>首次获取前请允许安装内核组件。下载完成后点“确认安装（前台）”，再确认系统安装。失败时可免下载重试或使用系统文件安装，并复制完整失败详情。主 APK 不捆绑 CLI 大文件；内核只从系统安装目录执行。仅支持 Android ARM64，系统兼容性待用户反馈。oh-story 使用已启用的技能内容；启动探测不等于模型 API 测试。</Text>
      {busy ? <Button label="取消获取 / 检查" onPress={() => void cancelRuntimeInstall().catch(e => setError(e instanceof Error ? e.message : "取消失败"))} /> : null}
      {error ? <ErrorNotice message={error} /> : null}
      <Button label="允许安装内核组件" onPress={() => void openRuntimeInstallPermission().catch(e => setError(e instanceof Error ? e.message : "打开权限设置失败"))} />
      <Button label="重新探测内核" onPress={() => void refresh()} loading={loading} disabled={busy !== null} />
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
      {loading ? <ActivityIndicator color={colors.primary} /> : (["native", "codex", "agy"] as const).map(kernel => {
        const invalid = compatibility(kernel);
        return <Pressable key={kernel} accessibilityRole="radio" accessibilityState={{ checked: selected === kernel, disabled: Boolean(invalid) }} onPress={() => { if (invalid) setError(invalid); else { setSelected(kernel); setError(""); } }} style={[styles.option, selected === kernel && styles.selected, invalid && styles.unavailable]}>
          <Text style={styles.optionTitle}>{selected === kernel ? "●" : "○"} {ASSISTANT_KERNEL_LABELS[kernel]}</Text>
          <Text style={styles.hint}>{invalid || (kernel === "agy" ? "Gemini 兼容 API；需符合 AGY 的原生协议和接入规则" : kernel === "codex" ? "OpenAI Responses API；作品写入继续使用应用工具" : "原版创作助手，默认使用；兼容原有模型配置，无需下载 CLI")}</Text>
        </Pressable>;
      })}
      <Text style={styles.hint}>这里只保存内核偏好。真正运行前还会检查已安装的内核是否可用，不会静默换内核或转换接口协议。</Text>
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
  statusRow: { gap: spacing.xs, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  sheet: { position: "absolute", bottom: 0, left: 0, right: 0, padding: spacing.lg, paddingBottom: 30, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, backgroundColor: colors.surface, gap: spacing.sm },
  option: { padding: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, gap: spacing.xs },
  selected: { borderColor: colors.primary },
  unavailable: { opacity: 0.55 },
}));
