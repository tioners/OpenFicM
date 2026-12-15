import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/llm/custom-headers.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const mod = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const {
  validateCustomHeaders,
  parseHeaderLines,
  formatHeaderLines,
  serializeCustomHeaders,
  parseCustomHeadersJson,
  customHeadersToRecord,
  mergeRequestHeaders,
} = mod;

test('parseHeaderLines accepts 名称: 值 lines and ignores comments', () => {
  const parsed = parseHeaderLines('# comment\nX-Title: OpenFicM\n\nx-opencode-session: ses_abc:def\n');
  assert.deepEqual(parsed, [
    { key: 'X-Title', value: 'OpenFicM' },
    { key: 'x-opencode-session', value: 'ses_abc:def' },
  ]);
  assert.equal(formatHeaderLines(parsed), 'X-Title: OpenFicM\nx-opencode-session: ses_abc:def');
});

test('parseHeaderLines accepts empty values', () => {
  assert.deepEqual(parseHeaderLines('X-Empty:'), [{ key: 'X-Empty', value: '' }]);
});

test('custom header validation rejects invalid names, values, duplicates and restricted headers', () => {
  assert.throws(() => parseHeaderLines('Bad Header: value'), /请求头名称无效/);
  assert.throws(() => parseHeaderLines('X-Title'), /应为 名称: 值/);
  assert.throws(() => parseHeaderLines('X-Title: a\nx-title: b'), /请求头 x-title 重复/);
  assert.throws(
    () => validateCustomHeaders([{ key: 'X-Title', value: 'a\nb' }]),
    /不能包含换行或控制字符/,
  );
  assert.throws(() => parseHeaderLines('Host: example.com'), /不支持自定义 Host 请求头/);
  assert.throws(() => validateCustomHeaders([{ key: 'X-Title', value: 'x'.repeat(9000) }]), /值过长/);
  assert.throws(() => validateCustomHeaders('not-an-array'), /格式无效/);
});

test('mergeRequestHeaders overrides defaults case-insensitively and keeps custom casing', () => {
  const merged = mergeRequestHeaders(
    { 'Content-Type': 'application/json', Authorization: 'Bearer old', 'X-Title': 'default' },
    [
      { key: 'authorization', value: 'Bearer new' },
      { key: 'X-Title', value: 'OpenFicM' },
      { key: 'x-opencode-session', value: 'ses_1' },
    ],
  );
  assert.deepEqual(merged, {
    'Content-Type': 'application/json',
    authorization: 'Bearer new',
    'X-Title': 'OpenFicM',
    'x-opencode-session': 'ses_1',
  });
  assert.equal(Object.keys(merged).filter((key) => key.toLowerCase() === 'authorization').length, 1);
});

test('custom header JSON round-trip works and corrupted storage values are ignored', () => {
  const original = [
    { key: 'X-Title', value: 'OpenFicM' },
    { key: 'x-opencode-session', value: 'ses_abc' },
  ];
  assert.deepEqual(parseCustomHeadersJson(serializeCustomHeaders(original)), original);
  assert.deepEqual(parseCustomHeadersJson('not json'), []);
  assert.deepEqual(parseCustomHeadersJson(JSON.stringify([{ key: 'Bad Header', value: 'x' }])), []);
  assert.deepEqual(parseCustomHeadersJson(null), []);
  assert.deepEqual(customHeadersToRecord(original), {
    'X-Title': 'OpenFicM',
    'x-opencode-session': 'ses_abc',
  });
});

test('model client, model catalog, provider repository and settings UI wire custom headers', () => {
  const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
  const client = read('../src/llm/client.ts');
  assert.equal((client.match(/headers: await requestHeadersFor\(selection\.provider/g) ?? []).length, 4);
  const catalog = read('../src/llm/model-catalog.ts');
  assert.match(catalog, /getProviderCustomHeaders/);
  assert.equal((catalog.match(/mergeRequestHeaders\(/g) ?? []).length, 3);
  const repository = read('../src/data/repositories.ts');
  assert.match(repository, /getProviderCustomHeaders/);
  assert.match(repository, /validateCustomHeaders/);
  assert.match(repository, /openfic\.provider\.headers\./);
  const settings = read('../src/screens/settings-screen.tsx');
  assert.match(settings, /parseHeaderLines\(customHeadersText\)/);
  assert.match(settings, /parseHeaderLines\(editProviderHeaders\)/);
  assert.match(settings, /getProviderCustomHeaders\(provider\)/);
  const runtime = read('../src/agent/harness/runtime.ts');
  assert.match(runtime, /getProviderCustomHeaders\(input\.selection\.provider\)/);
});
