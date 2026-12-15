/**
 * 自定义 HTTP 请求头的解析、校验与合并。
 *
 * 供应商配置在 SecureStore 中保存 JSON 数组，这里保持纯函数以便离线回归测试；
 * 实际发起请求时由客户端把自定义请求头合并到默认请求头之后（同名覆盖，大小写不敏感）。
 */

export interface HttpHeader {
  key: string;
  value: string;
}

export const MAX_CUSTOM_HEADERS = 50;
const MAX_HEADER_VALUE_LENGTH = 8_192;
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
// fetch/OkHttp 会自行管理或禁止设置这些请求头，允许用户覆盖只会得到运行时错误。
const RESTRICTED_HEADERS = new Set([
  "host",
  "content-length",
  "connection",
  "transfer-encoding",
  "upgrade",
  "keep-alive",
  "proxy-connection",
  "te",
  "trailer",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function validateCustomHeaders(input: unknown): HttpHeader[] {
  if (!Array.isArray(input)) throw new Error("自定义请求头格式无效");
  if (input.length > MAX_CUSTOM_HEADERS) throw new Error(`自定义请求头最多 ${MAX_CUSTOM_HEADERS} 个`);
  const seen = new Set<string>();
  const headers: HttpHeader[] = [];
  for (const item of input) {
    if (!isRecord(item) || typeof item.key !== "string" || typeof item.value !== "string") {
      throw new Error("自定义请求头格式无效");
    }
    const key = item.key.trim();
    const value = item.value.trim();
    if (!key) throw new Error("请求头名称不能为空");
    if (!HEADER_NAME_PATTERN.test(key)) throw new Error(`请求头名称无效：${key}`);
    if (/[\u0000-\u0008\u000a-\u001f\u007f]/.test(value)) {
      throw new Error(`请求头 ${key} 的值不能包含换行或控制字符`);
    }
    if (value.length > MAX_HEADER_VALUE_LENGTH) throw new Error(`请求头 ${key} 的值过长`);
    const lower = key.toLowerCase();
    if (RESTRICTED_HEADERS.has(lower)) throw new Error(`不支持自定义 ${key} 请求头`);
    if (seen.has(lower)) throw new Error(`请求头 ${key} 重复`);
    seen.add(lower);
    headers.push({ key, value });
  }
  return headers;
}

/** 文本输入框格式：每行一个“名称: 值”，以 # 开头的行和空行会被忽略。 */
export function parseHeaderLines(text: string): HttpHeader[] {
  const headers: Array<{ key: string; value: string }> = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) throw new Error(`请求头格式无效：“${line}”，应为 名称: 值`);
    headers.push({
      key: line.slice(0, colon).trim(),
      value: line.slice(colon + 1).trim(),
    });
  }
  return validateCustomHeaders(headers);
}

export function formatHeaderLines(headers: HttpHeader[]): string {
  return headers.map((header) => `${header.key}: ${header.value}`).join("\n");
}

export function serializeCustomHeaders(headers: HttpHeader[]): string {
  return JSON.stringify(validateCustomHeaders(headers));
}

/** 读取 SecureStore 中的 JSON；旧数据损坏时退回空列表，不阻塞供应商使用。 */
export function parseCustomHeadersJson(raw: string | null | undefined): HttpHeader[] {
  if (!raw) return [];
  try {
    return validateCustomHeaders(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function customHeadersToRecord(headers: HttpHeader[]): Record<string, string> {
  const record: Record<string, string> = {};
  for (const header of headers) record[header.key] = header.value;
  return record;
}

/**
 * 合并默认请求头和自定义请求头。请求头名称大小写不敏感：自定义值覆盖默认值，
 * 并把最终名称统一为自定义配置里的写法。
 */
export function mergeRequestHeaders(
  base: Record<string, string>,
  custom: HttpHeader[],
): Record<string, string> {
  const merged = new Map<string, { key: string; value: string }>();
  for (const [key, value] of Object.entries(base)) {
    merged.set(key.toLowerCase(), { key, value });
  }
  for (const header of custom) {
    merged.set(header.key.toLowerCase(), { key: header.key, value: header.value });
  }
  const result: Record<string, string> = {};
  for (const { key, value } of merged.values()) result[key] = value;
  return result;
}
