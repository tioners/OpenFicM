import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCodexMobileCatalog } from './codex-catalog.mjs';
const upstream = { models: [{ slug: 'gpt-6.1-sol', tool_mode: 'code_mode_only', supports_search_tool: true, apply_patch_tool_type: 'freeform', multi_agent_version: 'v2', multi_agent_tools_in_code_mode: true, use_responses_lite: true, context_window: 123456 }] };
test('mobile catalog directly exposes MCP without V8, native patch or child-agent modes', () => {
 const model = buildCodexMobileCatalog(upstream).models[0];
 assert.equal(model.tool_mode,'direct'); assert.equal(model.supports_search_tool,false); assert.equal(model.apply_patch_tool_type,null); assert.equal(model.multi_agent_version,null); assert.equal(model.multi_agent_tools_in_code_mode,false);
});
test('catalog configuration preserves model identity and upstream transport metadata', () => {
 const model=buildCodexMobileCatalog(upstream).models[0]; assert.equal(model.slug,'gpt-6.1-sol'); assert.equal(model.use_responses_lite,true); assert.equal(model.context_window,123456);
});
test('upstream public catalog is not modified in place', () => { buildCodexMobileCatalog(upstream); assert.equal(upstream.models[0].tool_mode,'code_mode_only'); });
test('empty, malformed and duplicate model catalogs fail before runtime staging', () => {
 for (const value of [null,{}, {models:[]}, {models:[{}]}, {models:[{slug:'x'},{slug:'x'}]}]) assert.throws(()=>buildCodexMobileCatalog(value));
});
