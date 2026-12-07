import type { AgentDefinition, AgentSkill } from "@/settings/config";

/**
 * 智能体技能与子智能体委派过滤策略。
 *
 * 远端基础内容包（openficm-agent-catalog.json）绑定在不可变提交与 SHA-256 上，
 * 且曾给 Explore 等只读探索子智能体塞入全部 16 个写作技能；同时安装 oh-story 后，
 * 内置 6 个与 oh-story 7 个子智能体会重叠成 13 个可委派代理。
 * 这里在运行时做无副作用过滤，存量用户与新装用户均立即生效。
 *
 * 纯函数，不依赖 expo 或数据库，可转译后在 Node 里断言。
 */

export type SubagentPreset = "builtin" | "oh-story" | "all";

export const DEFAULT_SUBAGENT_PRESET: SubagentPreset = "builtin";

/** 纯信息检索/提取类只读子智能体：不需要注入写作类技能，避免无谓 activate_skill。 */
const READ_ONLY_RESEARCH_SUBAGENT_IDS = new Set([
  "builtin-agent--explore",
  "oh-story-agent--story-explorer",
  "oh-story-agent--story-researcher",
  "oh-story-agent--chapter-extractor",
]);

export function parseSubagentPreset(value: string | null): SubagentPreset {
  if (value === "oh-story" || value === "all" || value === "builtin") return value;
  return DEFAULT_SUBAGENT_PRESET;
}

export function isReadOnlyResearchSubagent(agent: Pick<AgentDefinition, "id" | "kind">): boolean {
  return agent.kind === "subagent" && READ_ONLY_RESEARCH_SUBAGENT_IDS.has(agent.id);
}

/**
 * 计算智能体在运行时实际可激活的技能列表。
 * 注意：普通自定义智能体 skillIds 为空代表"不限制"，但只读检索子智能体必须显式返回空数组，
 * 避免被回退成全量技能。
 */
export function effectiveSkillsForAgent(
  agent: Pick<AgentDefinition, "id" | "kind" | "skillIds">,
  skills: readonly AgentSkill[],
): AgentSkill[] {
  if (isReadOnlyResearchSubagent(agent)) return [];
  const allowedIds = new Set(agent.skillIds);
  return skills.filter((skill) => skill.enabled && (!allowedIds.size || allowedIds.has(skill.id)));
}

/**
 * 按委派分组策略筛选主智能体可委派的子智能体：
 * - "builtin"：仅暴露内置 6 个子智能体 + 用户自定义子智能体（内置全关闭时回退全部可用子智能体）；
 * - "oh-story"：仅暴露 oh-story 7 个子智能体 + 用户自定义子智能体（未安装或全关闭时回退）；
 * - "all"：暴露全部已启用的白名单子智能体。
 */
export function filterDelegatesByPreset(
  agent: Pick<AgentDefinition, "kind" | "delegatableAgentIds">,
  allAgents: readonly AgentDefinition[],
  preset: SubagentPreset,
): AgentDefinition[] {
  if (agent.kind !== "primary") return [];
  const allowedIds = new Set(agent.delegatableAgentIds);
  const candidates = allAgents.filter(
    (candidate) => candidate.enabled && candidate.kind === "subagent" && allowedIds.has(candidate.id),
  );
  if (preset === "all") return candidates;
  if (preset === "oh-story") {
    const hasRemote = candidates.some((candidate) => candidate.source === "remote");
    return hasRemote
      ? candidates.filter((candidate) => candidate.source === "remote" || candidate.source === "custom")
      : candidates;
  }
  const hasBuiltin = candidates.some((candidate) => candidate.source === "builtin");
  return hasBuiltin
    ? candidates.filter((candidate) => candidate.source === "builtin" || candidate.source === "custom")
    : candidates;
}
