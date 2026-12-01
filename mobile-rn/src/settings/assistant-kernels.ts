import { getSetting, setSetting } from "@/data/repositories";
import {
  isAssistantKernel,
  kernelSettingKey,
  parseSavedKernel,
  KernelConfigurationError,
  type AssistantKernel,
} from "@/agent/harness/kernel-policy";

/** 按模型而不是供应商绑定：同一 AnyRouter 供应商下的 GPT/Gemini 可以选择不同内核。 */
export async function getModelAssistantKernel(modelId: string): Promise<AssistantKernel> {
  return parseSavedKernel(await getSetting(kernelSettingKey(modelId)));
}

export async function setModelAssistantKernel(modelId: string, kernel: AssistantKernel): Promise<void> {
  if (!isAssistantKernel(kernel)) throw new KernelConfigurationError("未知的助手内核");
  await setSetting(kernelSettingKey(modelId), kernel);
}
