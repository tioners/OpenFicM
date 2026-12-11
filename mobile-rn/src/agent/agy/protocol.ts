/** 官方 AGY headless NDJSON 协议；仅解析 stdout，不把 stderr 的登录/权限提示当作模型正文。 */
export type AgyStatus = "SUCCESS" | "ERROR" | "CANCELED" | "INTERRUPTED" | "INVALID" | "WAITING" | "RUNNING";

export type AgyEvent =
  | { kind: "init"; conversationId: string; permissionMode: string; raw: Record<string, unknown> }
  | { kind: "step"; conversationId: string; stepIndex: number | null; stepType: string; state: string; textDelta: string; raw: Record<string, unknown> }
  | { kind: "result"; conversationId: string; status: string; response: string; error: string; usage: Record<string, unknown> | null; raw: Record<string, unknown> }
  | { kind: "unknown"; eventName: string; raw: Record<string, unknown> };

export class AgyProtocolError extends Error {
  constructor(message: string) { super(message); this.name = "AgyProtocolError"; }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function text(value: unknown): string { return typeof value === "string" ? value : ""; }

/**
 * AGY 期望 stdout 是 NDJSON；如果上游/中转站把 HTML 反爬页写进流，
 * 原来的 JSON 错误会把整段混淆脚本回显给用户，并误导成 AGY 协议损坏。
 */
export function classifyAgyNonJsonOutput(line: string): "html-challenge" | "invalid-json" {
  const sample = line.trimStart().slice(0, 2_000).toLowerCase();
  if (sample.startsWith("<!doctype html") || sample.startsWith("<html") || sample.includes("<script")
    || sample.includes("acw_sc__v2") || sample.includes("cf-chl-") || sample.includes("challenge-platform")) {
    return "html-challenge";
  }
  return "invalid-json";
}

export const AGY_HTML_CHALLENGE_MESSAGE = "AGY 上游返回了 HTML 反爬/验证页面，而不是流式 JSON。请检查 Gemini Base URL 是否为可直连的 API 地址，或更换当前中转站；不要把网页地址、管理面板地址或带网页登录验证的地址填给 AGY。";

export function formatAgyErrorMessage(message: string): string {
  const kind = classifyAgyNonJsonOutput(message);
  if (kind === "html-challenge") return AGY_HTML_CHALLENGE_MESSAGE;
  // AGY result.error 可能带着完整的 HTML，不能原样写进 trace/错误气泡。
  if (message.length > 4_000) return `${message.slice(0, 4_000)}…（错误详情已截断）`;
  return message;
}

export function formatAgyProtocolError(line: string): string {
  const kind = classifyAgyNonJsonOutput(line);
  if (kind === "html-challenge") return AGY_HTML_CHALLENGE_MESSAGE;
  return "AGY stdout 返回了无法解析的 JSON 事件";
}

export function parseAgyEvent(line: string): AgyEvent {
  let value: unknown;
  try { value = JSON.parse(line); } catch { throw new AgyProtocolError(formatAgyProtocolError(line)); }
  if (!isRecord(value) || typeof value.event !== "string") throw new AgyProtocolError("AGY stdout 事件缺少 event 字段");
  if (value.event === "init") {
    const init = isRecord(value.init) ? value.init : {};
    return { kind: "init", conversationId: text(value.conversation_id), permissionMode: text(init.permission_mode), raw: value };
  }
  if (value.event === "step_update") {
    if (!isRecord(value.step_update)) throw new AgyProtocolError("AGY step_update 缺少事件内容");
    const step = value.step_update;
    return { kind: "step", conversationId: text(step.conversation_id), stepIndex: typeof step.step_index === "number" && Number.isInteger(step.step_index) ? step.step_index : null,
      stepType: text(step.step_type), state: text(step.state), textDelta: text(step.text_delta), raw: value };
  }
  if (value.event === "result") {
    if (!isRecord(value.result) || typeof value.result.status !== "string") throw new AgyProtocolError("AGY result 缺少状态");
    const result = value.result;
    return { kind: "result", conversationId: text(result.conversation_id), status: text(result.status), response: text(result.response), error: text(result.error),
      usage: isRecord(result.usage) ? result.usage : null, raw: value };
  }
  // 新版本的额外事件不应导致旧客户端崩溃；由调用层决定是否展示。
  return { kind: "unknown", eventName: value.event, raw: value };
}

export function classifyAgyResult(status: string): "completed" | "failed" | "cancelled" | "waiting" | "running" {
  if (status === "SUCCESS") return "completed";
  if (status === "CANCELED" || status === "INTERRUPTED") return "cancelled";
  if (status === "WAITING") return "waiting";
  if (status === "RUNNING") return "running";
  return "failed";
}

/** result 是一轮结束，不是进程结束；同一进程之后还可以接收下一轮 prompt。 */
export function createAgyLineDecoder(onEvent: (event: AgyEvent) => void, maxLineCharacters = 2_000_000): { feed(chunk: string): void; flush(): void } {
  if (!Number.isInteger(maxLineCharacters) || maxLineCharacters < 1) throw new AgyProtocolError("AGY 事件长度上限无效");
  let buffer = "";
  const dispatch = (line: string) => {
    if (line.length > maxLineCharacters) throw new AgyProtocolError("AGY 单条事件超过长度上限");
    const normalized = line.replace(/\r$/, "");
    if (normalized.trim()) onEvent(parseAgyEvent(normalized));
  };
  return {
    feed(chunk) {
      // 逐行处理大块输入，避免多条合法短事件因为同一 chunk 太大被误拒绝。
      let start = 0;
      for (;;) {
        const end = chunk.indexOf("\n", start);
        if (end < 0) break;
        const piece = chunk.slice(start, end);
        if (buffer.length + piece.length > maxLineCharacters) throw new AgyProtocolError("AGY 单条事件超过长度上限");
        const line = buffer + piece;
        buffer = "";
        dispatch(line);
        start = end + 1;
      }
      const remaining = chunk.slice(start);
      if (buffer.length + remaining.length > maxLineCharacters) throw new AgyProtocolError("AGY 单条事件超过长度上限");
      buffer += remaining;
    },
    flush() { const line = buffer; buffer = ""; if (line) dispatch(line); },
  };
}

export function encodeAgyPrompt(content: string): string {
  if (typeof content !== "string" || !content.trim()) throw new AgyProtocolError("不能向 AGY 发送空提示词");
  return JSON.stringify({ event: "user", message: { content } }) + "\n";
}

export function buildAgyProcessArguments(options: { model?: string; conversationId?: string; agent?: string } = {}): string[] {
  // 必须由原生 ProcessBuilder / exec argv 调用，禁止拼成 shell 命令。保留权限，不使用危险的全放行标志。
  // --mode 的文档取值只有 accept-edits / auto / plan；default 模式改由 settings.json 的 agentMode: "" 固定。
  const args = ["--input-format", "stream-json", "--output-format", "stream-json"];
  for (const [flag, value] of [["--model", options.model], ["--conversation", options.conversationId], ["--agent", options.agent]] as const) {
    if (value === undefined) continue;
    if (!value.trim() || value.startsWith("-") || /[\u0000\r\n]/.test(value)) throw new AgyProtocolError("AGY 启动参数无效");
    args.push(flag, value);
  }
  return args;
}
