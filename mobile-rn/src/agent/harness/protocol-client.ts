/** 两种 CLI 的流协议必须按协议结束，不能等进程 EOF。此模块不依赖 RN/数据库。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function createJsonLineDecoder(onLine: (value: Record<string, unknown>) => void, maximum = 2_000_000) {
  let buffer = "";
  function dispatch(line: string) {
    if (!line.trim()) return;
    let value: unknown;
    try { value = JSON.parse(line); } catch { throw new Error("CLI stdout 不是有效的 NDJSON 协议，原始内容未写入错误日志"); }
    if (!isRecord(value)) throw new Error("CLI 返回了无效的 JSON 事件");
    onLine(value);
  }
  return {
    feed(chunk: string) {
      let start = 0;
      for (;;) {
        const end = chunk.indexOf("\n", start);
        if (end < 0) break;
        if (buffer.length + end - start > maximum) throw new Error("CLI 单条事件过大");
        const line = buffer + chunk.slice(start, end); buffer = ""; dispatch(line); start = end + 1;
      }
      buffer += chunk.slice(start);
      if (buffer.length > maximum) throw new Error("CLI 单条事件过大");
    },
    flush() { const remaining = buffer; buffer = ""; dispatch(remaining); },
  };
}

type Pending = { resolve(value: Record<string, unknown>): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> };
export class CodexRpcPeer {
  private sequence = 0;
  private pending = new Map<string | number, Pending>();
  private closed = false;
  constructor(
    private send: (text: string) => Promise<void>,
    private onNotification: (method: string, params: Record<string, unknown>) => void,
    private onRequest: (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>,
    private onFatal: (error: Error) => void,
  ) {}
  request(method: string, params: Record<string, unknown>, timeoutMs = 30_000): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new Error("Codex 进程已停止"));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Codex ${method} 协议请求超时`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send(JSON.stringify({ id, method, params }) + "\n").catch(error => { const entry = this.pending.get(id); if (!entry) return; clearTimeout(entry.timer); this.pending.delete(id); reject(error); });
    });
  }
  notify(method: string, params: Record<string, unknown> = {}): Promise<void> {
    if (this.closed) return Promise.reject(new Error("Codex 进程已停止"));
    return this.send(JSON.stringify({ method, params }) + "\n");
  }
  receive(value: Record<string, unknown>): void {
    if (this.closed) return;
    const id = value.id;
    if (typeof value.method === "string") {
      const params = isRecord(value.params) ? value.params : {};
      if (typeof id === "number" || typeof id === "string") {
        void this.onRequest(value.method, params).then(result => {
          if (!this.closed) return this.send(JSON.stringify({ id, result }) + "\n");
        }).catch(error => {
          if (!this.closed) this.onFatal(error instanceof Error ? error : new Error("Codex 请求处理失败"));
        });
      } else this.onNotification(value.method, params);
      return;
    }
    if (typeof id !== "number" && typeof id !== "string") return;
    const entry = this.pending.get(id); if (!entry) return;
    clearTimeout(entry.timer); this.pending.delete(id);
    if (isRecord(value.error)) entry.reject(new Error(typeof value.error.message === "string" ? value.error.message : "Codex 协议返回错误"));
    else entry.resolve(isRecord(value.result) ? value.result : {});
  }
  close(error = new Error("Codex 进程已停止")): void {
    if (this.closed) return;
    this.closed = true;
    this.pending.forEach(entry => { clearTimeout(entry.timer); entry.reject(error); }); this.pending.clear();
  }
}

/** 只展示 agentMessage，绝不把 reasoning、工具诊断或 stderr 当正文。 */
export function codexFinalText(turn: Record<string, unknown>, streamedItems: Map<string, { text: string; phase?: string }>): string {
  const items = Array.isArray(turn.items) ? turn.items.filter(isRecord).filter(item => item.type === "agentMessage" && typeof item.text === "string") : [];
  const messages = items.length ? items.map(item => ({ text: item.text as string, phase: typeof item.phase === "string" ? item.phase : undefined })) : [...streamedItems.values()];
  const finals = messages.filter(item => item.phase !== "commentary");
  return (finals.length ? finals : messages).map(item => item.text).join("\n\n").trim();
}

/** Accept only the fixed local book bridge's one-call confirmation. App MCP
 * execution still performs the actual author approval. Never persist grants,
 * accept login/URL forms, or approve an external server or unknown tool.
 */
export function codexBookBridgeApproval(params: Record<string, unknown>, allowedTools: ReadonlySet<string>): { action: "accept" | "decline"; content?: Record<string, unknown> } {
  const meta = isRecord(params._meta) ? params._meta : {};
  const schema = isRecord(params.requestedSchema) ? params.requestedSchema : {};
  const properties = isRecord(schema.properties) ? schema.properties : null;
  if (params.serverName === "openficm" && params.mode === "form" && (params.environmentId === null || params.environmentId === undefined)
    && meta.codex_approval_kind === "mcp_tool_call" && typeof meta.tool_name === "string" && allowedTools.has(meta.tool_name)
    && schema.type === "object" && properties !== null && Object.keys(properties).length === 0
    && (!Array.isArray(schema.required) || schema.required.length === 0)) {
    return { action: "accept", content: {} };
  }
  return { action: "decline" };
}
