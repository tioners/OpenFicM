/** Preserve opaque provider metadata across tool-call stream chunks. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function mergeToolMetadata(
  previous: Record<string, unknown> | undefined,
  incoming: Record<string, unknown>,
): Record<string, unknown> {
  const result = { ...previous };
  for (const [key, value] of Object.entries(incoming)) {
    // A later empty chunk must not erase an already received signature.
    if (value === undefined || value === null || value === "") continue;
    const merged = isRecord(result[key]) && isRecord(value)
      ? mergeToolMetadata(result[key], value)
      : value;
    Object.defineProperty(result, key, { value: merged, enumerable: true, writable: true, configurable: true });
  }
  return result;
}

/** Normalize relay aliases into Google's OpenAI-compatible extra_content shape. */
export function openAiExtraContent(call: Record<string, any>): Record<string, unknown> | undefined {
  let extra: Record<string, unknown> | undefined;
  const sources = [call.function, call].filter(isRecord);
  for (const source of sources) {
    for (const key of ["providerMetadata", "provider_metadata", "extraContent", "extra_content"]) {
      const candidate = source[key];
      if (!isRecord(candidate)) continue;
      const normalized = isRecord(candidate.openAiExtraContent)
        ? candidate.openAiExtraContent
        : typeof candidate.geminiThoughtSignature === "string"
          ? { google: { thought_signature: candidate.geminiThoughtSignature } }
          : candidate;
      extra = mergeToolMetadata(extra, normalized);
    }
    const signature = source.thought_signature ?? source.thoughtSignature;
    if (typeof signature === "string" && signature.trim()
      && !(isRecord(extra?.google) && typeof extra.google.thought_signature === "string" && extra.google.thought_signature)) {
      extra = mergeToolMetadata(extra, { google: { thought_signature: signature } });
    }
  }
  return extra && Object.keys(extra).length ? extra : undefined;
}
