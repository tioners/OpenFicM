import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

async function loadSource(name) {
  const source = fs.readFileSync(new URL(`../src/llm/${name}.ts`, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  return import(`data:text/javascript;base64,${Buffer.from(compiled.outputText).toString('base64')}`);
}
const { readSseStream, StreamFormatError } = await loadSource('sse');
const { buildResponsesRequestBody } = await loadSource('responses-api');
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
