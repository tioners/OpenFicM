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

// 供应商的规则按域名 + 模型识别，不把用户贴出的公告外推到其他服务或 GPT。
test('AnyRouter Gemini requires AGY regardless of configured transport', () => {
  for (const kernel of ['native', 'codex']) {
    assert.throws(() => policy.assertKernelCompatibility(kernel, gemini), /必须使用真正的 AGY/);
    assert.throws(() => policy.assertKernelCompatibility(kernel, { ...gemini, providerType: 'openai-compatible' }), /必须使用真正的 AGY/);
  }
  assert.doesNotThrow(() => policy.assertKernelCompatibility('agy', gemini));
});
test('service matching allows actual subdomains but not lookalike domains', () => {
  for (const host of ['anyrouter.top', 'api.anyrouter.top', 'ANYROUTER.TOP.']) {
    assert.equal(policy.requiresAnyRouterAgy({ ...gemini, baseUrl: `https://${host}/v1beta` }), true);
  }
  for (const host of ['anyrouter.top.example.org', 'notanyrouter.top', 'example.org']) {
    assert.equal(policy.requiresAnyRouterAgy({ ...gemini, baseUrl: `https://${host}` }), false);
  }
  assert.equal(policy.requiresAnyRouterAgy({ ...gemini, baseUrl: 'not-a-url' }), false);
});
test('GPT and unrelated Gemini providers are not constrained by the supplied announcement', () => {
  assert.doesNotThrow(() => policy.assertKernelCompatibility('native', gpt));
  assert.doesNotThrow(() => policy.assertKernelCompatibility('codex', gpt));
  assert.doesNotThrow(() => policy.assertKernelCompatibility('native', { ...gemini, baseUrl: 'https://generativelanguage.googleapis.com/v1beta' }));
  assert.equal(policy.requiresAnyRouterAgy({ ...gemini, modelId: 'not-gemini-4-neon' }), false);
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
