# AGY 内核的作品工具放行修复

## 现象与原因

AGY 内核能返回文字，但读章节、写章节、激活技能等作品工具一律不执行，运行仍以 `SUCCESS` 结束，没有任何报错。

拦住调用的是 AGY 自己的权限层，不是应用：未配置的 MCP 工具默认为 Ask，而 headless 模式没有交互提示，需要审批却拿不到审批的动作会被拒绝后继续运行。此前写入的 `settings.json` 只有 `modelProvider`，没有放行规则。Codex 内核配置了 `default_tools_approval_mode = "auto"`，所以没有这个问题。

本修复位于 `cli-harness-beta` 分支，不改变 Codex / 原版内核。

## 修复

- `settings.json` 增加 `permissions.allow: ["mcp(openficm/*)"]`，只放行本应用自己的桥接服务。工具权限（允许 / 询问 / 禁用）和作者确认仍由应用执行；原生层拒绝任何超出 `openficm` 范围的放行规则。
- `mcp_config.json` 把每个桥接工具标记为 `eager`。AGY 默认懒加载 MCP 工具，模型要先读取工作区外的工具说明文件，而 default 模式下这类读取同样需要审批。
- 去掉 `--mode default`。`--mode` 的文档取值只有 `accept-edits` / `auto` / `plan`；default 模式改由 `settings.json` 的 `agentMode: ""` 固定。

AGY 自带的 shell、文件写入和网页工具不受影响，仍保持 Ask，headless 下不会被自动执行。

## 依据

- Headless 模式下的权限处理：`https://antigravity.google/docs/cli/headless`（Permissions in headless mode）
- MCP 权限与 `mcp(server/*)` 规则语法：`https://antigravity.google/docs/mcp`、`https://antigravity.google/docs/permissions`
- 懒加载与 eager：`https://antigravity.google/docs/mcp`（Tool loading: lazy vs. eager）
- 执行模式与 `agentMode`：`https://antigravity.google/docs/cli/modes`、`https://antigravity.google/docs/cli/reference`

## 验证与限制

- `node scripts/test-agy-protocol.mjs`、`node scripts/test-harness-config.mjs` 断言启动参数与配置内容；`npm run type-check` 通过。
- 以上依据均为官方文档，未经 AGY CLI 或手机实测；真机上“获取 AGY → 探测 → 需要读写章节的任务”仍是必要的最终验证。
- AGY 对 `--model` 严格校验：模型 ID 不是其已知模型、也未在 `customModelsConfig` 中声明时，任务以 `invalid model selection` 结束。官方文档没有给出声明后的完整写法和 `--model` 取值，本版未处理。
