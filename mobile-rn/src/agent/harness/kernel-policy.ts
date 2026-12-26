import type { HttpHeader } from "@/llm/custom-headers";
import type { ProviderType, OpenAiApiMode } from "@/types";

/** 原版为默认创作内核；Codex / AGY 为用户明确选择的本地 CLI 内核。 */
export type AssistantKernel = "native" | "agy" | "codex";
export type CliKernel = Exclude<AssistantKernel, "native">;
export type KernelAvailability = Record<CliKernel, { available: boolean; reason?: string }>;
export interface KernelModelProfile {
  providerType: ProviderType;
  baseUrl: string;
  apiMode: OpenAiApiMode;
  modelId: string;
  /** 供应商自定义请求头；Codex 内核写入 http_headers。 */
  customHeaders?: HttpHeader[];
}

export const ASSISTANT_KERNEL_LABELS: Record<AssistantKernel, string> = {
  native: "原版内核（默认）",
  agy: "AGY 内核（Antigravity CLI）",
  codex: "Codex 内核（CLI）",
};

export class KernelConfigurationError extends Error {
  constructor(message: string) { super(message); this.name = "KernelConfigurationError"; }
}

export function isAssistantKernel(value: unknown): value is AssistantKernel {
  return value === "native" || value === "agy" || value === "codex";
}

/** 只校验内核与接口协议是否匹配；不按供应商域名或模型限定内核，不自动换内核或转换协议，内核由用户明确选择。 */
export function assertKernelCompatibility(kernel: AssistantKernel, profile: KernelModelProfile): void {
  if (profile.providerType === "chatgpt_subscription") {
    if (kernel === "agy") {
      throw new KernelConfigurationError("ChatGPT 订阅不支持 AGY 内核（AGY 仅支持 Gemini 兼容接口），请选择原版或 Codex 内核");
    }
    return;
  }
  if (kernel === "agy" && profile.providerType !== "google-genai") {
    throw new KernelConfigurationError("AGY 的 API-Key 模式需要 Gemini 兼容接口。请配置供应商的 Gemini 接口地址；不能把 OpenAI Chat Completions 或 Responses 地址直接当作 AGY 接口");
  }
  if (kernel === "codex" && (profile.providerType !== "openai-compatible" || profile.apiMode !== "responses")) {
    throw new KernelConfigurationError("此 Codex API 接入使用 OpenAI Responses 协议，请选择 OpenAI Compatible 供应商及 Responses 接口；不会自动进行协议转换");
  }
}

/** 在发请求前检查真正的本地 CLI 是否可用，防止配置了名称却仍由旧 Agent 执行。 */
export function assertKernelAvailable(kernel: AssistantKernel, availability: KernelAvailability): void {
  if (kernel === "native") return;
  const status = availability[kernel];
  if (!status.available) {
    throw new KernelConfigurationError(`${ASSISTANT_KERNEL_LABELS[kernel]} 手机本地内核尚不可用${status.reason ? `：${status.reason}` : ""}。不会静默切回内置助手`);
  }
}

export function kernelSettingKey(modelId: string): string {
  if (!modelId || modelId.length > 200 || /[\u0000-\u001f\u007f]/.test(modelId)) {
    throw new KernelConfigurationError("内核绑定的模型标识无效");
  }
  return `assistant.kernel.model.${encodeURIComponent(modelId)}`;
}

/** 无旧配置时保留原内核；无效的显式配置应报错而不是偷偷回退。 */
export function parseSavedKernel(value: string | null): AssistantKernel {
  if (value === null) return "native";
  if (!isAssistantKernel(value)) throw new KernelConfigurationError("保存的助手内核配置无效，请重新选择");
  return value;
}
