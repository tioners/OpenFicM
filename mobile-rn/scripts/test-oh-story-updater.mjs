import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/settings/oh-story-updater.ts', import.meta.url), 'utf8');
let compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;

const settingsStore = new Map();
globalThis.__ohStoryTestSettings = settingsStore;
globalThis.__ohStoryTestSha256 = (value) => crypto.createHash('sha256').update(value, 'utf8').digest('hex');

const expoCryptoStub = `data:text/javascript;base64,${Buffer.from(`
export const CryptoDigestAlgorithm = { SHA256: "SHA256" };
export async function digestStringAsync(_alg, text) { return globalThis.__ohStoryTestSha256(text); }
`).toString('base64')}`;

const repoStub = `data:text/javascript;base64,${Buffer.from(`
export async function getSetting(key) { return globalThis.__ohStoryTestSettings.get(key) ?? null; }
export async function setSetting(key, value) { globalThis.__ohStoryTestSettings.set(key, value); }
export async function setSettings(entries) { for (const [key, value] of entries) globalThis.__ohStoryTestSettings.set(key, value); }
`).toString('base64')}`;

const yamlUrl = new URL('../node_modules/yaml/dist/index.js', import.meta.url).href;
const zodUrl = new URL('../node_modules/zod/index.js', import.meta.url).href;

compiled = compiled
  .replace(/from "expo-crypto"/g, `from "${expoCryptoStub}"`)
  .replace(/from "@\/data\/repositories"/g, `from "${repoStub}"`)
  .replace(/from "yaml"/g, `from "${yamlUrl}"`)
  .replace(/from "zod"/g, `from "${zodUrl}"`);

const updater = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

const SKILL_PATHS = [
  'skills/story/SKILL.md',
  'skills/story-long-write/SKILL.md',
  'skills/story-short-write/SKILL.md',
  'skills/story-review/SKILL.md',
  'skills/story-long-analyze/SKILL.md',
  'skills/story-short-analyze/SKILL.md',
  'skills/story-deslop/SKILL.md',
  'skills/story-import/SKILL.md',
  'skills/story-publish/SKILL.md',
  'skills/story-cover/SKILL.md',
  'skills/story-long-scan/SKILL.md',
  'skills/story-short-scan/SKILL.md',
];

const AGENT_KEYS = [
  'chapter-extractor',
  'character-designer',
  'consistency-checker',
  'narrative-writer',
  'story-architect',
  'story-explorer',
  'story-researcher',
];

test('resolveOhStorySourcePaths prefers v0.13.2 templates/agents directory', () => {
  const available = new Set([
    ...SKILL_PATHS,
    ...AGENT_KEYS.map((key) => `skills/story-setup/references/templates/agents/${key}.md`),
  ]);
  const resolved = updater.resolveOhStorySourcePaths(available);
  assert.deepEqual(resolved.missing, []);
  assert.equal(resolved.skillPaths.size, SKILL_PATHS.length);
  assert.equal(resolved.agentPaths.size, AGENT_KEYS.length);
  assert.equal(
    resolved.agentPaths.get('story-explorer'),
    'skills/story-setup/references/templates/agents/story-explorer.md',
  );
});

test('resolveOhStorySourcePaths falls back to legacy opencode/agents directory', () => {
  const available = new Set([
    ...SKILL_PATHS,
    ...AGENT_KEYS.map((key) => `skills/story-setup/references/opencode/agents/${key}.md`),
  ]);
  const resolved = updater.resolveOhStorySourcePaths(available);
  assert.deepEqual(resolved.missing, []);
  assert.equal(
    resolved.agentPaths.get('story-explorer'),
    'skills/story-setup/references/opencode/agents/story-explorer.md',
  );
});

test('resolveOhStorySourcePaths reports missing canonical templates/agents paths', () => {
  const resolved = updater.resolveOhStorySourcePaths(new Set(SKILL_PATHS));
  assert.equal(resolved.missing.length, AGENT_KEYS.length);
  assert.ok(resolved.missing.every((path) => path.startsWith('skills/story-setup/references/templates/agents/')));
});

test('installOhStoryRelease downloads and validates v0.13.2 templates/agents layout', async () => {
  settingsStore.clear();
  const commitSha = 'e0b7f2d7ec55802f31f2c1a7597eac22cece936c';
  const treeSha = '1111111111111111111111111111111111111111';
  const blobSha = '2222222222222222222222222222222222222222';
  const allPaths = [
    ...SKILL_PATHS,
    ...AGENT_KEYS.map((key) => `skills/story-setup/references/templates/agents/${key}.md`),
  ];

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.endsWith(`/git/trees/${treeSha}?recursive=1`)) {
      assert.ok(href.includes('/repos/zenstory-ai/oh-story-claudecode/'), `expected zenstory-ai repo in ${href}`);
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => JSON.stringify({
          sha: treeSha,
          truncated: false,
          tree: allPaths.map((path) => ({ path, type: 'blob', sha: blobSha, size: 120 })),
        }),
      };
    }
    const prefix = `https://raw.githubusercontent.com/zenstory-ai/oh-story-claudecode/${commitSha}/`;
    if (href.startsWith(prefix)) {
      const path = href.slice(prefix.length).split('/').map(decodeURIComponent).join('/');
      if (path.endsWith('/SKILL.md')) {
        const slug = path.split('/')[1];
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          text: async () => `---\nname: ${slug}\ndescription: test skill ${slug}\n---\n\n# ${slug}\nBody content.\n`,
        };
      }
      const key = path.split('/').pop().replace(/\.md$/, '');
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => `---\nname: ${key}\ndescription: |\n  test agent ${key}\ntools: [Read, Glob, Grep]\n---\n\n# ${key}\nAgent instructions.\n`,
      };
    }
    return { ok: false, status: 404, statusText: 'Not Found', text: async () => 'not found' };
  };

  try {
    const pkg = await updater.installOhStoryRelease({
      version: 'v0.13.2',
      publishedAt: '2026-12-05T06:56:07Z',
      url: 'https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.13.2',
      checkedAt: '2026-12-08T00:00:00Z',
      commitSha,
      treeSha,
    });
    assert.equal(pkg.source, 'oh-story-claudecode');
    assert.equal(pkg.skills.length, SKILL_PATHS.length);
    assert.equal(pkg.agents.length, AGENT_KEYS.length);
    assert.equal(updater.isOhStoryPackageComplete(pkg), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
