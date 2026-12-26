import type { AgentRunResult, runAgent } from "@/agent/runtime";
import { agentTools, executeAgentTool } from "@/agent/tools";
import { toolsForAgent } from "@/agent/tool-selection";
import { getProviderCustomHeaders, getSetting, setSetting } from "@/data/repositories";
import { listAttachments, listSearchProviders } from "@/data/workspace-repositories";
import { createId } from "@/lib/id";
import { getConnectionRetrySettings } from "@/llm/client";
import { classifyTransientModelError } from "@/llm/transient-errors";
import type { AgentToolDefinition } from "@/llm/types";
import { getAgentDefinitions, getAgentRules, getAgentSkills, getToolPermissions } from "@/settings/config";
import type { AgentClarificationQuestion, AgentRunTrace, AgentTraceEvent } from "@/types";
import { findSkillByReference } from "../agent-policy";
import { buildAgyProcessArguments, classifyAgyResult, createAgyLineDecoder } from "../agy/protocol";
import { buildCliApiProfile, buildCliSecretEnvironment } from "./api-profile";
import { assertKernelAvailable, type CliKernel } from "./kernel-policy";
import { getHarnessStatuses, returnHarnessTool, startHarness, stopHarness, subscribeHarness, writeHarness } from "./native-bridge";
import { CodexRpcPeer, codexBookBridgeApproval, codexFinalText, createJsonLineDecoder, isRecord } from "./protocol-client";
import { buildHarnessWorkspace, enabledHarnessSkills, harnessUserPrompt } from "./workspace";

type Input = Parameters<typeof runAgent>[0] & { kernel: CliKernel; resendAttempt?: number };
export class HarnessRunError extends Error {
  /** 上游瞬时故障的种类；本轮已有模型输出、调用过工具，或错误与上游无关时为 null。 */
  constructor(message: string, readonly trace: AgentRunTrace, readonly transient: "server" | "rate-limit" | null = null) { super(message); this.name = "HarnessRunError"; }
}
const ASK_USER_TOOL: AgentToolDefinition = {
  name: "ask_user", description: "向作者询问创作方向或澄清当前需求",
  parameters: { type: "object", properties: { questions: { type: "array", items: { type: "object", properties: { title: { type: "string" }, description: { type: "string" }, options: { type: "array", items: { type: "object", properties: { label: { type: "string" }, description: { type: "string" } }, required: ["label"] } } }, required: ["title"] } } }, required: ["questions"] },
};

/**
 * CLI 内核把应用工具都映射到同一个 openficm MCP 服务名下。
 * 同名工具一旦重复送入 MCP 注册表，AGY 会在构造 executor 时直接报：
 * multiple tools resolved with name "mcp_openficm_ask_user"。
 * 真实工具目录已有 ask_user 时优先使用目录定义；备用定义只在旧目录缺失时生效。
 */
function uniqueHarnessTools(tools: AgentToolDefinition[]): AgentToolDefinition[] {
  const seen = new Set<string>();
  return tools.filter((tool) => {
    if (seen.has(tool.name)) return false;
    seen.add(tool.name);
    return true;
  });
}

function cancelled(signal?: AbortSignal): void { if (signal?.aborted) throw new Error("已取消本次任务"); }
function text(value: unknown): string { return typeof value === "string" ? value : ""; }
function traceText(value: unknown): string { return JSON.stringify(value).slice(0, 700); }

/** 上游渠道瞬时不可用时通常几百毫秒内就失败，短间隔重发即可；限流要等窗口恢复，等得久一些。 */
const RESEND_DELAY_MS = [500, 1_000, 2_000];
const RATE_LIMIT_RESEND_DELAY_MS = [5_000, 10_000, 20_000];

function resendDelay(kind: "server" | "rate-limit", attempt: number): number {
  const table = kind === "rate-limit" ? RATE_LIMIT_RESEND_DELAY_MS : RESEND_DELAY_MS;
  return table[Math.min(attempt - 1, table.length - 1)];
}

function attemptLimit(value: number | undefined): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
}

function waitForResend(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error("已取消本次任务")); return; }
    const onAbort = () => { clearTimeout(timer); reject(new Error("已取消本次任务")); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, milliseconds);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * 上游瞬时故障时整轮重发，次数取"连接"设置。runCliAgent 只在本轮没有任何模型输出、也没有调用过工具时
 * 才把错误标成瞬时，所以重发不会重复写入作品；一旦开始输出或用过工具，就原样报错。
 */
export async function runCliAgentWithRetry(input: Input): Promise<AgentRunResult> {
  const retry = await getConnectionRetrySettings();
  for (let attempt = 1; ; attempt += 1) {
    try { return await runCliAgent(attempt === 1 ? input : { ...input, resendAttempt: attempt }); }
    catch (error) {
      if (!(error instanceof HarnessRunError) || !error.transient) throw error;
      const limit = attemptLimit(error.transient === "rate-limit" ? retry.maxRateLimitAttempts : retry.maxServerErrorAttempts);
      if (attempt >= limit) throw error;
      await waitForResend(resendDelay(error.transient, attempt), input.signal);
    }
  }
}

export async function runCliAgent(input: Input): Promise<AgentRunResult> {
  cancelled(input.signal);
  const runId = createId();
  const agentName = input.kernel === "agy" ? "AGY 创作助手" : "Codex 创作助手";
  const rootId = createId();
  const trace: AgentRunTrace = { version: 1, id: runId, status: "running", primaryAgentId: input.kernel, primaryAgentName: agentName, collaborationRequired: false, startedAt: new Date().toISOString(), events: [{ id: rootId, kind: "agent", status: "running", title: agentName, agentName, detail: input.resendAttempt ? `上一次请求遇到上游瞬时错误，自动重发（第 ${input.resendAttempt} 次尝试）` : "检查手机本地 CLI", startedAt: new Date().toISOString() }] };
  const safeText = (value: string) => input.selection.apiKey ? value.split(input.selection.apiKey).join("[redacted]") : value;
  const safeTraceText = (value: unknown) => safeText(traceText(value));
  const publish = () => input.onTrace?.({ ...trace, events: trace.events.map(event => ({ ...event })) });
  const update = (id: string, values: Partial<AgentTraceEvent>) => { const event = trace.events.find(item => item.id === id); if (event) Object.assign(event, values); publish(); };
  publish();
  let unsubscribe: (() => void) | undefined;
  let started = false;
  let peer: CodexRpcPeer | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let conversationId = "";
  let completed = false;
  let resolveTurn!: (value: string) => void;
  let rejectTurn!: (error: Error) => void;
  const finished = new Promise<string>((resolve, reject) => { resolveTurn = resolve; rejectTurn = reject; });
  // 启动阶段 stdout 可能先于 start() 返回；提前观察 rejection，避免未处理 Promise。
  void finished.catch(() => {});
  const fail = (error: Error) => { if (completed) return; completed = true; peer?.close(error); rejectTurn(error); };
  const success = (content: string) => { if (completed) return; completed = true; resolveTurn(content); };
  const abort = () => fail(new Error("已取消本次任务"));
  input.signal?.addEventListener("abort", abort, { once: true });
  let diagnostic = "";
  // 本轮是否已有模型输出、是否调用过工具：两者都没有时，上游瞬时故障才能安全地整轮重发。
  let producedOutput = false;
  let usedTools = false;
  try {
    const statuses = await getHarnessStatuses();
    assertKernelAvailable(input.kernel, statuses);
    cancelled(input.signal);
    const customHeaders = await getProviderCustomHeaders(input.selection.provider);
    const profile = buildCliApiProfile(input.kernel, { providerType: input.selection.provider.type, apiMode: input.selection.provider.apiMode, baseUrl: input.selection.provider.baseUrl, modelId: input.selection.model.modelId, customHeaders });
    const launchEnvironment = buildCliSecretEnvironment(profile, input.selection.apiKey);
    const [agents, rules, skills, permissions, activeAgentId, retry, searchProviders, attachments, webFetch, manageSkills] = await Promise.all([
      getAgentDefinitions(), getAgentRules(), getAgentSkills(), getToolPermissions(), getSetting("agent.activeDefinitionId"), getConnectionRetrySettings(),
      listSearchProviders(), input.sessionId ? listAttachments(input.sessionId) : Promise.resolve([]), getSetting("web.fetchEnabled"), getSetting("agent.skillManagement"),
    ]);
    const selectedAgentId = input.agentId ?? activeAgentId;
    const agent = agents.find(item => item.id === selectedAgentId && item.enabled && item.kind === "primary") ?? agents.find(item => item.enabled && item.kind === "primary");
    if (!agent) throw new Error("没有可用的创作助手定义");
    const enabledSkills = enabledHarnessSkills(agent, skills);
    const tools = uniqueHarnessTools(toolsForAgent(agent, [
      ...agentTools.filter(tool => tool.name !== "evolve_author_style" && tool.name !== "delegate_agent"),
      ASK_USER_TOOL,
    ], {
      webSearch: searchProviders.length > 0,
      webFetch: webFetch === "true" || (searchProviders.length > 0 && webFetch !== "false"),
      attachments: attachments.length > 0,
      skillManagement: manageSkills === "true",
    })).filter(tool => permissions[tool.name] !== "deny");
    const allowed = new Set(tools.map(tool => tool.name));
    let toolCount = 0;
    const executeTool = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
      usedTools = true;
      cancelled(input.signal);
      if (completed) throw new Error("CLI 任务已结束");
      if (!allowed.has(name)) throw new Error("工具不在当前创作助手白名单中");
      if (++toolCount > 100) throw new Error("本轮 CLI 工具调用次数超过上限");
      const eventId = createId(); const permission = permissions[name] ?? "ask";
      trace.events.push({ id: eventId, kind: name === "ask_user" ? "question" : name === "activate_skill" ? "skill" : "tool", status: permission === "ask" ? "waiting" : "running", title: name, agentName, toolName: name, input: safeTraceText(args), startedAt: new Date().toISOString() }); publish();
      try {
        if (permission === "deny") throw new Error("此工具已被禁用");
        if (permission === "ask" && name !== "ask_user") {
          if (!input.approveTool || !await input.approveTool(name, args)) throw new Error("作者未批准此工具，未执行任何写入");
        }
        cancelled(input.signal);
        update(eventId, { status: "running", detail: "正在执行作品工具" });
        let result: Record<string, unknown>;
        if (name === "activate_skill") {
          const requested = text(args.skill_name).trim();
          const skill = findSkillByReference(enabledSkills, requested);
          if (!skill) {
            const known = findSkillByReference(skills, requested);
            if (known && !known.enabled) throw new Error(`技能“${known.name}”尚未启用，不在当前创作助手的已启用列表中`);
            if (known) throw new Error(`技能“${known.name}”不在当前创作助手的已启用列表中（当前智能体未分配该技能）`);
            const listed = enabledSkills.slice(0, 30).map((item) => `${item.name}（${item.id}）`).join("、");
            throw new Error(`技能不在当前创作助手的已启用列表中: ${requested}${listed ? `。可用技能：${listed}` : ""}`);
          }
          result = { skill_id: skill.id, skill_name: skill.name, instructions: skill.instructions };
          update(eventId, { title: `已激活技能：${skill.name}`, detail: skill.description });
        } else if (name === "ask_user") {
          if (!input.askUser) throw new Error("当前界面不能接收创作问题");
          const questions: AgentClarificationQuestion[] = (Array.isArray(args.questions) ? args.questions : []).filter(isRecord).slice(0, 6).map(question => ({ title: text(question.title), description: text(question.description), options: (Array.isArray(question.options) ? question.options : []).filter(isRecord).map(option => ({ label: text(option.label), description: text(option.description) })) }));
          if (!questions.length || questions.some(question => !question.title)) throw new Error("创作问题格式无效");
          update(eventId, { status: "waiting", detail: "等待作者回答" });
          const answer = await input.askUser({ id: eventId, agentName, questions });
          result = { cancelled: answer.cancelled, answers: answer.answers };
        } else result = await executeAgentTool(input.project.id, name, args, { sessionId: input.sessionId ?? null, signal: input.signal });
        update(eventId, { status: "completed", output: safeTraceText(result), completedAt: new Date().toISOString() });
        return result;
      } catch (error) {
        update(eventId, { status: "error", detail: safeText(error instanceof Error ? error.message : "工具执行失败"), completedAt: new Date().toISOString() });
        throw error;
      }
    };
    // CLI 可能并行调用工具；串行执行应用工具，避免多个授权弹窗互相覆盖或章节并发写入。
    let toolQueue: Promise<unknown> = Promise.resolve();
    const queueTool = (name: string, args: Record<string, unknown>) => {
      const result = toolQueue.then(() => executeTool(name, args));
      toolQueue = result.catch(() => {});
      return result;
    };
    const scope = `${input.project.id}:${input.sessionId ?? "unsaved"}:${input.selection.model.id}`;
    const conversationKey = `assistant.cli.conversation.${input.kernel}.${encodeURIComponent(scope)}`;
    const savedConversation = input.sessionId ? await getSetting(conversationKey) : null;
    const prompt = harnessUserPrompt(input.history, Boolean(savedConversation), input.kernel);
    const files = buildHarnessWorkspace(input.project, agent, rules, skills);
    const items = new Map<string, { text: string; phase?: string }>();
    let activeTurnId = "";
    let threadId = "";
    const completedTurns = new Map<string, Record<string, unknown>>();
    const completeCodexTurn = (turn: Record<string, unknown>) => {
      const status = text(turn.status);
      if (status === "completed") success(codexFinalText(turn, items));
      else fail(new Error(status === "interrupted" ? "已取消本次任务" : text(isRecord(turn.error) ? turn.error.message : "") || `Codex 创作任务失败：${status || "未知状态"}`));
    };
    if (input.kernel === "codex") {
      peer = new CodexRpcPeer(line => writeHarness(runId, line), (method, params) => {
        if (params.threadId && threadId && params.threadId !== threadId) return;
        if (method === "item/agentMessage/delta") {
          const id = text(params.itemId); const old = items.get(id) ?? { text: "" };
          old.text += text(params.delta); items.set(id, old); if (old.text) producedOutput = true; update(rootId, { detail: safeText(old.text.slice(-500)) });
        }
        if (method === "item/completed" && isRecord(params.item) && params.item.type === "agentMessage") {
          items.set(text(params.item.id), { text: text(params.item.text), phase: text(params.item.phase) });
          if (text(params.item.text)) producedOutput = true;
        }
        if (method === "turn/completed" && isRecord(params.turn)) {
          const id = text(params.turn.id); completedTurns.set(id, params.turn);
          if (id === activeTurnId) completeCodexTurn(params.turn);
        }
        if (method === "error" && params.willRetry === false) {
          fail(new Error(text(isRecord(params.error) ? params.error.message : "") || "Codex 请求失败"));
        }
      }, async (method, params) => {
        if (method === "mcpServer/elicitation/request") return codexBookBridgeApproval(params, allowed);
        // 作品写入在 MCP 中审批，不授权 CLI 任意命令、补丁或扩大文件权限。
        if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") return { decision: "decline" };
        if (method === "execCommandApproval" || method === "applyPatchApproval") return { decision: "denied" };
        if (method === "item/permissions/requestApproval") return { permissions: {}, scope: "turn", strictAutoReview: true };
        if (method === "item/tool/call") {
          try { const result = await queueTool(text(params.tool), isRecord(params.arguments) ? params.arguments : {}); return { contentItems: [{ type: "inputText", text: JSON.stringify(result) }], success: true }; }
          catch (error) { return { contentItems: [{ type: "inputText", text: error instanceof Error ? error.message : "工具执行失败" }], success: false }; }
        }
        if (method === "item/tool/requestUserInput") {
          const answers: Record<string, { answers: string[] }> = {};
          if (input.askUser && Array.isArray(params.questions)) {
            const questions = params.questions.filter(isRecord);
            const reply = await input.askUser({ id: createId(), agentName, questions: questions.map(question => ({ title: text(question.question) || text(question.header), options: (Array.isArray(question.options) ? question.options : []).filter(isRecord).map(option => ({ label: text(option.label), description: text(option.description) })) })) });
            if (!reply.cancelled) questions.forEach((question, index) => { answers[text(question.id)] = { answers: [reply.answers[index]?.answer ?? ""] }; });
          }
          return { answers };
        }
        throw new Error(`当前手机适配器不支持 Codex 请求 ${method}，未授予额外权限`);
      }, fail);
    }
    const codexDecoder = createJsonLineDecoder(value => peer?.receive(value));
    const agyDecoder = createAgyLineDecoder(event => {
      if (event.kind === "init") conversationId = event.conversationId;
      else if (event.kind === "step" && event.stepType === "agent_response") { if (event.textDelta) producedOutput = true; update(rootId, { detail: safeText(event.textDelta.slice(-500)) }); }
      else if (event.kind === "result") {
        conversationId = event.conversationId || conversationId;
        const status = classifyAgyResult(event.status);
        if (status === "completed") success(event.response);
        else fail(new Error(event.error || (status === "waiting" ? "AGY 需要当前 headless 模式不能提供的授权；没有开启危险全放行权限" : status === "cancelled" ? "已取消本次任务" : `AGY 创作任务未完成：${event.status}`)));
      }
    });
    unsubscribe = subscribeHarness(runId, event => {
      try {
        if (event.type === "stdout") { if (input.kernel === "agy") agyDecoder.feed(event.data ?? ""); else codexDecoder.feed(event.data ?? ""); }
        if (event.type === "stderr") diagnostic = (diagnostic + (event.data ?? "")).slice(-3000);
        if (event.type === "exit") {
          if (input.kernel === "agy") agyDecoder.flush(); else codexDecoder.flush();
          if (!completed) fail(new Error(`手机 ${input.kernel.toUpperCase()} 进程提前退出（${event.code ?? "未知"}）${diagnostic ? `：${diagnostic}` : ""}`));
        }
        if (event.type === "tool" && event.callId && event.name) {
          const callId = event.callId;
          void (async () => {
            try {
              const value: unknown = JSON.parse(event.argumentsJson ?? "{}");
              if (!isRecord(value)) throw new Error("CLI 工具参数不是对象");
              const result = await queueTool(event.name!, value);
              await returnHarnessTool(runId, callId, JSON.stringify(result), false);
            } catch (error) {
              try { await returnHarnessTool(runId, callId, safeText(error instanceof Error ? error.message : "工具执行失败"), true); } catch { /* process already stopped */ }
            }
          })();
        }
      } catch (error) { fail(error instanceof Error ? error : new Error("CLI 协议解析失败")); }
    });
    const argv = input.kernel === "agy" ? buildAgyProcessArguments({ model: input.selection.model.modelId, conversationId: savedConversation || undefined }) : profile.arguments;
    cancelled(input.signal);
    const native = await startHarness({
      runId,
      kernel: input.kernel,
      scope,
      arguments: argv,
      settingsContent: profile.settingsContent,
      auth: {
        kind: "apiKey",
        apiKey: launchEnvironment[profile.apiKeyEnvironmentName],
        baseUrl: profile.publicEnvironment.GOOGLE_GEMINI_BASE_URL || input.selection.provider.baseUrl,
      },
      modelId: input.selection.model.modelId,
      files,
      tools: tools.map(tool => ({ name: tool.name, description: tool.description, inputSchema: tool.parameters })),
    });
    started = true;
    cancelled(input.signal);
    timer = setTimeout(() => fail(new Error("CLI 创作任务超时，已停止本次运行；未自动重发模型请求")), Math.max(retry.requestTimeoutMs, 300_000));
    update(rootId, { detail: "本地 CLI 已启动，正在处理创作请求" });
    if (peer) {
      await peer.request("initialize", { clientInfo: { name: "openficm_android", title: "OpenFicM", version: "0.19.0" }, capabilities: { experimentalApi: true } });
      await peer.notify("initialized");
      const thread = await peer.request(savedConversation ? "thread/resume" : "thread/start", {
        ...(savedConversation ? { threadId: savedConversation } : {}), model: input.selection.model.modelId, modelProvider: "openficm", cwd: native.cwd, approvalPolicy: "on-request", sandbox: "read-only",
      });
      if (!isRecord(thread.thread) || !text(thread.thread.id)) throw new Error("Codex 未返回有效的线程标识");
      threadId = text(thread.thread.id); conversationId = threadId;
      const response = await peer.request("turn/start", { threadId, input: [{ type: "text", text: prompt, text_elements: [] }] });
      if (!isRecord(response.turn) || !text(response.turn.id)) throw new Error("Codex 未返回有效的 turn 标识");
      activeTurnId = text(response.turn.id);
      const done = completedTurns.get(activeTurnId); if (done) completeCodexTurn(done);
    } else await writeHarness(runId, JSON.stringify({ event: "user", message: { content: prompt } }) + "\n");
    const content = await finished;
    cancelled(input.signal);
    if (!content.trim()) throw new Error("CLI 已结束但未返回创作正文，请检查工具执行记录");
    if (input.sessionId && conversationId) await setSetting(conversationKey, conversationId);
    trace.status = "completed"; trace.completedAt = new Date().toISOString(); update(rootId, { status: "completed", detail: "创作请求已完成", completedAt: trace.completedAt });
    return { content: safeText(content), trace: { ...trace, events: trace.events.map(event => ({ ...event })) } };
  } catch (error) {
    const message = safeText(error instanceof Error ? error.message : "手机 CLI 运行失败");
    trace.status = "error"; trace.completedAt = new Date().toISOString(); update(rootId, { status: "error", detail: message, completedAt: trace.completedAt });
    const transient = producedOutput || usedTools ? null : classifyTransientModelError(message);
    throw new HarnessRunError(message, { ...trace, events: trace.events.map(event => ({ ...event })) }, transient);
  } finally {
    if (timer) clearTimeout(timer);
    input.signal?.removeEventListener("abort", abort);
    peer?.close(); unsubscribe?.();
    if (started) { try { await stopHarness(runId); } catch { /* no replacement runtime or silent retry */ } }
  }
}
