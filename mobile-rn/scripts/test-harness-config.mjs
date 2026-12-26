import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { fileURLToPath } from 'node:url';

// 与现有脚本一致：执行真实 TS 模块的转译结果；不发网络请求，不使用真实 Key。
const moduleUrls = new Map();
function moduleUrl(filename) {
  const absolute = path.resolve(filename);
  if (moduleUrls.has(absolute)) return moduleUrls.get(absolute);
  let js = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  js = js.replace(/from\s+(["'])(\.[^"']+)\1/g, (_, quote, specifier) => {
    return `from ${quote}${moduleUrl(path.resolve(path.dirname(absolute), specifier + '.ts'))}${quote}`;
  });
  const url = 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
  moduleUrls.set(absolute, url);
  return url;
}
const root = fileURLToPath(new URL('../src/agent/harness/', import.meta.url));
const policy = await import(moduleUrl(path.join(root, 'kernel-policy.ts')));
const api = await import(moduleUrl(path.join(root, 'api-profile.ts')));
const gpt = { providerType: 'openai-compatible', baseUrl: 'https://anyrouter.top/v1', apiMode: 'responses', modelId: 'gpt-6.1-sol' };
const gemini = { providerType: 'google-genai', baseUrl: 'https://anyrouter.top', apiMode: 'chat-completions', modelId: 'gemini-4-neon' };

// 内核由用户选择：不按供应商域名或模型强制内核，应用不替服务商执行使用公告。
test('no provider host or model forces a kernel', () => {
  for (const baseUrl of ['https://anyrouter.top', 'https://api.anyrouter.top/v1beta', 'https://generativelanguage.googleapis.com/v1beta', 'https://relay.example.org', 'not-a-url']) {
    for (const modelId of ['gemini-4-neon', 'gemini-2.5-pro', 'gpt-6.1-sol', 'custom-model']) {
      assert.doesNotThrow(() => policy.assertKernelCompatibility('native', { ...gemini, baseUrl, modelId }));
    }
  }
  assert.doesNotThrow(() => policy.assertKernelCompatibility('agy', gemini));
  assert.doesNotThrow(() => policy.assertKernelCompatibility('codex', gpt));
  // Gemini 模型名配 OpenAI Responses 接口时同样可以交给 Codex，由用户决定。
  assert.doesNotThrow(() => policy.assertKernelCompatibility('codex', { ...gpt, baseUrl: 'https://api.anyrouter.top/v1', modelId: 'gemini-4-neon' }));
  assert.equal('requiresAnyRouterAgy' in policy, false);
});
test('built-in assistant requests are not gated by the kernel policy', () => {
  const client = fs.readFileSync(path.resolve(root, '../../llm/client.ts'), 'utf8');
  assert.doesNotMatch(client, /assertKernelCompatibility|requires\w*Agy/);
});
test('API-Key AGY profile uses official Gemini settings and distinct argv', () => {
  const profile = api.buildCliApiProfile('agy', gemini);
  // --mode 没有 default 这个取值；default 模式按文档用空 agentMode 固定。
  // headless 回答不了 Ask，不放行的 MCP 工具会被静默拒绝；只放行本应用的桥接服务。
  assert.deepEqual(JSON.parse(profile.settingsContent), {
    modelProvider: 'gemini',
    agentMode: '',
    permissions: { allow: ['mcp(openficm/*)'] },
  });
  assert.equal(profile.settingsRelativePath, '.gemini/antigravity-cli/settings.json');
  assert.equal(profile.apiKeyEnvironmentName, 'GEMINI_API_KEY');
  assert.deepEqual(profile.publicEnvironment, { GOOGLE_GEMINI_BASE_URL: gemini.baseUrl });
  assert.deepEqual(profile.arguments, ['--input-format', 'stream-json', '--output-format', 'stream-json', '--model', 'gemini-4-neon']);
  assert.ok(!profile.arguments.includes('--dangerously-skip-permissions'));
});
test('AGY never silently interprets an OpenAI-compatible provider as Gemini', () => {
  assert.throws(() => api.buildCliApiProfile('agy', gpt), /Gemini 兼容接口/);
  assert.throws(() => api.buildCliApiProfile('agy', { ...gemini, providerType: 'openai-compatible' }), /Gemini 兼容接口/);
});
test('Codex profile uses custom Responses and local stdio rather than a remote host', () => {
  const profile = api.buildCliApiProfile('codex', gpt);
  assert.equal(profile.settingsRelativePath, 'config.toml');
  assert.match(profile.settingsContent, /wire_api = "responses"/);
  assert.match(profile.settingsContent, /requires_openai_auth = false/);
  assert.match(profile.settingsContent, /env_key = "OPENFICM_CODEX_API_KEY"/);
  assert.match(profile.settingsContent, /sandbox_mode = "read-only"/);
  assert.deepEqual(profile.arguments, ['app-server', '--listen', 'stdio://']);
});
test('Codex rejects other API protocols instead of creating an untested converter', () => {
  assert.throws(() => api.buildCliApiProfile('codex', { ...gpt, apiMode: 'chat-completions' }), /Responses/);
  assert.throws(() => api.buildCliApiProfile('codex', { ...gpt, providerType: 'anthropic' }), /Responses/);
});
test('profile contents and argv contain no API Key, secret env is created only on launch', () => {
  const fakeKey = 'FAKE_TEST_KEY_NOT_A_CREDENTIAL';
  for (const [kernel, model] of [['agy', gemini], ['codex', gpt]]) {
    const profile = api.buildCliApiProfile(kernel, model);
    const before = JSON.stringify(profile);
    const env = api.buildCliSecretEnvironment(profile, fakeKey);
    assert.equal(env[profile.apiKeyEnvironmentName], fakeKey);
    assert.equal(JSON.stringify(profile), before);
    assert.ok(!before.includes(fakeKey));
    assert.deepEqual(Object.keys(env).sort(), [...Object.keys(profile.publicEnvironment), profile.apiKeyEnvironmentName].sort());
  }
});
test('blank or control-character credentials are rejected without echoing them', () => {
  const profile = api.buildCliApiProfile('agy', gemini);
  for (const key of ['', ' ', ' key', 'key ', 'FAKE\nKEY', 'FAKE\0KEY']) {
    assert.throws(() => api.buildCliSecretEnvironment(profile, key), error => error.message.includes('API Key') && !error.message.includes('FAKE'));
  }
});
test('base URL path and version prefix are preserved without duplicated v1beta', () => {
  for (const baseUrl of ['https://example.org', 'https://example.org/v1beta', 'https://example.org/custom/gemini/']) {
    assert.equal(api.buildCliApiProfile('agy', { ...gemini, baseUrl }).publicEnvironment.GOOGLE_GEMINI_BASE_URL, baseUrl);
  }
});
test('only HTTPS and loopback HTTP endpoints are accepted', () => {
  for (const url of ['https://example.org/v1', 'http://127.0.0.1:1234', 'http://localhost:1234/v1', 'http://[::1]:1234']) {
    assert.equal(api.validateCliBaseUrl(url), url);
  }
  for (const url of ['http://example.org', 'file:///tmp/key', 'https://user:password@example.org', 'https://example.org?key=fake', 'https://example.org#fake', 'https://example.org/\nkey', 'https:example.org', 'https:/example.org', 'https://example.org/\\path']) {
    assert.throws(() => api.validateCliBaseUrl(url), policy.KernelConfigurationError);
  }
});
test('full request URLs cannot accidentally serve as CLI base URLs', () => {
  for (const path of ['/v1/responses', '/v1/chat/completions', '/v1beta/models/gemini-4-neon', '/v1beta/models/gemini-4-neon:generateContent']) {
    assert.throws(() => api.validateCliBaseUrl('https://example.org' + path), /基础地址/);
  }
});
test('flags and control characters cannot be injected through model ID', () => {
  for (const modelId of ['--dangerously-skip-permissions', '', 'model\n[unsafe]', 'model\0name', ' model']) {
    assert.throws(() => api.buildCliApiProfile('codex', { ...gpt, modelId }), /模型 ID/);
  }
  const id = 'model"; $(not-a-command)';
  const profile = api.buildCliApiProfile('codex', { ...gpt, modelId: id });
  assert.ok(profile.settingsContent.includes('model = ' + JSON.stringify(id)));
  assert.ok(!profile.arguments.includes(id));
});
test('binding keys are independent per model, not shared per provider', () => {
  assert.notEqual(policy.kernelSettingKey('gpt-id'), policy.kernelSettingKey('gemini-id'));
  assert.equal(policy.kernelSettingKey('a/b'), 'assistant.kernel.model.a%2Fb');
  for (const id of ['', 'x'.repeat(201), 'model\0id']) assert.throws(() => policy.kernelSettingKey(id));
});
test('legacy models retain native runtime; invalid explicit preferences fail closed', () => {
  assert.equal(policy.parseSavedKernel(null), 'native');
  for (const value of ['native', 'agy', 'codex']) assert.equal(policy.parseSavedKernel(value), value);
  for (const value of ['', 'auto', 'unknown']) assert.throws(() => policy.parseSavedKernel(value), /配置无效/);
});
test('missing real CLI cannot be disguised by silently falling back', () => {
  const availability = { agy: { available: false, reason: '尚未打包' }, codex: { available: false } };
  for (const kernel of ['agy', 'codex']) assert.throws(() => policy.assertKernelAvailable(kernel, availability), /不会静默切回/);
  assert.doesNotThrow(() => policy.assertKernelAvailable('native', availability));
  assert.doesNotThrow(() => policy.assertKernelAvailable('agy', { ...availability, agy: { available: true } }));
});

test('unknown CLI kernels fail closed rather than defaulting to Codex', () => {
  for (const kernel of ['native', 'unknown', null]) assert.throws(() => api.buildCliApiProfile(kernel, gpt), /未知的 CLI/);
});

test('Codex CLI profile forwards custom HTTP headers as TOML http_headers', () => {
  const profile = api.buildCliApiProfile('codex', {
    ...gpt,
    customHeaders: [
      { key: 'x-opencode-session', value: 'ses_abc' },
      { key: 'X-Title', value: 'OpenFicM "quoted"' },
    ],
  });
  assert.ok(profile.settingsContent.includes(
    'http_headers = { "x-opencode-session" = "ses_abc", "X-Title" = "OpenFicM \\"quoted\\"" }',
  ));
  assert.ok(profile.settingsContent.indexOf('requires_openai_auth = false') < profile.settingsContent.indexOf('http_headers = {'));
  assert.ok(profile.settingsContent.indexOf('http_headers = {') < profile.settingsContent.indexOf('[agents]'));
});

test('Codex profile without custom headers keeps the previous config unchanged', () => {
  const profile = api.buildCliApiProfile('codex', gpt);
  assert.equal(profile.settingsContent.includes('http_headers'), false);
});

test('invalid custom HTTP headers are rejected before building CLI profiles', () => {
  assert.throws(
    () => api.buildCliApiProfile('codex', { ...gpt, customHeaders: [{ key: 'Bad Header', value: 'x' }] }),
    /请求头名称无效/,
  );
});

const protocol = await import(moduleUrl(path.join(root, 'protocol-client.ts')));
test('Codex mobile config disables code host, arbitrary execution and built-in delegates', () => {
 const profile=api.buildCliApiProfile('codex',gpt);
 for(const key of ['shell_tool','view_image','code_mode','code_mode_only','code_mode_host','multi_agent_v2','plugins','hooks','image_generation']) assert.ok(profile.settingsContent.includes(`${key} = false`));
 assert.match(profile.settingsContent,/\[agents\]\nenabled = false/); assert.match(profile.settingsContent,/web_search = "disabled"/);
});
const elicitation={serverName:'openficm',environmentId:null,mode:'form',_meta:{codex_approval_kind:'mcp_tool_call',tool_name:'read_chapter'},requestedSchema:{type:'object',properties:{}}};
test('fixed local MCP confirmation accepts one call without persistent permission',()=>{
 assert.deepEqual(protocol.codexBookBridgeApproval(elicitation,new Set(['read_chapter'])),{action:'accept',content:{}});
});
test('unknown tools and foreign or remote MCP servers never receive permission',()=>{
 for(const params of [{...elicitation,serverName:'other'},{...elicitation,environmentId:'remote'},{...elicitation,_meta:{...elicitation._meta,tool_name:'shell'}}]) assert.deepEqual(protocol.codexBookBridgeApproval(params,new Set(['read_chapter'])),{action:'decline'});
});
test('MCP login, URL and data-collection elicitations are declined',()=>{
 for(const params of [{...elicitation,mode:'url'},{...elicitation,_meta:{codex_approval_kind:'user_verification',tool_name:'read_chapter'}},{...elicitation,requestedSchema:{type:'object',properties:{password:{type:'string'}}}},{...elicitation,requestedSchema:{type:'object',properties:{},required:['token']}}]) assert.deepEqual(protocol.codexBookBridgeApproval(params,new Set(['read_chapter'])),{action:'decline'});
});

const subscription = { providerType: 'chatgpt_subscription', baseUrl: 'https://api.openai.com/v1', apiMode: 'responses', modelId: 'gpt-6-luna' };

test('ChatGPT subscription compatibility allows Native and Codex, and rejects AGY', () => {
  assert.doesNotThrow(() => policy.assertKernelCompatibility('native', subscription));
  assert.doesNotThrow(() => policy.assertKernelCompatibility('codex', subscription));
  assert.throws(() => policy.assertKernelCompatibility('agy', subscription), /AGY/);
});

test('ChatGPT subscription Codex profile uses openai_chatgpt_plan, ACCESS_TOKEN, official URL and disables WebSocket', () => {
  const profile = api.buildCliApiProfile('codex', subscription);
  assert.equal(profile.settingsRelativePath, 'config.toml');
  assert.equal(profile.modelProvider, 'openai_chatgpt_plan');
  assert.equal(profile.authKind, 'chatgptSubscription');
  assert.equal(profile.apiKeyEnvironmentName, 'ACCESS_TOKEN');
  assert.deepEqual(profile.arguments, ['app-server', '--listen', 'stdio://']);
  assert.match(profile.settingsContent, /model_provider = "openai_chatgpt_plan"/);
  assert.match(profile.settingsContent, /\[model_providers\.openai_chatgpt_plan\]/);
  assert.match(profile.settingsContent, /name = "ChatGPT plan"/);
  assert.ok(profile.settingsContent.includes('base_url = "https://api.openai.com/v1"'));
  assert.match(profile.settingsContent, /env_key = "ACCESS_TOKEN"/);
  assert.match(profile.settingsContent, /wire_api = "responses"/);
  assert.match(profile.settingsContent, /requires_openai_auth = false/);
  assert.match(profile.settingsContent, /supports_websockets = false/);
  assert.equal(profile.settingsContent.includes('OPENFICM_CODEX_API_KEY'), false);
  assert.equal(profile.settingsContent.includes('[model_providers.openficm]'), false);
  assert.equal(profile.settingsContent.includes('http_headers'), false);
  for (const key of ['shell_tool', 'view_image', 'code_mode', 'code_mode_only', 'code_mode_host', 'tool_search', 'multi_agent_v2', 'plugins', 'hooks']) {
    assert.ok(profile.settingsContent.includes(`${key} = false`));
  }
  assert.throws(() => api.buildCliSecretEnvironment(profile, 'FAKE_TOKEN'), /原生层直接注入/);

  const apiKeyProfile = api.buildCliApiProfile('codex', gpt);
  assert.equal(apiKeyProfile.modelProvider, 'openficm');
  assert.equal(apiKeyProfile.authKind, 'apiKey');
  assert.equal(apiKeyProfile.settingsContent.includes('supports_websockets'), false);
});

test('ChatGPT subscription Codex profile rejects non-official baseUrl and custom HTTP headers', () => {
  for (const badUrl of ['https://relay.example.org/v1', 'https://api.openai.com/v1/', 'http://127.0.0.1:1234/v1']) {
    assert.throws(() => api.buildCliApiProfile('codex', { ...subscription, baseUrl: badUrl }), /官方接口地址/);
  }
  assert.throws(
    () => api.buildCliApiProfile('codex', { ...subscription, customHeaders: [{ key: 'X-Custom', value: '1' }] }),
    /不支持自定义 HTTP 请求头/,
  );
  assert.throws(() => api.buildCliApiProfile('agy', subscription), /AGY/);
});
