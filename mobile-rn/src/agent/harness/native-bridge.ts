import type { CliKernel, KernelAvailability } from "./kernel-policy";
import { NativeEventEmitter, NativeModules, Platform } from "react-native";

export interface HarnessStatus {
  installed: boolean; available: boolean; version?: string; reason?: string;
  installedVersion?: string; source?: "downloaded" | "bundled" | "none";
  lastInstallMessage?: string; installPending?: boolean;
  confirmationReady?: boolean; preparedVersion?: string; installDetails?: string;
}
export interface HarnessRuntimeEvent { kernel: CliKernel; stage: string; percent: number; message: string }
export interface HarnessRuntimeRelease { kernel: CliKernel; version: string; installedVersion?: string; pendingUserAction?: boolean }
export type HarnessStatuses = Record<CliKernel, HarnessStatus>;
export type HarnessNativeEvent = { runId: string; type: "stdout" | "stderr" | "tool" | "exit"; data?: string; code?: number; callId?: string; name?: string; argumentsJson?: string };
export interface HarnessStartOptions {
  runId: string; kernel: CliKernel; scope: string; arguments: string[]; settingsContent: string;
  apiKey: string; baseUrl: string;
  files: Array<{ name: string; content: string }>;
  tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
}
interface HarnessNativeModule {
  addListener(name: string): void;
  removeListeners(count: number): void;
  status(): Promise<HarnessStatuses>;
  checkRuntimeUpdate(kernel: CliKernel): Promise<HarnessRuntimeRelease>;
  installRuntime(kernel: CliKernel): Promise<HarnessRuntimeRelease>;
  retryRuntimeInstall(kernel: CliKernel): Promise<HarnessRuntimeRelease>;
  confirmRuntimeInstall(kernel: CliKernel): Promise<void>;
  cancelPendingRuntimeInstall(kernel: CliKernel): Promise<void>;
  openPreparedRuntimeInstaller(kernel: CliKernel): Promise<void>;
  cancelRuntimeInstall(): Promise<void>;
  openRuntimeInstallPermission(): Promise<void>;
  uninstallRuntime(kernel: CliKernel): Promise<void>;
  start(options: HarnessStartOptions): Promise<{ runId: string; cwd: string }>;
  write(runId: string, text: string): Promise<void>;
  toolResult(runId: string, callId: string, text: string, isError: boolean): Promise<void>;
  stop(runId: string): Promise<void>;
}
function moduleOrThrow(): HarnessNativeModule {
  const module = NativeModules.OpenFicMHarness as HarnessNativeModule | undefined;
  if (Platform.OS !== "android" || !module) throw new Error("当前应用不含 Android CLI 原生桥，请安装 CLI 实验版 APK；不会切回内置助手");
  return module;
}
export async function getHarnessStatuses(): Promise<HarnessStatuses> {
  if (Platform.OS !== "android" || !NativeModules.OpenFicMHarness) {
    const status = { installed: false, available: false, reason: "当前应用不含 Android CLI 原生桥" };
    return { agy: { ...status }, codex: { ...status } };
  }
  return moduleOrThrow().status();
}
export function harnessAvailability(statuses: HarnessStatuses): KernelAvailability { return statuses; }
export function subscribeHarness(runId: string, listener: (event: HarnessNativeEvent) => void): () => void {
  const module = moduleOrThrow();
  const subscription = new NativeEventEmitter(module).addListener("OpenFicMHarnessEvent", (event: HarnessNativeEvent) => {
    if (event.runId === runId) listener(event);
  });
  return () => subscription.remove();
}
export const startHarness = (options: HarnessStartOptions) => moduleOrThrow().start(options);
export const writeHarness = (runId: string, text: string) => moduleOrThrow().write(runId, text);
export const returnHarnessTool = (runId: string, callId: string, result: string, isError: boolean) => moduleOrThrow().toolResult(runId, callId, result, isError);
export const stopHarness = (runId: string) => moduleOrThrow().stop(runId);

export function subscribeRuntimeInstall(listener: (event: HarnessRuntimeEvent) => void): () => void {
  if (Platform.OS !== "android" || !NativeModules.OpenFicMHarness) return () => {};
  const subscription = new NativeEventEmitter(moduleOrThrow()).addListener("OpenFicMHarnessRuntimeEvent", listener);
  return () => subscription.remove();
}
export const checkRuntimeUpdate = (kernel: CliKernel) => moduleOrThrow().checkRuntimeUpdate(kernel);
export const installRuntime = (kernel: CliKernel) => moduleOrThrow().installRuntime(kernel);
export const cancelRuntimeInstall = () => moduleOrThrow().cancelRuntimeInstall();
export const openRuntimeInstallPermission = () => moduleOrThrow().openRuntimeInstallPermission();
export const uninstallRuntime = (kernel: CliKernel) => moduleOrThrow().uninstallRuntime(kernel);

export const retryRuntimeInstall = (kernel: CliKernel) => moduleOrThrow().retryRuntimeInstall(kernel);
export const confirmRuntimeInstall = (kernel: CliKernel) => moduleOrThrow().confirmRuntimeInstall(kernel);
export const cancelPendingRuntimeInstall = (kernel: CliKernel) => moduleOrThrow().cancelPendingRuntimeInstall(kernel);
export const openPreparedRuntimeInstaller = (kernel: CliKernel) => moduleOrThrow().openPreparedRuntimeInstaller(kernel);
