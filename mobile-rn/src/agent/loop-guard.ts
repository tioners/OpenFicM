/**
 * 智能体迭代预算与死循环保护。
 *
 * 区分"正常多步写作流程"与"真正卡死的重复调用"：
 * - 允许更充裕的默认步数（可在设置页调整），避免正常读设定+写章+核对撞上过低的硬上限；
 * - 对无写入间隔的完全相同只读查询做分级拦截（提醒 -> 阻断 -> 中止），并对连续纯报错轮次早停。
 *
 * 纯函数与无外部依赖状态机，可转译后在 Node 中直接断言。
 */

export const DEFAULT_MAX_AGENT_ITERATIONS = 24;
export const MIN_MAX_AGENT_ITERATIONS = 6;
export const MAX_MAX_AGENT_ITERATIONS = 60;
export const SUBAGENT_MAX_ITERATIONS_CAP = 15;
const MIN_TOTAL_MODEL_REQUESTS = 48;
const MAX_CONSECUTIVE_ERROR_ONLY_TURNS = 4;
const MAX_CONSECUTIVE_BLOCKED_ONLY_TURNS = 2;

const REPEAT_TRACKED_TOOL_PATTERN = /^(list_|read_|search_|web_|query_|get_|activate_skill$)/;
const NON_MUTATING_CONTROL_TOOLS = new Set(["ask_user", "write_plan"]);

export interface AgentIterationBudget {
  maxIterations: number;
  subagentMaxIterations: number;
  maxTotalModelRequests: number;
}

export function parseMaxAgentIterations(value: string | null): number | null {
  if (value === null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= MIN_MAX_AGENT_ITERATIONS && parsed <= MAX_MAX_AGENT_ITERATIONS
    ? parsed
    : null;
}

export function resolveAgentIterationBudget(raw: string | null): AgentIterationBudget {
  const maxIterations = parseMaxAgentIterations(raw) ?? DEFAULT_MAX_AGENT_ITERATIONS;
  return {
    maxIterations,
    subagentMaxIterations: Math.min(maxIterations, SUBAGENT_MAX_ITERATIONS_CAP),
    maxTotalModelRequests: Math.max(MIN_TOTAL_MODEL_REQUESTS, maxIterations * 2),
  };
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return Object.fromEntries(entries.map(([key, item]) => [key, canonicalizeValue(item)]));
}

export function toolCallSignature(name: string, args: Record<string, unknown>): string {
  return `${name}:${JSON.stringify(canonicalizeValue(args))}`;
}

export type ToolCallGuardDecision =
  | { action: "allow" }
  | { action: "warn"; notice: string }
  | { action: "block"; reason: string }
  | { action: "abort"; reason: string };

export interface TurnGuardOutcome {
  abort: boolean;
  reason?: string;
}

export function createLoopGuard() {
  const repeatCounts = new Map<string, number>();
  let consecutiveErrorOnlyTurns = 0;
  let consecutiveBlockedOnlyTurns = 0;

  return {
    beforeToolCall(name: string, args: Record<string, unknown>): ToolCallGuardDecision {
      if (!REPEAT_TRACKED_TOOL_PATTERN.test(name)) return { action: "allow" };
      const signature = toolCallSignature(name, args);
      const seen = repeatCounts.get(signature) ?? 0;
      if (seen === 0) return { action: "allow" };
      if (seen === 1) {
        return {
          action: "warn",
          notice: `本轮已调用过完全相同的 ${name} 且期间未发生写入，请直接复用已有结果推进任务，不要反复重读。`,
        };
      }
      if (seen === 2) {
        return {
          action: "block",
          reason: `本轮已重复调用相同参数的 ${name} 达到 3 次且期间未发生写入。已阻止本次重复读取，请直接利用已有信息完成任务。`,
        };
      }
      return {
        action: "abort",
        reason: `连续重复调用相同工具（${name}），已自动停止以避免死循环`,
      };
    },

    recordToolOutcome(
      name: string,
      args: Record<string, unknown>,
      outcome: "success" | "error" | "blocked",
    ): void {
      if (REPEAT_TRACKED_TOOL_PATTERN.test(name)) {
        if (outcome === "success" || outcome === "blocked") {
          const signature = toolCallSignature(name, args);
          repeatCounts.set(signature, (repeatCounts.get(signature) ?? 0) + 1);
        }
        return;
      }
      if (outcome === "success" && !NON_MUTATING_CONTROL_TOOLS.has(name)) {
        // 发生写入或子智能体委派后，作品状态可能已变化，清空只读重复计数。
        repeatCounts.clear();
      }
    },

    afterTurn(summary: { totalCalls: number; errorCalls: number; blockedCalls: number }): TurnGuardOutcome {
      if (summary.totalCalls > 0 && summary.blockedCalls === summary.totalCalls) {
        consecutiveBlockedOnlyTurns += 1;
      } else {
        consecutiveBlockedOnlyTurns = 0;
      }
      if (summary.totalCalls > 0 && summary.errorCalls === summary.totalCalls) {
        consecutiveErrorOnlyTurns += 1;
      } else {
        consecutiveErrorOnlyTurns = 0;
      }
      if (consecutiveBlockedOnlyTurns >= MAX_CONSECUTIVE_BLOCKED_ONLY_TURNS) {
        return { abort: true, reason: "多次重复调用相同工具且未推进任务，已自动停止" };
      }
      if (consecutiveErrorOnlyTurns >= MAX_CONSECUTIVE_ERROR_ONLY_TURNS) {
        return { abort: true, reason: "连续多轮工具调用全部失败，已自动停止，请检查报错详情后重试" };
      }
      return { abort: false };
    },
  };
}
