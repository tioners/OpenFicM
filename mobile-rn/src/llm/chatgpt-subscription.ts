import { NativeEventEmitter, NativeModules } from "react-native";
import type { RemoteModel } from "./model-catalog";

interface SubscriptionBridge {
  signIn(ref: string | null): Promise<string>;
  cancelSignIn(): void;
  signOut(ref: string): Promise<boolean>;
  isSignedIn(ref: string): Promise<boolean>;
  models(ref: string): Promise<string>;
  respond(ref: string, id: string, body: string): Promise<string>;
  cancel(id: string): void;
  addListener(event: string): void;
  removeListeners(count: number): void;
}

export function chatGptSubscription(): SubscriptionBridge {
  const bridge = NativeModules.OpenFicMChatGptSubscription as SubscriptionBridge | undefined;
  if (!bridge) throw new Error("此版本未包含 Android ChatGPT 订阅模块");
  return bridge;
}

export async function signInChatGpt(ref: string | null): Promise<{ ref: string; email: string }> {
  return JSON.parse(await chatGptSubscription().signIn(ref));
}

export async function listChatGptModels(ref: string): Promise<RemoteModel[]> {
  return JSON.parse(await chatGptSubscription().models(ref));
}

let nextRequestId = 0;

export async function streamChatGpt(
  ref: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
  onTextDelta?: (delta: string) => void,
): Promise<Record<string, any>> {
  const bridge = chatGptSubscription();
  const id = String(++nextRequestId);
  const cancel = () => bridge.cancel(id);
  if (signal?.aborted) throw new Error("已取消");
  const subscription = onTextDelta ? new NativeEventEmitter(bridge).addListener(
    "OpenFicMChatGptDelta",
    (event: { id: string; delta: string }) => {
      if (event.id === id && !signal?.aborted) onTextDelta(event.delta);
    },
  ) : undefined;
  signal?.addEventListener("abort", cancel);
  try {
    const response = await bridge.respond(ref, id, JSON.stringify(body));
    if (signal?.aborted) throw new Error("已取消");
    return JSON.parse(response);
  } catch (error) {
    if (signal?.aborted) throw new Error("已取消");
    throw error;
  } finally {
    subscription?.remove();
    signal?.removeEventListener("abort", cancel);
  }
}
