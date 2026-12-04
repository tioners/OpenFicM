# 原版内核工具调用签名修复

## 现象与范围

工具执行后的后续模型请求可能报 `Function call is missing a thought_signature`。
此修复位于 `cli-harness-beta` 分支的原版请求层，不改变 Codex / AGY 的选择或兼容性校验。
普通版 `main` 分支不变；CLI 测试 APK 与对应源码由 `0.18.0-cli-beta.5` 单独提供。

## 修复

- Gemini 原生接口保存完整模型 `parts`，后续工具轮次原样回传，包含正文、空 part、签名及并行调用顺序；不合并、挪动或伪造签名。
- 模型实际返回 function call ID 时，工具结果回传对应 ID；不把本地生成的 ID 当成模型 ID。
- OpenAI Chat Completions 兼容接口合并流式工具附加字段，后续空字段不覆盖已收到的签名；兼容顶层及 function 内的签名字段。
- Anthropic Messages 兼容接口保留原始 thinking / tool_use 等内容块，组装 thinking_delta 和 signature_delta，工具执行后保留原始顺序与签名。
- Agent 循环传递原始供应商内容；现有工具权限和上下文裁剪逻辑不变。

## 验证与限制

- `node mobile-rn/scripts/test-llm-streams.mjs`：23 项针对性断言通过。
- `npm --prefix mobile-rn run type-check`：通过。
- 不含手机实测结论，也未进行真实模型调用；手机反馈仍是必要的最终验证。
- 若供应商返回到 APP 前已丢失签名，本修复不能恢复它，也不会使用跳过签名校验的占位符。
