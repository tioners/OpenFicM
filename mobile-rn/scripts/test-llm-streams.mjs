import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const sourceUrls = new Map();
function sourceUrl(name) {
  if (sourceUrls.has(name)) return sourceUrls.get(name);
  const source = fs.readFileSync(new URL(`../src/llm/${name}.ts`, import.meta.url), 'utf8');
  let compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  compiled = compiled.replace(/from "\.\/([^"/]+)"/g, (_, dependency) => `from "${sourceUrl(dependency)}"`);
  const url = `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`;
  sourceUrls.set(name, url);
  return url;
}
async function loadSource(name) { return import(sourceUrl(name)); }
const { readSseStream, StreamFormatError } = await loadSource('sse');
const { buildResponsesRequestBody } = await loadSource('responses-api');
const { geminiContents, parseGeminiParts } = await loadSource('gemini-history');
const { openAiExtraContent } = await loadSource('tool-metadata');
const { anthropicMessages } = await loadSource('anthropic-history');
const encoder = new TextEncoder();
const frame = (type, data, newline = '\n') => `event: ${type}${newline}data: ${JSON.stringify(data)}${newline}${newline}`;

async function readOpenStream(text, protocol, options = {}) {
  let controller, cancelled = false;
  const bytes = encoder.encode(text);
  const stream = new ReadableStream({
    start(value) {
      controller = value;
      const step = options.splitBytes ? 1 : bytes.length;
      for (let offset = 0; offset < bytes.length; offset += step) value.enqueue(bytes.slice(offset, offset + step));
      // Intentionally no close: reproduces a relay retaining its SSE connection after completion.
    },
    cancel() { cancelled = true; return options.hangingCancel ? new Promise(() => {}) : undefined; },
  });
  let timer;
  try {
    const result = await Promise.race([
      readSseStream(stream, protocol),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Completed SSE is still waiting for EOF')), 300); }),
    ]);
    assert.equal(cancelled, true, 'release the completed connection');
    return result;
  } finally { clearTimeout(timer); controller.error(new Error('test cleanup')); }
}

const finalResponse = { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'pong' }] }] };
test('Responses completion finishes without transport EOF', async () => {
  const result = await readOpenStream(frame('response.completed', { type: 'response.completed', response: finalResponse }), 'openai-responses');
  assert.deepEqual(result.data, finalResponse);
});
test('fragmented CRLF frames preserve multibyte text and tool arguments', async () => {
  const response = { ...finalResponse, output: [{ type: 'message', content: [{ type: 'output_text', text: '中文答案' }] }, { type: 'function_call', call_id: 'call1', name: 'write_note', arguments: '{"text":"中文"}' }] };
  const result = await readOpenStream(frame('response.completed', { type: 'response.completed', response }, '\r\n'), 'openai-responses', { splitBytes: true });
  assert.deepEqual(result.data, response);
});
test('completion detection also accepts the type field in an unnamed SSE event', async () => {
  const result = await readOpenStream(`data: ${JSON.stringify({ type: 'response.completed', response: finalResponse })}\n\n`, 'openai-responses');
  assert.deepEqual(result.data, finalResponse);
});
test('Responses failure and incomplete events are terminal without losing their details', async () => {
  for (const status of ['failed', 'incomplete']) {
    const response = { status, output: [], ...(status === 'failed' ? { error: { message: 'upstream failed' } } : { incomplete_details: { reason: 'max_output_tokens' } }) };
    const result = await readOpenStream(frame(`response.${status}`, { type: `response.${status}`, response }), 'openai-responses');
    assert.deepEqual(result.data, response);
  }
});
test('Chat waits for DONE so trailing usage and tool fragments are not lost', async () => {
  const events = [
    { choices: [{ delta: { content: 'pong', tool_calls: [{ index: 0, id: 'call1', function: { name: 'write_note', arguments: '{"text":' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"ok"}' } }] }, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { total_tokens: 20 } },
  ].map(data => `data: ${JSON.stringify(data)}\n\n`).join('');
  const result = await readOpenStream(events + 'data: [DONE]\n\n', 'openai-chat');
  assert.equal(result.data.choices[0].message.content, 'pong');
  assert.equal(result.data.choices[0].message.tool_calls[0].function.arguments, '{"text":"ok"}');
  assert.equal(result.data.choices[0].finish_reason, 'tool_calls');
});
test('Anthropic message_stop is terminal after message_delta', async () => {
  const text = frame('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
    + frame('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'pong' } })
    + frame('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' } })
    + frame('message_stop', { type: 'message_stop' });
  const result = await readOpenStream(text, 'anthropic');
  assert.equal(result.data.content[0].text, 'pong');
  assert.equal(result.data.stop_reason, 'end_turn');
});
test('Gemini finishReason preserves the final chunk and thought signature', async () => {
  const payload = { candidates: [{ content: { parts: [{ text: 'pong', thoughtSignature: 'signature' }] }, finishReason: 'STOP' }] };
  const result = await readOpenStream(`data: ${JSON.stringify(payload)}\n\n`, 'gemini');
  assert.equal(result.data.candidates[0].content.parts[0].thoughtSignature, 'signature');
  assert.equal(result.data.candidates[0].finishReason, 'STOP');
});
test('terminal errors return immediately and retain retryability', async () => {
  const result = await readOpenStream(frame('error', { type: 'error', error: { type: 'overloaded_error', message: 'overloaded' } }), 'anthropic');
  assert.equal(result.error.retryable, true);
  assert.match(result.error.message, /overloaded/);
});
test('a hanging transport cancellation cannot delay a completed answer', async () => {
  const result = await readOpenStream(frame('response.completed', { type: 'response.completed', response: finalResponse }), 'openai-responses', { hangingCancel: true });
  assert.deepEqual(result.data, finalResponse);
});
test('ordinary JSON fallback still works', async () => {
  const stream = new ReadableStream({ start(c) { c.enqueue(encoder.encode(JSON.stringify(finalResponse))); c.close(); } });
  assert.deepEqual((await readSseStream(stream, 'openai-responses')).data, finalResponse);
});
test('actual mid-stream transport failures are not treated as completed answers', async () => {
  const stream = new ReadableStream({ start(c) { c.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n')); setTimeout(() => c.error(new Error('connection reset')), 5); } });
  await assert.rejects(readSseStream(stream, 'openai-chat'), /connection reset/);
});
test('empty responses still reject as a format error', async () => {
  const stream = new ReadableStream({ start(c) { c.close(); } });
  await assert.rejects(readSseStream(stream, 'openai-chat'), StreamFormatError);
});
const input = { modelId: 'gpt-6.1-sol', instructions: 'reply', temperature: 0.7, maxOutputTokens: 8192, tools: [], messages: [{ role: 'user', content: 'ping' }] };
test('GPT 6.1 Sol Responses omits its unsupported temperature parameter', () => {
  const body = buildResponsesRequestBody(input);
  assert.equal(Object.hasOwn(body, 'temperature'), false);
  assert.equal(body.max_output_tokens, 8192);
});
test('other models keep their configured temperature', () => {
  assert.equal(buildResponsesRequestBody({ ...input, modelId: 'other-model' }).temperature, 0.7);
});


test('Gemini signed text, function, empty parts and parallel calls survive the next request unchanged', () => {
  const parts = [
    { text: 'thinking', thought: true, thoughtSignature: 'text-signature' },
    { functionCall: { name: 'list_world_entries', args: {} }, thoughtSignature: 'call-signature' },
    { functionCall: { name: 'list_characters', args: {} } },
    { text: '', thoughtSignature: 'empty-part-signature' },
  ];
  const turn = parseGeminiParts(parts);
  const messages = [{ role: 'user', content: 'check the settings' }, { role: 'assistant', ...turn },
    ...turn.toolCalls.map(call => ({ role: 'tool', content: '{"items":[]}', toolName: call.name, toolCallId: call.id }))];
  const request = JSON.parse(JSON.stringify(geminiContents(messages)));
  assert.deepEqual(request[1], { role: 'model', parts });
  assert.equal(request[2].parts.length, 2);
  assert.equal(Object.hasOwn(request[1].parts[2], 'thoughtSignature'), false);
});

test('Gemini streamed signatures on the last empty part are replayed without merging parts', async () => {
  const parts = [
    { text: 'checking ' },
    { functionCall: { name: 'list_world_entries', args: {} }, thoughtSignature: 'function-signature' },
    { text: '', thoughtSignature: 'late-signature' },
  ];
  const events = parts.map((part, index) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [part] },
    ...(index === parts.length - 1 ? { finishReason: 'STOP' } : {}) }] })}\n\n`).join('');
  const result = await readOpenStream(events, 'gemini', { splitBytes: true });
  const turn = parseGeminiParts(result.data.candidates[0].content.parts);
  assert.deepEqual(geminiContents([{ role: 'assistant', ...turn }])[0].parts, parts);
});

test('Gemini original parallel function IDs are returned with their matching responses', () => {
  const parts = [
    { functionCall: { id: 'fc-a', name: 'lookup', args: { key: 'a' } }, thoughtSignature: 'signature-a' },
    { functionCall: { id: 'fc-b', name: 'lookup', args: { key: 'b' } } },
  ];
  const turn = parseGeminiParts(parts);
  const request = geminiContents([{ role: 'assistant', ...turn },
    ...turn.toolCalls.map(call => ({ role: 'tool', content: '{"ok":true}', toolName: call.name, toolCallId: call.id }))]);
  assert.deepEqual(request[1].parts.map(part => part.functionResponse.id), ['fc-a', 'fc-b']);
  assert.deepEqual(request[0].parts, parts);
});

test('legacy Gemini messages preserve known signatures but never synthesize missing ones', () => {
  const calls = [{ id: 'synthetic', name: 'lookup', arguments: {} },
    { id: 'signed', name: 'other', arguments: {}, providerMetadata: { geminiThoughtSignature: 'known-signature' } }];
  const request = geminiContents([{ role: 'assistant', content: '', toolCalls: calls },
    { role: 'tool', toolName: 'lookup', toolCallId: 'synthetic', content: '{}' }]);
  assert.equal(Object.hasOwn(request[0].parts[0], 'thoughtSignature'), false);
  assert.equal(request[0].parts[1].thoughtSignature, 'known-signature');
  assert.equal(Object.hasOwn(request[1].parts[0].functionResponse, 'id'), false);
});

test('Chat metadata updates cannot overwrite an earlier thought signature', async () => {
  const chunks = [
    { index: 0, id: 'tool-a', function: { name: 'lookup', arguments: '{"key":' },
      extra_content: { google: { thought_signature: 'original-signature', retained: true } } },
    { index: 0, function: { arguments: '"a"}' }, extra_content: { google: { other: 'later' } } },
    { index: 0, extra_content: { google: { thought_signature: '' } } },
  ];
  const events = chunks.map(chunk => `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [chunk] } }] })}\n\n`).join('');
  const result = await readOpenStream(events + 'data: [DONE]\n\n', 'openai-chat');
  const call = result.data.choices[0].message.tool_calls[0];
  assert.equal(call.function.arguments, '{"key":"a"}');
  assert.deepEqual(openAiExtraContent(call), { google: { thought_signature: 'original-signature', retained: true, other: 'later' } });
});

test('Chat function-level signature aliases survive stream assembly and normalization', async () => {
  const chunk = { index: 0, id: 'call', function: { name: 'lookup', arguments: '{}', thought_signature: 'function-signature' } };
  const result = await readOpenStream(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [chunk] } }] })}\n\ndata: [DONE]\n\n`, 'openai-chat');
  assert.deepEqual(openAiExtraContent(result.data.choices[0].message.tool_calls[0]), { google: { thought_signature: 'function-signature' } });
});

test('Chat non-stream metadata aliases are merged instead of selecting an unsigned first alias', () => {
  const call = { extra_content: { relay: { retained: true } },
    provider_metadata: { google: { thought_signature: 'provider-signature' } } };
  assert.deepEqual(openAiExtraContent(call), { google: { thought_signature: 'provider-signature' }, relay: { retained: true } });
});


test('Anthropic-compatible streamed thinking signatures and tool metadata survive replay', async () => {
  const stream = frame('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } })
    + frame('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'check settings' } })
    + frame('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'signed-' } })
    + frame('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'thinking' } })
    + frame('content_block_stop', { type: 'content_block_stop', index: 0 })
    + frame('content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tool', name: 'list_world_entries', input: {}, thought_signature: 'tool-signature' } })
    + frame('message_stop', { type: 'message_stop' });
  const result = await readOpenStream(stream, 'anthropic');
  const blocks = result.data.content;
  assert.deepEqual(blocks[0], { type: 'thinking', thinking: 'check settings', signature: 'signed-thinking' });
  const request = anthropicMessages([{ role: 'assistant', content: '', anthropicContent: blocks },
    { role: 'tool', toolCallId: 'tool', toolName: 'list_world_entries', content: '{"items":[]}' }]);
  assert.deepEqual(request[0].content, blocks);
  assert.equal(request[0].content[1].thought_signature, 'tool-signature');
  assert.equal(request[1].content[0].tool_use_id, 'tool');
});

test('Anthropic-compatible non-stream signed and redacted thinking blocks stay in order', () => {
  const blocks = [{ type: 'redacted_thinking', data: 'opaque' },
    { type: 'thinking', thinking: 'check', signature: 'thinking-signature' },
    { type: 'tool_use', id: 'call', name: 'lookup', input: {}, extra_content: { google: { thought_signature: 'gemini-signature' } } }];
  assert.deepEqual(anthropicMessages([{ role: 'assistant', content: '', anthropicContent: blocks }])[0].content, blocks);
});

test('Chat completes after post-finish grace window if a relay omits [DONE] and holds the socket open', async () => {
  let cancelled = false;
  const events = [
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call1', function: { name: 'write_chapter', arguments: '{"title":"第1章","content":"正文"}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ].map(data => `data: ${JSON.stringify(data)}\n\n`).join('');
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(encoder.encode(events)); },
    cancel() { cancelled = true; },
  });
  const result = await readSseStream(stream, 'openai-chat', undefined, 30);
  assert.equal(cancelled, true);
  assert.equal(result.data.choices[0].finish_reason, 'tool_calls');
  assert.equal(result.data.choices[0].message.tool_calls[0].function.name, 'write_chapter');
});
