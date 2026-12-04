import type { AgentMessage, ModelTurn } from "./types";

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function responseObject(value: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Replay signed model parts verbatim: signatures belong to parts, not to merged text. */
export function geminiContents(messages: AgentMessage[]): Record<string, unknown>[] {
  const contents: { role: string; parts: Record<string, unknown>[] }[] = [];
  const originalCallIds = new Set<string>();
  for (const message of messages) {
    if (message.role === "system") continue;
    if (message.role === "tool") {
      const part = { functionResponse: {
        name: message.toolName,
        response: responseObject(message.content),
        ...(message.toolCallId && originalCallIds.has(message.toolCallId) ? { id: message.toolCallId } : {}),
      } };
      const previous = contents.at(-1);
      if (previous?.role === "user" && previous.parts.every((item) => "functionResponse" in item)) {
        previous.parts.push(part);
      } else {
        contents.push({ role: "user", parts: [part] });
      }
      continue;
    }
    if (message.role === "assistant" && message.geminiParts?.length) {
      for (const part of message.geminiParts) {
        if (isRecord(part.functionCall) && typeof part.functionCall.id === "string" && part.functionCall.id) {
          originalCallIds.add(part.functionCall.id);
        }
      }
      contents.push({ role: "model", parts: message.geminiParts });
      continue;
    }
    // Legacy/synthetic messages have no original Gemini parts. Do not invent signatures.
    const parts: Record<string, unknown>[] = [];
    if (message.content) parts.push({ text: message.content });
    for (const call of message.toolCalls ?? []) {
      parts.push({
        functionCall: { name: call.name, args: call.arguments },
        ...(call.providerMetadata?.geminiThoughtSignature
          ? { thoughtSignature: call.providerMetadata.geminiThoughtSignature }
          : {}),
      });
    }
    if (parts.length) contents.push({ role: message.role === "assistant" ? "model" : "user", parts });
  }
  return contents;
}

export function parseGeminiParts(parts: Record<string, any>[]): ModelTurn {
  return {
    content: parts.filter((part) => typeof part.text === "string").map((part) => part.text).join(""),
    toolCalls: parts.filter((part) => isRecord(part.functionCall)).map((part, index) => ({
      id: typeof part.functionCall.id === "string" && part.functionCall.id
        ? part.functionCall.id
        : `gemini-${Date.now()}-${index}`,
      name: String(part.functionCall.name),
      arguments: isRecord(part.functionCall.args) ? part.functionCall.args : {},
      ...(typeof (part.thoughtSignature ?? part.thought_signature) === "string" ? {
        providerMetadata: { geminiThoughtSignature: part.thoughtSignature ?? part.thought_signature },
      } : {}),
    })),
    // Keep text/empty/signature-only parts, their ordering, and future provider fields.
    geminiParts: parts,
  };
}
