import { buildAgyProcessArguments } from "../agy/protocol";
import { validateCustomHeaders, type HttpHeader } from "../../llm/custom-headers";
import {
  assertKernelCompatibility,
  KernelConfigurationError,
  type CliKernel,
  type KernelModelProfile,
} from "./kernel-policy";

export const CHATGPT_SUBSCRIPTION_BASE_URL = "https://api.openai.com/v1";
export const CHATGPT_SUBSCRIPTION_MODEL_PROVIDER = "openai_chatgpt_plan";

export interface CliApiProfile {
  kernel: CliKernel;
  /** 相对独立的 CLI HOME / CODEX_HOME；不得写入用户原有 CLI 配置。 */
  settingsRelativePath: string;
  settingsContent: string;
  /** 交给原生 ProcessBuilder 的独立参数，禁止拼成 shell 命令。 */
  arguments: string[];
  /** 环境变量名称，不包含密钥本身。 */
  apiKeyEnvironmentName: "GEMINI_API_KEY" | "OPENFICM_CODEX_API_KEY" | "ACCESS_TOKEN";
  publicEnvironment: Record<string, string>;
  /** Codex 线程启动/恢复使用的 provider 标识；AGY 保持默认值不使用该字段。 */
  modelProvider: "openficm" | "openai_chatgpt_plan";
  authKind: "apiKey" | "chatgptSubscription";
}

/** 保留用户的路径（包括版本前缀），不猜测或重复追加 /v1、/v1beta。 */
export function validateCliBaseUrl(value: string): string {
  const baseUrl = value.trim();
  if (!/^https?:\/\//i.test(baseUrl) || /[\u0000-\u0020\u007f\\]/.test(baseUrl)) throw new KernelConfigurationError("CLI API 地址无效");
  let url: URL;
  try { url = new URL(baseUrl); } catch { throw new KernelConfigurationError("CLI API 地址无效"); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase());
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) || url.username || url.password || url.search || url.hash) {
    throw new KernelConfigurationError("CLI API 地址必须是 HTTPS，或手机本地回环 HTTP 地址，且不能在地址中携带凭据、查询参数或片段");
  }
  // 配置应是基础地址，而不是某次生成请求的完整 URL。
  if (/\/(?:responses|chat\/completions|models(?:\/.*)?|[^/]*:(?:streamGenerateContent|generateContent))\/?$/i.test(url.pathname)) {
    throw new KernelConfigurationError("请填写 CLI API 基础地址，而不是完整的模型请求路径");
  }
  return baseUrl;
}

function validateModelId(value: string): string {
  if (!value.trim() || value !== value.trim() || value.startsWith("-") || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new KernelConfigurationError("CLI 模型 ID 无效");
  }
  return value;
}

const CODEX_MOBILE_RESTRICTED_SECTIONS = [
  "[agents]",
  "enabled = false",
  "",
  "[features]",
  "shell_tool = false",
  "view_image = false",
  // 直接暴露作品 MCP，不依赖额外 V8 Code Mode host，不开放 CLI 自带子代理/插件。
  "code_mode = false",
  "code_mode_only = false",
  "code_mode_host = false",
  "multi_agent = false",
  "multi_agent_v2 = false",
  "multi_agent_v2_dynamic_tools = false",
  "tool_search = false",
  "memories = false",
  "goals = false",
  "plugins = false",
  "hooks = false",
  "plugin_hooks = false",
  "image_generation = false",
  "",
];

/** 公共配置可持久化，但不写 API Key、不创建谷歌/OpenAI 会员登录状态。 */
export function buildCliApiProfile(kernel: CliKernel, model: KernelModelProfile): CliApiProfile {
  if (kernel !== "agy" && kernel !== "codex") throw new KernelConfigurationError("未知的 CLI 内核");
  const baseUrl = validateCliBaseUrl(model.baseUrl);
  const modelId = validateModelId(model.modelId);
  assertKernelCompatibility(kernel, { ...model, baseUrl });
  if (model.providerType === "chatgpt_subscription") {
    if (baseUrl !== CHATGPT_SUBSCRIPTION_BASE_URL) {
      throw new KernelConfigurationError("ChatGPT 订阅仅允许使用 OpenAI 官方接口地址 https://api.openai.com/v1");
    }
    if ((model.customHeaders?.length ?? 0) > 0) {
      throw new KernelConfigurationError("ChatGPT 订阅不支持自定义 HTTP 请求头");
    }
    const subscriptionSettings = [
      `model = ${JSON.stringify(modelId)}`,
      `model_provider = ${JSON.stringify(CHATGPT_SUBSCRIPTION_MODEL_PROVIDER)}`,
      'approval_policy = "on-request"',
      'sandbox_mode = "read-only"',
      'web_search = "disabled"',
      "",
      `[model_providers.${CHATGPT_SUBSCRIPTION_MODEL_PROVIDER}]`,
      'name = "ChatGPT plan"',
      `base_url = ${JSON.stringify(CHATGPT_SUBSCRIPTION_BASE_URL)}`,
      'env_key = "ACCESS_TOKEN"',
      'wire_api = "responses"',
      "requires_openai_auth = false",
      "supports_websockets = false",
      "",
      ...CODEX_MOBILE_RESTRICTED_SECTIONS,
    ];
    return {
      kernel,
      settingsRelativePath: "config.toml",
      settingsContent: subscriptionSettings.join("\n"),
      arguments: ["app-server", "--listen", "stdio://"],
      apiKeyEnvironmentName: "ACCESS_TOKEN",
      publicEnvironment: {},
      modelProvider: CHATGPT_SUBSCRIPTION_MODEL_PROVIDER,
      authKind: "chatgptSubscription",
    };
  }
  let customHeaders: HttpHeader[] = [];
  try {
    customHeaders = validateCustomHeaders(model.customHeaders ?? []);
  } catch (error) {
    throw new KernelConfigurationError(error instanceof Error ? error.message : "自定义请求头无效");
  }
  if (kernel === "agy") {
    return {
      kernel,
      settingsRelativePath: ".gemini/antigravity-cli/settings.json",
      settingsContent: JSON.stringify({
        modelProvider: "gemini",
        // 文档规定的固定 default 模式写法；--mode 的取值里没有 default。
        agentMode: "",
        // headless 无法回答 Ask，未放行的 MCP 工具会被静默拒绝。只放行本应用自己的桥接服务，
        // 读写权限仍由应用的工具权限和作者确认决定。
        permissions: { allow: ["mcp(openficm/*)"] },
      }, null, 2) + "\n",
      arguments: buildAgyProcessArguments({ model: modelId }),
      apiKeyEnvironmentName: "GEMINI_API_KEY",
      publicEnvironment: { GOOGLE_GEMINI_BASE_URL: baseUrl },
      modelProvider: "openficm",
      authKind: "apiKey",
    };
  }
  // JSON 字符串的转义是 TOML 基本字符串可接受的子集；不把模型 ID 或地址拼成可执行配置。
  const httpHeadersLine = customHeaders.length
    ? `http_headers = { ${customHeaders.map((header) => `${JSON.stringify(header.key)} = ${JSON.stringify(header.value)}`).join(", ")} }`
    : null;
  const settings = [
    `model = ${JSON.stringify(modelId)}`,
    'model_provider = "openficm"',
    'approval_policy = "on-request"',
    'sandbox_mode = "read-only"',
    'web_search = "disabled"',
    "",
    "[model_providers.openficm]",
    'name = "OpenFicM API"',
    `base_url = ${JSON.stringify(baseUrl)}`,
    'env_key = "OPENFICM_CODEX_API_KEY"',
    'wire_api = "responses"',
    "requires_openai_auth = false",
    ...(httpHeadersLine ? [httpHeadersLine] : []),
    "",
    ...CODEX_MOBILE_RESTRICTED_SECTIONS,
  ];
  return {
    kernel,
    settingsRelativePath: "config.toml",
    settingsContent: settings.join("\n"),
    arguments: ["app-server", "--listen", "stdio://"],
    apiKeyEnvironmentName: "OPENFICM_CODEX_API_KEY",
    publicEnvironment: {},
    modelProvider: "openficm",
    authKind: "apiKey",
  };
}

/** 仅启动时读取 SecureStore 后使用。不要存储、打印此对象，也不要继承其他 CLI 的认证变量。 */
export function buildCliSecretEnvironment(profile: CliApiProfile, apiKey: string): Record<string, string> {
  if (profile.authKind === "chatgptSubscription") {
    throw new KernelConfigurationError("ChatGPT 订阅凭据由原生层直接注入，不通过 JS 构建密钥环境");
  }
  if (!apiKey.trim() || apiKey !== apiKey.trim() || /[\u0000-\u001f\u007f]/.test(apiKey)) {
    throw new KernelConfigurationError("CLI API Key 为空或格式无效，请重新保存");
  }
  return { ...profile.publicEnvironment, [profile.apiKeyEnvironmentName]: apiKey };
}
