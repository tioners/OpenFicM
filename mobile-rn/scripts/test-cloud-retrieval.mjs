import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/search/remote-models.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const remote = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const { EMBEDDING_PRESETS, RERANK_PRESETS, embedTexts, rerankDocumentsRemote } = remote;

function installFetch(handler) {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    calls.push({ url, init });
    return handler(url, init);
  };
  return { calls, restore: () => { globalThis.fetch = originalFetch; } };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function parseBody(init) {
  return JSON.parse(init.body);
}

test('OpenAI-compatible embeddings posts batched input and restores response order', async () => {
  const mock = installFetch(async () => jsonResponse({
    data: [{ index: 1, embedding: [3, 4] }, { index: 0, embedding: [1, 2] }],
  }));
  try {
    const vectors = await embedTexts({
      protocol: 'openai',
      baseUrl: 'https://api.example.com/v1/',
      model: 'text-embedding-3-small',
      dimensions: 2,
      batchSize: 8,
    }, 'sk-test', ['alpha', 'beta'], 'query');
    assert.deepEqual(vectors, [[1, 2], [3, 4]]);
    assert.equal(mock.calls.length, 1);
    const call = mock.calls[0];
    assert.equal(call.url, 'https://api.example.com/v1/embeddings');
    assert.equal(call.init.method, 'POST');
    assert.equal(call.init.headers.Authorization, 'Bearer sk-test');
    assert.deepEqual(parseBody(call.init), {
      model: 'text-embedding-3-small',
      input: ['alpha', 'beta'],
      dimensions: 2,
    });
  } finally {
    mock.restore();
  }
});

test('embeddings split large inputs into batches and keep a complete endpoint URL', async () => {
  const mock = installFetch(async (_url, init) => {
    const body = parseBody(init);
    return jsonResponse({
      data: body.input.map((text, index) => ({ index, embedding: [text.length, index] })),
    });
  });
  try {
    const vectors = await embedTexts({
      protocol: 'openai',
      baseUrl: 'https://api.example.com/v1/embeddings',
      model: 'm',
      dimensions: null,
      batchSize: 2,
    }, 'k', ['a', 'bb', 'ccc'], 'passage');
    assert.deepEqual(vectors, [[1, 0], [2, 1], [3, 0]]);
    assert.equal(mock.calls.length, 2);
    assert.ok(mock.calls.every((call) => call.url === 'https://api.example.com/v1/embeddings'));
    assert.deepEqual(mock.calls.map((call) => parseBody(call.init).input), [['a', 'bb'], ['ccc']]);
  } finally {
    mock.restore();
  }
});

test('Cohere v2 embeddings sends texts and input_type and reads embeddings.float', async () => {
  const mock = installFetch(async () => jsonResponse({ embeddings: { float: [[0.5, 0.5, 0.5]] } }));
  try {
    const vectors = await embedTexts({
      protocol: 'cohere',
      baseUrl: 'https://api.cohere.com/v2',
      model: 'embed-multilingual-v3.0',
      dimensions: 3,
      batchSize: 16,
    }, 'co-key', ['hello'], 'query');
    assert.deepEqual(vectors, [[0.5, 0.5, 0.5]]);
    const call = mock.calls[0];
    assert.equal(call.url, 'https://api.cohere.com/v2/embed');
    assert.equal(call.init.headers.Authorization, 'Bearer co-key');
    assert.deepEqual(parseBody(call.init), {
      model: 'embed-multilingual-v3.0',
      texts: ['hello'],
      input_type: 'search_query',
      embedding_types: ['float'],
      output_dimension: 3,
    });
  } finally {
    mock.restore();
  }
});

test('Cohere v1 embeddings reads the plain array response without v2-only fields', async () => {
  const mock = installFetch(async () => jsonResponse({ embeddings: [[1, 2]] }));
  try {
    const vectors = await embedTexts({
      protocol: 'cohere',
      baseUrl: 'https://api.cohere.com/v1',
      model: 'embed-english-v3.0',
      dimensions: null,
      batchSize: 16,
    }, 'co-key', ['doc'], 'passage');
    assert.deepEqual(vectors, [[1, 2]]);
    const body = parseBody(mock.calls[0].init);
    assert.equal(body.input_type, 'search_document');
    assert.equal(body.embedding_types, undefined);
    assert.equal(body.output_dimension, undefined);
  } finally {
    mock.restore();
  }
});

test('Gemini batchEmbedContents distinguishes tasks and reads embedding values', async () => {
  const mock = installFetch(async () => jsonResponse({
    embeddings: [{ values: [1, 2, 3] }, { values: [4, 5, 6] }],
  }));
  try {
    const vectors = await embedTexts({
      protocol: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/',
      model: 'models/gemini-embedding-001',
      dimensions: 3,
      batchSize: 16,
    }, 'gem-key', ['q', 'd'], 'passage');
    assert.deepEqual(vectors, [[1, 2, 3], [4, 5, 6]]);
    const call = mock.calls[0];
    assert.equal(call.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents');
    assert.equal(call.init.headers['x-goog-api-key'], 'gem-key');
    const body = parseBody(call.init);
    assert.equal(body.requests.length, 2);
    assert.equal(body.requests[0].model, 'models/gemini-embedding-001');
    assert.equal(body.requests[0].taskType, 'RETRIEVAL_DOCUMENT');
    assert.equal(body.requests[0].outputDimensionality, 3);
    assert.deepEqual(body.requests[0].content, { parts: [{ text: 'q' }] });
  } finally {
    mock.restore();
  }
});

test('standard rerank sends top_n and sorts then limits results', async () => {
  const mock = installFetch(async () => jsonResponse({
    results: [
      { index: 0, relevance_score: 0.2 },
      { index: 2, relevance_score: 0.9 },
      { index: 1, relevance_score: 0.5 },
    ],
  }));
  try {
    const results = await rerankDocumentsRemote({
      protocol: 'standard',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'BAAI/bge-reranker-v2-m3',
    }, 'sk', 'query', ['d0', 'd1', 'd2'], 2);
    assert.deepEqual(results, [{ index: 2, score: 0.9 }, { index: 1, score: 0.5 }]);
    const call = mock.calls[0];
    assert.equal(call.url, 'https://api.siliconflow.cn/v1/rerank');
    assert.equal(call.init.headers.Authorization, 'Bearer sk');
    assert.deepEqual(parseBody(call.init), {
      model: 'BAAI/bge-reranker-v2-m3',
      query: 'query',
      documents: ['d0', 'd1', 'd2'],
      top_n: 2,
    });
  } finally {
    mock.restore();
  }
});

test('standard rerank keeps a complete DashScope /reranks endpoint unchanged', async () => {
  const mock = installFetch(async () => jsonResponse({ results: [{ index: 0, relevance_score: 1 }] }));
  try {
    const results = await rerankDocumentsRemote({
      protocol: 'standard',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-api/v1/reranks',
      model: 'qwen3-rerank',
    }, 'k', 'q', ['d'], 1);
    assert.deepEqual(results, [{ index: 0, score: 1 }]);
    assert.equal(mock.calls[0].url, 'https://dashscope.aliyuncs.com/compatible-api/v1/reranks');
  } finally {
    mock.restore();
  }
});

test('Voyage rerank uses top_k and reads the data array', async () => {
  const mock = installFetch(async () => jsonResponse({
    data: [{ index: 1, relevance_score: 0.8 }, { index: 0, relevance_score: 0.1 }],
  }));
  try {
    const results = await rerankDocumentsRemote({
      protocol: 'voyage',
      baseUrl: 'https://api.voyageai.com/v1',
      model: 'rerank-2.5',
    }, 'k', 'q', ['d0', 'd1'], 1);
    assert.deepEqual(results, [{ index: 1, score: 0.8 }]);
    assert.equal(mock.calls[0].url, 'https://api.voyageai.com/v1/rerank');
    const body = parseBody(mock.calls[0].init);
    assert.equal(body.top_k, 1);
    assert.equal(body.top_n, undefined);
  } finally {
    mock.restore();
  }
});

test('DashScope native rerank uses input/parameters and reads output.results', async () => {
  const mock = installFetch(async () => jsonResponse({
    output: { results: [{ index: 0, relevance_score: 0.7 }] },
  }));
  try {
    const results = await rerankDocumentsRemote({
      protocol: 'dashscope',
      baseUrl: 'https://dashscope.aliyuncs.com',
      model: 'gte-rerank-v2',
    }, 'k', 'q', ['d'], 1);
    assert.deepEqual(results, [{ index: 0, score: 0.7 }]);
    assert.equal(mock.calls[0].url, 'https://dashscope.aliyuncs.com/api/v1/services/rerank/text-rerank/text-rerank');
    assert.deepEqual(parseBody(mock.calls[0].init), {
      model: 'gte-rerank-v2',
      input: { query: 'q', documents: ['d'] },
      parameters: { top_n: 1, return_documents: false },
    });
  } finally {
    mock.restore();
  }
});

test('NVIDIA NIM rerank builds the retrieval URL and reads rankings.logit', async () => {
  const mock = installFetch(async () => jsonResponse({
    rankings: [{ index: 1, logit: 2 }, { index: 0, logit: 0.5 }],
  }));
  try {
    const results = await rerankDocumentsRemote({
      protocol: 'nvidia',
      baseUrl: 'https://ai.api.nvidia.com/',
      model: 'nvidia/llama-3_2-nv-rerankqa-1b-v2',
    }, 'k', 'q', ['a', 'b'], 1);
    assert.deepEqual(results, [{ index: 1, score: 2 }]);
    assert.equal(mock.calls[0].url, 'https://ai.api.nvidia.com/v1/retrieval/nvidia/llama-3_2-nv-rerankqa-1b-v2/reranking');
    const body = parseBody(mock.calls[0].init);
    assert.equal(body.model, 'nvidia/llama-3.2-nv-rerankqa-1b-v2');
    assert.deepEqual(body.query, { text: 'q' });
    assert.deepEqual(body.passages, [{ text: 'a' }, { text: 'b' }]);
    assert.equal(body.top_k, 1);
  } finally {
    mock.restore();
  }
});

test('remote APIs surface provider errors and reject invalid payloads', async () => {
  let mock = installFetch(async () => jsonResponse({ error: { message: 'invalid api key' } }, 401));
  try {
    await assert.rejects(
      () => embedTexts({
        protocol: 'openai',
        baseUrl: 'https://api.example.com/v1',
        model: 'm',
        dimensions: null,
        batchSize: 4,
      }, 'bad', ['x'], 'query'),
      /HTTP 401：invalid api key/,
    );
  } finally {
    mock.restore();
  }

  mock = installFetch(async () => jsonResponse({ results: [{ index: 5, relevance_score: 1 }] }));
  try {
    await assert.rejects(
      () => rerankDocumentsRemote({
        protocol: 'standard',
        baseUrl: 'https://api.example.com/v1',
        model: 'm',
      }, 'k', 'q', ['d'], 1),
      /超出候选范围/,
    );
  } finally {
    mock.restore();
  }

  mock = installFetch(async () => jsonResponse({ data: [{ index: 0, embedding: [1, 2] }] }));
  try {
    await assert.rejects(
      () => embedTexts({
        protocol: 'openai',
        baseUrl: 'https://api.example.com/v1',
        model: 'm',
        dimensions: 3,
        batchSize: 4,
      }, 'k', ['x'], 'query'),
      /维度为 2，与配置的 3 不一致/,
    );
  } finally {
    mock.restore();
  }
});

test('remote requests honor the configured timeout', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (_input, init = {}) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  try {
    await assert.rejects(
      () => embedTexts({
        protocol: 'openai',
        baseUrl: 'https://api.example.com/v1',
        model: 'm',
        dimensions: null,
        batchSize: 4,
      }, 'k', ['x'], 'query', { timeoutMs: 10 }),
      /请求超时/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provider presets cover every supported protocol', () => {
  assert.ok(EMBEDDING_PRESETS.some((preset) => preset.protocol === 'openai'));
  assert.ok(EMBEDDING_PRESETS.some((preset) => preset.protocol === 'cohere'));
  assert.ok(EMBEDDING_PRESETS.some((preset) => preset.protocol === 'gemini'));
  assert.ok(RERANK_PRESETS.some((preset) => preset.protocol === 'standard'));
  assert.ok(RERANK_PRESETS.some((preset) => preset.protocol === 'voyage'));
  assert.ok(RERANK_PRESETS.some((preset) => preset.protocol === 'dashscope'));
  assert.ok(RERANK_PRESETS.some((preset) => preset.protocol === 'nvidia'));
  assert.equal(
    RERANK_PRESETS.find((preset) => preset.id === 'dashscope')?.baseUrl,
    'https://dashscope.aliyuncs.com/compatible-api/v1/reranks',
  );
  // 硅基流动 bge-m3 是固定 1024 维模型，发送 dimensions 会被服务端以参数无效拒绝。
  assert.equal(EMBEDDING_PRESETS.find((preset) => preset.id === 'siliconflow')?.dimensions, null);
});
