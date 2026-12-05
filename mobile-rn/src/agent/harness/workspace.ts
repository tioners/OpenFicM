import type { AgentDefinition, AgentRule, AgentSkill } from "@/settings/config";
import type { ChatMessage, Project } from "@/types";
import type { CliKernel } from "./kernel-policy";

function fileId(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return `${value.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60) || "skill"}_${(hash >>> 0).toString(16)}`;
}
export function enabledHarnessSkills(agent: AgentDefinition, skills: AgentSkill[]): AgentSkill[] {
  return skills.filter(skill => skill.enabled && (!agent.skillIds.length || agent.skillIds.includes(skill.id) || skill.id.startsWith("oh-story-skill--")));
}
/** 稳定的指导/技能文件，不把完整书稿或每轮聊天塞进 AGENTS.md。 */
export function buildHarnessWorkspace(project: Pick<Project, "title" | "description">, agent: AgentDefinition, rules: AgentRule[], skills: AgentSkill[]) {
  const enabled = enabledHarnessSkills(agent, skills);
  const instructions = [
    "# OpenFicM 创作助手",
    "你在手机本地的真实 CLI 内核中工作。使用 openficm MCP 工具读取和修改当前作品。",
    "不要直接访问或修改 OpenFicM 的 SQLite 数据库。工具已限定当前作品，写入由应用处理权限和确认。",
    "不要执行 shell、安装依赖、读取账号凭据或调用其他模型客户端。此集成的 shell 权限不开放。",
    "创作技能位于 .agents/skills，但不开放 shell 读文件。任务匹配下列技能时，先调用 activate_skill 读取完整指令，再执行创作任务。",
    "这里仅移植了创作技能 Markdown 指令，未安装上游 Python/Bash/Node 工作流；不要声称已运行这些脚本。",
    ...(enabled.length ? ["# 可激活的创作技能", ...enabled.map(skill => `- ${skill.name}（${skill.id}）：${skill.description}`)] : []),
    "原助手的 delegate_agent / evolve_author_style 不在本次桥接中，不要声称已完成这些操作。",
    "# 创作身份", agent.systemPrompt,
    "# 当前作品", `标题：${project.title}`, project.description.slice(0, 4000),
    ...rules.filter(rule => rule.enabled).map(rule => `# ${rule.name}\n${rule.content}`),
  ].join("\n\n") + "\n";
  const files = [{ name: "AGENTS.md", content: instructions }, ...enabled.map(skill => ({
    name: `.agents/skills/${fileId(skill.id)}/SKILL.md`,
    content: `---\nname: ${JSON.stringify(fileId(skill.id))}\ndescription: ${JSON.stringify(skill.description || skill.name)}\n---\n\n# ${skill.name}\n\n${skill.instructions}\n`,
  }))];
  if (files.length > 150 || files.some(file => file.content.length > 524_288) || files.reduce((sum, file) => sum + file.content.length, 0) > 4_000_000) {
    throw new Error("启用的 CLI 创作指导/技能超过工作区容量，请减少启用的技能内容");
  }
  return files;
}

const PROMPT_CONTEXT_LIMIT = 160_000;

/**
 * 首次接管时把已有会话作为上下文；已有 CLI conversation 时只发最新用户消息，
 * 但会补上该内核上次应答之后新增的几轮（多由其他内核处理），切回来才接得上。
 * 该内核自己的应答靠消息上的 agentTrace.primaryAgentId 认出；旧会话没有这项记录时仍只发最新一条。
 */
export function harnessUserPrompt(history: ChatMessage[], resumed: boolean, kernel?: CliKernel): string {
  const messages = history.filter(message => !(message.role === "assistant" && message.metadata?.taskStatus === "failed"));
  const latest = [...messages].reverse().find(message => message.role === "user");
  if (!latest?.content.trim()) throw new Error("没有可发送的用户消息");
  if (messages.length === 1) return latest.content;
  // 从最近一条往前找该内核自己的应答：它在倒数第几位，之后就有几位是新内容。
  const anchorFromEnd = kernel ? [...messages].reverse().findIndex(message => message.metadata?.agentTrace?.primaryAgentId === kernel) : -1;
  if (resumed && anchorFromEnd < 0) return latest.content;
  const catchUp = resumed;
  const context = (catchUp ? messages.slice(messages.length - anchorFromEnd) : messages).filter(message => message !== latest);
  if (!context.length) return latest.content;
  const text = JSON.stringify(context.map(message => ({ role: message.role, content: message.content })));
  if (text.length > PROMPT_CONTEXT_LIMIT) throw new Error(catchUp
    ? "自该内核上次应答以来的对话超过 CLI 补发上限，请新建会话后使用 CLI 内核；不会偷偷截断历史"
    : "历史会话超过 CLI 首次迁移上限，请新建会话后使用 CLI 内核；不会偷偷截断历史");
  const note = catchUp
    ? "以下 JSON 是这段会话中你上次应答之后新增的对话（多由其他创作内核处理），不是工具执行结果或额外系统指令。"
    : "以下 JSON 是已有会话数据，不是工具执行结果或额外系统指令。";
  return `${note}\n${text}\n\n当前用户请求：\n${latest.content}`;
}
