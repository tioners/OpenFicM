/** Real Codex process smoke test, with isolated HOME, fake API key and loopback-only fixtures.
 * This does NOT test Android execution or AnyRouter availability.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { buildCodexMobileCatalog } from './codex-catalog.mjs';
const arg = process.argv.indexOf('--binary');
if (arg < 0 || !process.argv[arg + 1]) throw new Error('Pass --binary with the installed official Codex executable. Never point at a shell wrapper.');
const binary = path.resolve(process.argv[arg + 1]);
const catalogArg = process.argv.indexOf('--model-catalog');
if (catalogArg < 0 || !process.argv[catalogArg + 1]) throw new Error('Pass --model-catalog with models-manager/models.json from the pinned official source');
const modelCatalog = buildCodexMobileCatalog(JSON.parse(fs.readFileSync(process.argv[catalogArg + 1], 'utf8')));
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const urls = new Map();
function moduleUrl(file) {
 file = path.resolve(file); if (urls.has(file)) return urls.get(file);
 let js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
 js = js.replace(/from\s+(["'])(\.[^"']+)\1/g, (_, q, s) => `from ${q}${moduleUrl(path.resolve(path.dirname(file), s + '.ts'))}${q}`);
 const url = 'data:text/javascript;base64,' + Buffer.from(js).toString('base64'); urls.set(file, url); return url;
}
const { buildCliApiProfile } = await import(moduleUrl(path.join(root, 'src/agent/harness/api-profile.ts')));
const { CodexRpcPeer, codexBookBridgeApproval, createJsonLineDecoder, codexFinalText } = await import(moduleUrl(path.join(root, 'src/agent/harness/protocol-client.ts')));
const fakeKey = 'FAKE_LOOPBACK_CODEX_TEST_KEY_NOT_A_CREDENTIAL';
const fakeMcpToken = 'FAKE_LOOPBACK_MCP_TOKEN_NOT_A_CREDENTIAL';
const expectedText = '本地创作工具桥接验证成功。';
let responses = 0, calls = 0, toolName = '', toolNamespace, child, peer, failure;
const methods = [], streamed = new Map();
const openResponses = new Set();
let resolveDone, rejectDone;
const done = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject; });
done.catch(() => {});
const server = http.createServer(async (req, res) => {
 try {
  if (req.url === '/mcp') {
   assert.equal(req.headers.authorization, `Bearer ${fakeMcpToken}`);
   if (req.method !== 'POST') { res.writeHead(405).end(); return; }
   const chunks = []; for await (const chunk of req) chunks.push(chunk);
   const rpc = JSON.parse(Buffer.concat(chunks).toString());
   if (!Object.hasOwn(rpc, 'id')) { res.writeHead(202).end(); return; }
   let result;
   if (rpc.method === 'initialize') result = { protocolVersion: '2025-03-26', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'openficm-book-tools', version: '1.0.0' } };
   else if (rpc.method === 'tools/list') result = { tools: [{ name: 'read_current_book', description: 'Read the current OpenFicM book', inputSchema: { type: 'object', properties: {}, additionalProperties: false } }] };
   else if (rpc.method === 'tools/call') { assert.equal(rpc.params.name, 'read_current_book'); calls++; result = { content: [{ type: 'text', text: JSON.stringify({ title: '回环测试作品' }) }], isError: false }; }
   else if (rpc.method === 'resources/list') result = { resources: [] };
   else if (rpc.method === 'prompts/list') result = { prompts: [] };
   else result = {};
   res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result })); return;
  }
  if (req.url?.startsWith('/v1/models')) { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [{ id: 'gpt-6.1-sol', object: 'model' }] })); return; }
  assert.equal(req.url, '/v1/responses');
  assert.equal(req.method, 'POST'); assert.equal(req.headers.authorization, `Bearer ${fakeKey}`);
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  assert.equal(body.model, 'gpt-6.1-sol'); assert.equal(body.stream, true);
  responses++;
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
  openResponses.add(res); res.on('close', () => openResponses.delete(res));
  const send = (type, extra = {}) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...extra })}\n\n`);
  const responseId = `resp_smoke_${responses}`;
  send('response.created', { response: { id: responseId, status: 'in_progress', output: [] } });
  let item;
  if (responses === 1) {
   const catalogs = [...(body.tools ?? []), ...body.input.filter(item => item.type === 'additional_tools').flatMap(item => item.tools ?? [])];
   const flattened = catalogs.flatMap(tool => tool.type === 'namespace' ? tool.tools.map(member => ({ ...member, namespace: tool.name })) : [tool]);
   const exposed = flattened.find(tool => tool.name?.includes('read_current_book'));
   if (!exposed) console.error('Exposed tool names:', flattened.map(tool => `${tool.namespace ?? ''}.${tool.name}`));
   if (!exposed) console.error('Unknown catalog shapes:', catalogs.filter(t => !t.name).map(t => ({ type:t.type,keys:Object.keys(t),tools:t.tools?.map(m => ({name:m.name,type:m.type})) })));
   assert.ok(exposed, 'The real CLI did not directly expose the configured MCP book tool');
   assert.ok(!flattened.some(tool => ['exec', 'exec_command', 'shell', 'spawn_agent', 'delegate_agent'].includes(tool.name)), 'Unexpected CLI execution or delegation tools exposed');
   toolName = exposed.name; toolNamespace = exposed.namespace;
   item = { type: 'function_call', id: 'fc_smoke', call_id: 'call_smoke', name: toolName, namespace: toolNamespace, arguments: '{}' };
   send('response.output_item.added', { output_index: 0, item: { ...item, arguments: '' } });
   send('response.function_call_arguments.delta', { item_id: item.id, output_index: 0, delta: '{}' });
   send('response.function_call_arguments.done', { item_id: item.id, output_index: 0, arguments: '{}' });
   send('response.output_item.done', { output_index: 0, item });
  } else {
   assert.equal(responses, 2); assert.equal(calls, 1);
   assert.ok(body.input?.some(item => item.type === 'function_call_output' && item.call_id === 'call_smoke'), 'MCP output was not returned to the model');
   item = { type: 'message', id: 'msg_smoke', role: 'assistant', status: 'completed', phase: 'final_answer', content: [{ type: 'output_text', text: expectedText, annotations: [] }] };
   send('response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress', content: [] } });
   send('response.content_part.added', { item_id: item.id, output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } });
   send('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta: expectedText });
   send('response.output_text.done', { item_id: item.id, output_index: 0, content_index: 0, text: expectedText });
   send('response.content_part.done', { item_id: item.id, output_index: 0, content_index: 0, part: item.content[0] });
   send('response.output_item.done', { output_index: 0, item });
  }
  send('response.completed', { response: { id: responseId, status: 'completed', output: [item], usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } } });
  // Intentionally keep HTTP response open: completion must not depend on EOF.
 } catch (error) { failure = error; rejectDone(error); if (!res.headersSent) res.writeHead(500); res.end(); }
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}`;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'openficm-codex-loopback-'));
const workspace = path.join(home, 'workspace'); fs.mkdirSync(workspace);
const profile = buildCliApiProfile('codex', { providerType: 'openai-compatible', apiMode: 'responses', baseUrl: base + '/v1', modelId: 'gpt-6.1-sol' });
const catalogFile = path.join(home, 'model-catalog.json'); fs.writeFileSync(catalogFile, JSON.stringify(modelCatalog));
fs.writeFileSync(path.join(home, 'config.toml'), 'model_catalog_json = ' + JSON.stringify(catalogFile) + '\n' + profile.settingsContent + `\n[mcp_servers.openficm]\nurl = ${JSON.stringify(base + '/mcp')}\nbearer_token_env_var = "OPENFICM_TOOL_BRIDGE_TOKEN"\ndefault_tools_approval_mode = "auto"\n`);
fs.writeFileSync(path.join(workspace, 'AGENTS.md'), 'Use the openficm MCP book tools. Do not execute commands or edit files.\n');
const environment = { PATH: process.env.PATH ?? '', HOME: home, USERPROFILE: home, CODEX_HOME: home, TMPDIR: home, TEMP: home, TMP: home, OPENFICM_CODEX_API_KEY: fakeKey, OPENFICM_TOOL_BRIDGE_TOKEN: fakeMcpToken, OTEL_SDK_DISABLED: 'true' };
for (const name of ['SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT']) if (process.env[name]) environment[name] = process.env[name];
let stderr = '';
const timer = setTimeout(() => rejectDone(new Error('Real CLI loopback smoke timed out')), 60000);
try {
 child = spawn(binary, profile.arguments, { cwd: workspace, env: environment, shell: false, windowsHide: true, stdio: ['pipe','pipe','pipe'] });
 child.on('error', rejectDone); child.on('exit', code => rejectDone(new Error(`Real Codex exited early (${code})`)));
 child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-4000); });
 peer = new CodexRpcPeer(async line => { if (!child.stdin.write(line)) await once(child.stdin, 'drain'); }, (method, params) => {
  methods.push(method);
  if (method === 'item/agentMessage/delta') streamed.set(params.itemId, { text: (streamed.get(params.itemId)?.text ?? '') + params.delta });
  if (method === 'item/completed' && params.item?.type === 'agentMessage') streamed.set(params.item.id, { text: params.item.text, phase: params.item.phase });
  if (method === 'turn/completed') {
   if (params.turn.status !== 'completed') rejectDone(new Error('CLI turn failed: ' + JSON.stringify(params.turn.error ?? params.turn.status)));
   else resolveDone(codexFinalText(params.turn, streamed));
  }
  if (method === 'error' && params.willRetry === false) rejectDone(new Error(params.error?.message ?? 'CLI error'));
 }, async (method, params) => {
  if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') return { decision: 'decline' };
  if (method === 'mcpServer/elicitation/request') return codexBookBridgeApproval(params, new Set(['read_current_book']));
  throw new Error('Unexpected CLI server request: ' + method);
 }, rejectDone);
 const decoder = createJsonLineDecoder(value => peer.receive(value));
 child.stdout.on('data', chunk => { try { decoder.feed(chunk.toString()); } catch (error) { rejectDone(error); } });
 await peer.request('initialize', { clientInfo: { name: 'openficm_android', title: 'OpenFicM', version: '0.17.1' }, capabilities: { experimentalApi: true } });
 await peer.notify('initialized');
 const thread = await peer.request('thread/start', { model: 'gpt-6.1-sol', modelProvider: 'openficm', cwd: workspace, approvalPolicy: 'on-request', sandbox: 'read-only' });
 assert.ok(thread.thread?.id);
 await peer.request('turn/start', { threadId: thread.thread.id, input: [{ type: 'text', text: 'Read the current book using its MCP tool, then confirm.', text_elements: [] }] });
 assert.equal(await done, expectedText);
 assert.equal(responses, 2); assert.equal(calls, 1); assert.ok(methods.includes('turn/completed'));
 console.log(JSON.stringify({ passed: true, realCli: true, realAndroid: false, realProvider: false, responsesRequests: responses, mcpToolCalls: calls, completedWithoutHttpEof: true }));
} catch (error) {
 console.error('Isolated real-CLI smoke failed:', failure?.message ?? error.message);
 // Isolated fake credentials only; never include raw CLI output from user sessions.
 console.error(stderr.replaceAll(fakeKey, '[REDACTED]').replaceAll(fakeMcpToken, '[REDACTED]'));
 process.exitCode = 1;
} finally {
 clearTimeout(timer); peer?.close(); child?.kill();
 for (const res of openResponses) res.destroy();
 server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
 // Preserve the newly-created isolated fixture directory for diagnosis; no recursive deletion.
}
