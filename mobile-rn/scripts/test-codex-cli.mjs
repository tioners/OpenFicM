/** Real Codex process smoke test, with isolated HOME, fake credential and loopback-only fixtures.
 * This does NOT test Android execution or external provider availability.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { buildCodexMobileCatalog } from "./codex-catalog.mjs";

function option(flag) {
  const index = process.argv.indexOf(flag);
  return index < 0 ? undefined : process.argv[index + 1];
}
const binaryArg = option("--binary");
if (!binaryArg) throw new Error("Pass --binary with the installed official Codex executable. Never point at a shell wrapper.");
const binary = path.resolve(binaryArg);
const subscriptionMode = process.argv.includes("--subscription");
const modelId = option("--model") || (subscriptionMode ? "gpt-6-luna" : "gpt-6.1-sol");
const upstreamCatalogPath = option("--model-catalog");
const prebuiltCatalogPath = option("--prebuilt-catalog");
if (!upstreamCatalogPath && !prebuiltCatalogPath) {
  throw new Error("Pass --model-catalog <upstream models.json> or --prebuilt-catalog <codex-model-catalog.json>");
}
const modelCatalog = prebuiltCatalogPath
  ? JSON.parse(fs.readFileSync(prebuiltCatalogPath, "utf8"))
  : buildCodexMobileCatalog(JSON.parse(fs.readFileSync(upstreamCatalogPath, "utf8")));

function ensureSubscriptionModelInCatalog(catalog, slug) {
  if (catalog.models.some(m => m.slug === slug)) return catalog;
  const template = catalog.models.find(m => m.slug === "gpt-6-luna") || catalog.models.find(m => m.use_responses_lite);
  assert.ok(template, "No use_responses_lite template found in catalog");
  const cloned = {
    ...structuredClone(template),
    slug,
    display_name: slug,
    tool_mode: "direct",
    supports_search_tool: false,
    apply_patch_tool_type: null,
    multi_agent_version: null,
    multi_agent_tools_in_code_mode: false,
    use_responses_lite: true,
    prefer_websockets: false,
    default_service_tier: null,
    service_tiers: [],
    additional_speed_tiers: [],
  };
  return { ...catalog, models: [...catalog.models, cloned] };
}

const effectiveCatalog = subscriptionMode ? ensureSubscriptionModelInCatalog(modelCatalog, modelId) : modelCatalog;
const root = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
const urls = new Map();
function moduleUrl(file) {
  file = path.resolve(file);
  if (urls.has(file)) return urls.get(file);
  let js = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  js = js.replace(/from\s+(["'])(\.[^"']+)\1/g, (_, q, s) => `from ${q}${moduleUrl(path.resolve(path.dirname(file), s + ".ts"))}${q}`);
  const url = "data:text/javascript;base64," + Buffer.from(js).toString("base64");
  urls.set(file, url);
  return url;
}
const { buildCliApiProfile, CHATGPT_SUBSCRIPTION_BASE_URL } = await import(moduleUrl(path.join(root, "src/agent/harness/api-profile.ts")));
const { CodexRpcPeer, codexBookBridgeApproval, createJsonLineDecoder, codexFinalText } = await import(moduleUrl(path.join(root, "src/agent/harness/protocol-client.ts")));
let expectedBearer = subscriptionMode ? "FAKE_LOOPBACK_CHATGPT_SUBSCRIPTION_ACCESS_TOKEN" : "FAKE_LOOPBACK_CODEX_TEST_KEY_NOT_A_CREDENTIAL";
const fakeMcpToken = "FAKE_LOOPBACK_MCP_TOKEN_NOT_A_CREDENTIAL";
const expectedText = "本地创作工具桥接验证成功。";
let responses = 0, calls = 0, sawAdditionalTools = false, toolName = "", toolNamespace, child, peer, failure;
const methods = [], streamed = new Map();
const openResponses = new Set();
let resolveTurnDone, rejectTurnDone;
let turnDone = new Promise((resolve, reject) => { resolveTurnDone = resolve; rejectTurnDone = reject; });
turnDone.catch(() => {});

const server = http.createServer(async (req, res) => {
  try {
    if (req.url === "/mcp") {
      assert.equal(req.headers.authorization, `Bearer ${fakeMcpToken}`);
      if (req.method !== "POST") { res.writeHead(405).end(); return; }
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const rpc = JSON.parse(Buffer.concat(chunks).toString());
      if (!Object.hasOwn(rpc, "id")) { res.writeHead(202).end(); return; }
      let result;
      if (rpc.method === "initialize") result = { protocolVersion: "2025-03-26", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "openficm-book-tools", version: "1.0.0" } };
      else if (rpc.method === "tools/list") result = { tools: [{ name: "read_current_book", description: "Read the current OpenFicM book", inputSchema: { type: "object", properties: {}, additionalProperties: false } }] };
      else if (rpc.method === "tools/call") { assert.equal(rpc.params.name, "read_current_book"); calls++; result = { content: [{ type: "text", text: JSON.stringify({ title: "回环测试作品" }) }], isError: false }; }
      else if (rpc.method === "resources/list") result = { resources: [] };
      else if (rpc.method === "prompts/list") result = { prompts: [] };
      else result = {};
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
      return;
    }
    if (req.url?.startsWith("/v1/models")) {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ object: "list", data: [{ id: modelId, object: "model" }] }));
      return;
    }
    assert.equal(req.url, "/v1/responses");
    assert.equal(req.method, "POST");
    assert.equal(req.headers.authorization, `Bearer ${expectedBearer}`);
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(body.model, modelId);
    assert.equal(body.stream, true);
    responses++;
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    openResponses.add(res); res.on("close", () => openResponses.delete(res));
    const send = (type, extra = {}) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...extra })}\n\n`);
    const responseId = `resp_smoke_${responses}`;
    send("response.created", { response: { id: responseId, status: "in_progress", output: [] } });
    let item;
    if (responses === 1) {
      const additionalTools = body.input.filter(entry => entry.type === "additional_tools").flatMap(entry => entry.tools ?? []);
      if (additionalTools.length > 0) sawAdditionalTools = true;
      const catalogs = [...(body.tools ?? []), ...additionalTools];
      const flattened = catalogs.flatMap(tool => tool.type === "namespace" ? tool.tools.map(member => ({ ...member, namespace: tool.name })) : [tool]);
      const exposed = flattened.find(tool => tool.name?.includes("read_current_book"));
      assert.ok(exposed, "The real CLI did not directly expose the configured MCP book tool");
      assert.ok(!flattened.some(tool => ["exec", "exec_command", "shell", "spawn_agent", "delegate_agent"].includes(tool.name)), "Unexpected CLI execution or delegation tools exposed");
      if (subscriptionMode) assert.ok(sawAdditionalTools, "Subscription model did not deliver tools via additional_tools");
      toolName = exposed.name; toolNamespace = exposed.namespace;
      item = { type: "function_call", id: "fc_smoke", call_id: "call_smoke", name: toolName, namespace: toolNamespace, arguments: "{}" };
      send("response.output_item.added", { output_index: 0, item: { ...item, arguments: "" } });
      send("response.function_call_arguments.delta", { item_id: item.id, output_index: 0, delta: "{}" });
      send("response.function_call_arguments.done", { item_id: item.id, output_index: 0, arguments: "{}" });
      send("response.output_item.done", { output_index: 0, item });
    } else {
      assert.ok(calls >= 1);
      if (responses === 2) {
        assert.ok(body.input?.some(entry => entry.type === "function_call_output" && entry.call_id === "call_smoke"), "MCP output was not returned to the model");
      }
      const reply = responses === 3 ? "续写线程恢复成功。" : expectedText;
      item = { type: "message", id: `msg_smoke_${responses}`, role: "assistant", status: "completed", phase: "final_answer", content: [{ type: "output_text", text: reply, annotations: [] }] };
      send("response.output_item.added", { output_index: 0, item: { ...item, status: "in_progress", content: [] } });
      send("response.content_part.added", { item_id: item.id, output_index: 0, content_index: 0, part: { type: "output_text", text: "", annotations: [] } });
      send("response.output_text.delta", { item_id: item.id, output_index: 0, content_index: 0, delta: reply });
      send("response.output_text.done", { item_id: item.id, output_index: 0, content_index: 0, text: reply });
      send("response.content_part.done", { item_id: item.id, output_index: 0, content_index: 0, part: item.content[0] });
      send("response.output_item.done", { output_index: 0, item });
    }
    send("response.completed", { response: { id: responseId, status: "completed", output: [item], usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } } });
  } catch (error) {
    failure = error;
    rejectTurnDone(error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "openficm-codex-loopback-"));
const workspace = path.join(home, "workspace"); fs.mkdirSync(workspace);
const profile = subscriptionMode
  ? buildCliApiProfile("codex", { providerType: "chatgpt_subscription", apiMode: "responses", baseUrl: "https://api.openai.com/v1", modelId })
  : buildCliApiProfile("codex", { providerType: "openai-compatible", apiMode: "responses", baseUrl: base + "/v1", modelId });
if (subscriptionMode) {
  assert.equal(profile.modelProvider, "openai_chatgpt_plan");
  assert.equal(profile.authKind, "chatgptSubscription");
  assert.ok(profile.settingsContent.includes(`base_url = ${JSON.stringify(CHATGPT_SUBSCRIPTION_BASE_URL)}`));
}
const loopbackSettings = subscriptionMode
  ? profile.settingsContent.replace(`base_url = ${JSON.stringify(CHATGPT_SUBSCRIPTION_BASE_URL)}`, `base_url = ${JSON.stringify(base + "/v1")}`)
  : profile.settingsContent;
const catalogFile = path.join(home, "model-catalog.json");
fs.writeFileSync(catalogFile, JSON.stringify(effectiveCatalog));
fs.writeFileSync(
  path.join(home, "config.toml"),
  "model_catalog_json = " + JSON.stringify(catalogFile) + "\n" + loopbackSettings + `\n[mcp_servers.openficm]\nurl = ${JSON.stringify(base + "/mcp")}\nbearer_token_env_var = "OPENFICM_TOOL_BRIDGE_TOKEN"\ndefault_tools_approval_mode = "auto"\n`,
);
fs.writeFileSync(path.join(workspace, "AGENTS.md"), "Use the openficm MCP book tools. Do not execute commands or edit files.\n");
const environment = {
  PATH: process.env.PATH ?? "",
  HOME: home,
  USERPROFILE: home,
  CODEX_HOME: home,
  TMPDIR: home,
  TEMP: home,
  TMP: home,
  ...(subscriptionMode ? { ACCESS_TOKEN: expectedBearer } : { OPENFICM_CODEX_API_KEY: expectedBearer }),
  OPENFICM_TOOL_BRIDGE_TOKEN: fakeMcpToken,
  OTEL_SDK_DISABLED: "true",
};
for (const name of ["SystemRoot", "WINDIR", "COMSPEC", "PATHEXT"]) if (process.env[name]) environment[name] = process.env[name];

async function runProcessTurn(existingThreadId, expectedReply) {
  streamed.clear();
  turnDone = new Promise((resolve, reject) => { resolveTurnDone = resolve; rejectTurnDone = reject; });
  turnDone.catch(() => {});
  let stderr = "";
  let exitedNormally = false;
  child = spawn(binary, profile.arguments, { cwd: workspace, env: environment, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  child.on("error", rejectTurnDone);
  child.on("exit", code => { if (!exitedNormally) rejectTurnDone(new Error(`Real Codex exited early (${code}): ${stderr.replaceAll(expectedBearer, "[REDACTED]")}`)); });
  child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-4000); });
  peer = new CodexRpcPeer(async line => { if (!child.stdin.write(line)) await once(child.stdin, "drain"); }, (method, params) => {
    methods.push(method);
    if (method === "item/agentMessage/delta") streamed.set(params.itemId, { text: (streamed.get(params.itemId)?.text ?? "") + params.delta });
    if (method === "item/completed" && params.item?.type === "agentMessage") streamed.set(params.item.id, { text: params.item.text, phase: params.item.phase });
    if (method === "turn/completed") {
      if (params.turn.status !== "completed") rejectTurnDone(new Error("CLI turn failed: " + JSON.stringify(params.turn.error ?? params.turn.status)));
      else resolveTurnDone(codexFinalText(params.turn, streamed));
    }
    if (method === "error" && params.willRetry === false) rejectTurnDone(new Error(params.error?.message ?? "CLI error"));
  }, async (method, params) => {
    if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") return { decision: "decline" };
    if (method === "mcpServer/elicitation/request") return codexBookBridgeApproval(params, new Set(["read_current_book"]));
    throw new Error("Unexpected CLI server request: " + method);
  }, rejectTurnDone);
  const decoder = createJsonLineDecoder(value => peer.receive(value));
  child.stdout.on("data", chunk => { try { decoder.feed(chunk.toString()); } catch (error) { rejectTurnDone(error); } });
  await peer.request("initialize", { clientInfo: { name: "openficm_android", title: "OpenFicM", version: "0.19.1" }, capabilities: { experimentalApi: true } });
  await peer.notify("initialized");
  const thread = await peer.request(existingThreadId ? "thread/resume" : "thread/start", {
    ...(existingThreadId ? { threadId: existingThreadId } : {}),
    model: modelId,
    modelProvider: profile.modelProvider,
    cwd: workspace,
    approvalPolicy: "on-request",
    sandbox: "read-only",
  });
  assert.ok(thread.thread?.id);
  await peer.request("turn/start", { threadId: thread.thread.id, input: [{ type: "text", text: "Read the current book using its MCP tool, then confirm.", text_elements: [] }] });
  assert.equal(await turnDone, expectedReply);
  exitedNormally = true;
  peer.close();
  child.kill();
  await once(child, "exit").catch(() => {});
  return thread.thread.id;
}

const timer = setTimeout(() => rejectTurnDone(new Error("Real CLI loopback smoke timed out")), 60000);
try {
  const firstThreadId = await runProcessTurn(null, expectedText);
  assert.equal(responses, 2);
  assert.equal(calls, 1);
  let resumedThreadId = null;
  if (subscriptionMode) {
    // Verify restarting app-server with refreshed ACCESS_TOKEN and resuming the saved thread ID.
    expectedBearer = "FAKE_LOOPBACK_CHATGPT_REFRESHED_ACCESS_TOKEN";
    environment.ACCESS_TOKEN = expectedBearer;
    resumedThreadId = await runProcessTurn(firstThreadId, "续写线程恢复成功。");
    assert.equal(resumedThreadId, firstThreadId);
    assert.equal(responses, 3);
  }
  console.log(JSON.stringify({
    passed: true,
    realCli: true,
    subscriptionMode,
    modelId,
    modelProvider: profile.modelProvider,
    sawAdditionalTools,
    responsesRequests: responses,
    mcpToolCalls: calls,
    threadId: firstThreadId,
    resumedThreadId,
    completedWithoutHttpEof: true,
  }));
} catch (error) {
  console.error("Isolated real-CLI smoke failed:", failure?.message ?? error.message);
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  peer?.close();
  child?.kill();
  for (const res of openResponses) res.destroy();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
