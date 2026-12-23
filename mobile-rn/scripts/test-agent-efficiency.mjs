import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function loadTsModule(relativePath, replacements = {}) {
  const source = fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8');
  let compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  for (const [pattern, replacement] of Object.entries(replacements)) {
    compiled = compiled.replaceAll(pattern, replacement);
  }
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

const toolHelpers = await loadTsModule('../src/agent/tool-helpers.ts');
const toDataUrl = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const toolHelpersSource = fs.readFileSync(new URL('../src/agent/tool-helpers.ts', import.meta.url), 'utf8');
const toolHelpersUrl = toDataUrl(ts.transpileModule(toolHelpersSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText);
const recordLookupSource = ts.transpileModule(
  fs.readFileSync(new URL('../src/agent/record-lookup.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } },
).outputText.replace(/from\s+(["'])([^"']+)\1/g, (_, quote, specifier) => {
  if (specifier === './tool-helpers') return `from ${quote}${toolHelpersUrl}${quote}`;
  if (specifier === '@/data/note-repositories') {
    return `from ${quote}${toDataUrl('export async function getNote(id){return globalThis.__lookupNotes.find((n) => n.id === id) ?? null} export async function listNotes(projectId){return globalThis.__lookupNotes.filter((n) => n.projectId === projectId)} export async function listNoteCategories(projectId){return globalThis.__lookupCategories.filter((c) => c.projectId === projectId)}')}${quote}`;
  }
  if (specifier === '@/data/repositories') {
    return `from ${quote}${toDataUrl('export async function getChapter(id){return globalThis.__lookupChapters.find((c) => c.id === id) ?? null} export async function listChapters(projectId){return globalThis.__lookupChapters.filter((c) => c.projectId === projectId)} export async function listVolumes(projectId){return globalThis.__lookupVolumes.filter((v) => v.projectId === projectId)}')}${quote}`;
  }
  return `from ${quote}${specifier}${quote}`;
});
const recordLookup = await import(toDataUrl(recordLookupSource));
const pruningSource = fs.readFileSync(new URL('../src/agent/context-pruning.ts', import.meta.url), 'utf8');
const pruningCompiled = ts.transpileModule(pruningSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const pruningDataUrl = `data:text/javascript;base64,${Buffer.from(pruningCompiled).toString('base64')}`;
const contextPruning = await import(pruningDataUrl);
const contextBudget = await loadTsModule('../src/agent/context-budget.ts', {
  'from "./context-pruning"': `from "${pruningDataUrl}"`,
});
const agentPolicy = await loadTsModule('../src/agent/agent-policy.ts');
const loopGuard = await loadTsModule('../src/agent/loop-guard.ts');
const turnMemory = await loadTsModule('../src/agent/turn-memory.ts');

test('list_chapters includes non-whitespace character_count and prioritizes latest previews within budget', () => {
  const chapters = [
    { id: 'c1', title: '第一章', volumeId: 'v1', orderIndex: 1, content: '第一段 正文\n第二段', updatedAt: '2026-01-01' },
    { id: 'c2', title: '第二章', volumeId: 'v1', orderIndex: 2, content: '乙'.repeat(200), updatedAt: '2026-01-02' },
    { id: 'c3', title: '第三章', volumeId: 'v1', orderIndex: 3, content: '丙'.repeat(200), updatedAt: '2026-01-03' },
  ];
  const items = toolHelpers.buildChapterListItems(chapters, { maxPreviewChars: 50, totalPreviewBudget: 80 });
  assert.equal(items[0].character_count, 8);
  assert.equal(items[1].character_count, 200);
  assert.equal(items[2].character_count, 200);
  // Latest chapter gets full preview budget first, oldest chapter omits preview once budget exhausted
  assert.ok(items[2].preview && items[2].preview.length <= 51);
  assert.ok(items[1].preview);
  assert.equal(items[0].preview, undefined);
});

test('list_world_entries returns enabled entries with character_count and preview', () => {
  const entries = [
    { id: 'w1', uid: 1, name: '灵气体系', content: '灵气分九品，凡人难以感应。', tokenCount: 20, isEnabled: true, updatedAt: '2026-01-01' },
    { id: 'w2', uid: 2, name: '废弃设定', content: '不再使用', tokenCount: 5, isEnabled: false, updatedAt: '2026-01-01' },
  ];
  const items = toolHelpers.buildWorldEntryListItems(entries);
  assert.equal(items.length, 1);
  assert.equal(items[0].name, '灵气体系');
  assert.equal(items[0].character_count, 13);
  assert.match(items[0].preview, /灵气分九品/);
});

test('resolveNamedRecord resolves by ID, exact name, case-insensitive name, and flags duplicates', () => {
  const items = [
    { id: 'id-1', name: '林渊' },
    { id: 'id-2', name: 'Alice' },
    { id: 'id-3', name: '暗影' },
    { id: 'id-4', name: '暗影' },
  ];
  assert.equal(toolHelpers.resolveNamedRecord(items, 'id-1', (x) => x.name, '角色').id, 'id-1');
  assert.equal(toolHelpers.resolveNamedRecord(items, '林渊', (x) => x.name, '角色').id, 'id-1');
  assert.equal(toolHelpers.resolveNamedRecord(items, 'alice', (x) => x.name, '角色').id, 'id-2');
  assert.throws(() => toolHelpers.resolveNamedRecord(items, '暗影', (x) => x.name, '角色'), /多个同名角色/);
  assert.throws(() => toolHelpers.resolveNamedRecord(items, '不存在', (x) => x.name, '角色'), /未找到角色/);
});

test('lookupReferenceCandidates trims and unwraps quoted references for ID or title lookups', () => {
  assert.deepEqual(toolHelpers.lookupReferenceCandidates('  abc-123  '), ['abc-123']);
  assert.deepEqual(toolHelpers.lookupReferenceCandidates('`abc-123`'), ['`abc-123`', 'abc-123']);
  assert.deepEqual(toolHelpers.lookupReferenceCandidates('“第一章 启程”'), ['“第一章 启程”', '第一章 启程']);
  assert.deepEqual(toolHelpers.lookupReferenceCandidates('  '), []);
});

test('note, chapter and volume lookups accept ID or title across projects safely', async () => {
  globalThis.__lookupChapters = [
    { id: 'ch-1', projectId: 'p1', title: '第一章 启程' },
    { id: 'ch-2', projectId: 'p2', title: '别书章节' },
  ];
  globalThis.__lookupNotes = [
    { id: 'n-1', projectId: 'p1', title: '剧情大纲' },
    { id: 'n-2', projectId: 'p2', title: '别书笔记' },
  ];
  globalThis.__lookupVolumes = [{ id: 'v-1', projectId: 'p1', title: '第一卷' }];
  globalThis.__lookupCategories = [{ id: 'cat-1', projectId: 'p1', title: '伏笔' }];

  assert.equal((await recordLookup.resolveChapterReference('p1', 'ch-1')).id, 'ch-1');
  assert.equal((await recordLookup.resolveChapterReference('p1', '  第一章 启程  ')).id, 'ch-1');
  assert.equal((await recordLookup.resolveChapterReference('p1', '`ch-1`')).id, 'ch-1');
  assert.equal((await recordLookup.resolveChapterReference('p1', '“第一章 启程”')).id, 'ch-1');
  assert.equal((await recordLookup.resolveNoteReference('p1', 'n-1')).id, 'n-1');
  assert.equal((await recordLookup.resolveNoteReference('p1', ' 剧情大纲 ')).id, 'n-1');
  assert.equal((await recordLookup.resolveNoteReference('p1', '"剧情大纲"')).id, 'n-1');
  assert.equal((await recordLookup.resolveVolumeReference('p1', '第一卷')).id, 'v-1');
  assert.equal((await recordLookup.resolveNoteCategoryReference('p1', '伏笔')).id, 'cat-1');
  await assert.rejects(() => recordLookup.resolveChapterReference('p1', '别书章节'), /未找到章节/);
  await assert.rejects(() => recordLookup.resolveChapterReference('p2', 'ch-1'), /未找到章节/);
  await assert.rejects(() => recordLookup.resolveNoteReference('p1', '不存在'), /未找到笔记/);
});

test('skill lookup tolerates whitespace and case differences', () => {
  const skills = [
    { id: 'builtin-skill--prose-format', name: 'Novel Prose Format', description: '格式', enabled: true },
    { id: 'builtin-skill--outline', name: '  大纲  设计  ', description: '大纲', enabled: true },
  ];
  assert.equal(agentPolicy.findSkillByReference(skills, 'builtin-skill--prose-format').id, 'builtin-skill--prose-format');
  assert.equal(agentPolicy.findSkillByReference(skills, ' novel prose format ').id, 'builtin-skill--prose-format');
  assert.equal(agentPolicy.findSkillByReference(skills, 'BUILTIN-SKILL--PROSE-FORMAT').id, 'builtin-skill--prose-format');
  assert.equal(agentPolicy.findSkillByReference(skills, '大纲 设计').id, 'builtin-skill--outline');
  assert.equal(agentPolicy.findSkillByReference(skills, 'not-found'), null);
});

test('pruneToolOutputs prunes incrementally from oldest large read-only results and keeps recent working set', () => {
  assert.equal(contextPruning.PRUNE_KEEP_RECENT, 10);
  assert.equal(contextPruning.PRUNE_MINIMUM_CHARACTERS, 100_000);
  assert.equal(contextPruning.resolvePruneThresholdCharacters(null), 100_000);
  assert.equal(contextPruning.resolvePruneThresholdCharacters(50_000), 60_000);
  assert.equal(contextPruning.resolvePruneThresholdCharacters(200_000), 130_000);
  assert.equal(contextPruning.resolvePruneThresholdCharacters(600_000), 240_000);

  const bigChapter = (id, title) => JSON.stringify({
    chapter: { id, title, content: '正'.repeat(12_000) },
  });
  const messages = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'write' },
    { role: 'tool', toolName: 'read_chapter', toolCallId: '1', content: bigChapter('c1', '第一章') },
    { role: 'tool', toolName: 'list_chapters', toolCallId: '2', content: JSON.stringify({ chapters: [{ id: 'c1', title: '第一章' }] }) },
    { role: 'tool', toolName: 'write_chapter', toolCallId: '3', content: JSON.stringify({ success: true, content: '写'.repeat(12_000) }) },
    { role: 'tool', toolName: 'read_chapter', toolCallId: '4', content: bigChapter('c2', '第二章') },
    { role: 'tool', toolName: 'read_chapter', toolCallId: '5', content: bigChapter('c3', '第三章') },
  ];

  // Total tool chars ~ 48,100; threshold 40,000, keepRecent 2 -> pruning ONLY the oldest read_chapter brings total below 40,000
  const pruned = contextPruning.pruneToolOutputs(messages, { minimumCharacters: 40_000, keepRecent: 2 });
  const firstParsed = JSON.parse(pruned[2].content);
  assert.equal(firstParsed.pruned, true);
  assert.match(firstParsed.target, /第一章/);
  assert.doesNotMatch(firstParsed.note, /需要其中内容时重新调用/);
  // Small list_chapters and write_chapter and remaining chapter stay untouched
  assert.equal(pruned[3].content, messages[3].content);
  assert.equal(pruned[4].content, messages[4].content);
  assert.equal(pruned[5].content, messages[5].content);
  assert.equal(pruned[6].content, messages[6].content);
});

test('fitToolOutputs steps down progressively instead of dropping directly to 1', () => {
  const messages = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'go' },
    ...Array.from({ length: 8 }, (_, idx) => ({
      role: 'tool',
      toolName: 'read_chapter',
      toolCallId: String(idx),
      content: JSON.stringify({ chapter: { id: `c${idx}`, title: `第${idx + 1}章`, content: '文'.repeat(2_000) } }),
    })),
  ];
  // Budget fits ~6 full chapters (~13,000 tokens) but not all 8 (~16,500 tokens)
  const fitted = contextBudget.fitToolOutputs(messages, 14_000);
  const keptUnpruned = fitted.filter((m) => m.role === 'tool' && !m.content.includes('"pruned":true'));
  assert.equal(keptUnpruned.length, 6);
});

test('agentPolicy strips skills from read-only exploration subagents and deduplicates subagent groups', () => {
  const skills = [
    { id: 's1', name: '写作规范', description: '', instructions: 'i1', enabled: true, source: 'builtin' },
    { id: 's2', name: '禁用技能', description: '', instructions: 'i2', enabled: false, source: 'builtin' },
  ];
  const explore = { id: 'builtin-agent--explore', kind: 'subagent', skillIds: ['s1'] };
  const ohExplorer = { id: 'oh-story-agent--story-explorer', kind: 'subagent', skillIds: [] };
  const build = {
    id: 'builtin-agent--build',
    kind: 'primary',
    skillIds: ['s1', 's2'],
    delegatableAgentIds: ['builtin-agent--explore', 'oh-story-agent--story-explorer', 'custom-sub'],
  };
  assert.deepEqual(agentPolicy.effectiveSkillsForAgent(explore, skills), []);
  assert.deepEqual(agentPolicy.effectiveSkillsForAgent(ohExplorer, skills), []);
  assert.deepEqual(agentPolicy.effectiveSkillsForAgent(build, skills).map((s) => s.id), ['s1']);

  const allAgents = [
    { id: 'builtin-agent--explore', kind: 'subagent', enabled: true, source: 'builtin' },
    { id: 'oh-story-agent--story-explorer', kind: 'subagent', enabled: true, source: 'remote' },
    { id: 'custom-sub', kind: 'subagent', enabled: true, source: 'custom' },
  ];
  assert.deepEqual(
    agentPolicy.filterDelegatesByPreset(build, allAgents, 'builtin').map((a) => a.id),
    ['builtin-agent--explore', 'custom-sub'],
  );
  assert.deepEqual(
    agentPolicy.filterDelegatesByPreset(build, allAgents, 'oh-story').map((a) => a.id),
    ['oh-story-agent--story-explorer', 'custom-sub'],
  );
  assert.deepEqual(
    agentPolicy.filterDelegatesByPreset(build, allAgents, 'all').map((a) => a.id),
    ['builtin-agent--explore', 'oh-story-agent--story-explorer', 'custom-sub'],
  );
});

test('loopGuard escalates repeated read-only calls, resets after mutations, and aborts error streaks', () => {
  const budget = loopGuard.resolveAgentIterationBudget(null);
  assert.equal(budget.maxIterations, 24);
  assert.equal(budget.subagentMaxIterations, 15);
  assert.equal(budget.maxTotalModelRequests, 48);
  assert.equal(loopGuard.resolveAgentIterationBudget('40').maxTotalModelRequests, 80);
  assert.equal(loopGuard.parseMaxAgentIterations('3'), null);
  assert.equal(loopGuard.parseMaxAgentIterations('61'), null);

  const guard = loopGuard.createLoopGuard();
  // 1st call -> allow
  assert.equal(guard.beforeToolCall('read_chapter', { a: 1, chapter_id: 'c1' }).action, 'allow');
  guard.recordToolOutcome('read_chapter', { a: 1, chapter_id: 'c1' }, 'success');
  // 2nd identical call (different key order) -> warn
  assert.equal(guard.beforeToolCall('read_chapter', { chapter_id: 'c1', a: 1 }).action, 'warn');
  guard.recordToolOutcome('read_chapter', { chapter_id: 'c1', a: 1 }, 'success');
  // 3rd identical call -> block
  assert.equal(guard.beforeToolCall('read_chapter', { chapter_id: 'c1', a: 1 }).action, 'block');
  guard.recordToolOutcome('read_chapter', { chapter_id: 'c1', a: 1 }, 'blocked');
  // 4th identical call -> abort
  assert.equal(guard.beforeToolCall('read_chapter', { chapter_id: 'c1', a: 1 }).action, 'abort');

  // After a mutation succeeds, reading the same chapter again is allowed
  guard.recordToolOutcome('edit_chapter', { chapter_id: 'c1', title: '新标题' }, 'success');
  assert.equal(guard.beforeToolCall('read_chapter', { chapter_id: 'c1', a: 1 }).action, 'allow');

  // 4 consecutive error-only turns abort
  const errorGuard = loopGuard.createLoopGuard();
  assert.equal(errorGuard.afterTurn({ totalCalls: 1, errorCalls: 1, blockedCalls: 0 }).abort, false);
  assert.equal(errorGuard.afterTurn({ totalCalls: 1, errorCalls: 1, blockedCalls: 0 }).abort, false);
  assert.equal(errorGuard.afterTurn({ totalCalls: 1, errorCalls: 1, blockedCalls: 0 }).abort, false);
  assert.equal(errorGuard.afterTurn({ totalCalls: 1, errorCalls: 1, blockedCalls: 0 }).abort, true);
});

test('turnMemory collects tool/skill digests, supersedes edits, invalidates modified chapters, and replays skills', () => {
  const collector = turnMemory.createTurnMemoryCollector();
  collector.recordToolResult('activate_skill', { skill_name: '小说正文格式规范' }, {
    skill_id: 'builtin-skill--prose-format',
    skill_name: '小说正文格式规范',
    instructions: '段落不超过 60 字',
  });
  collector.recordToolResult('list_chapters', {}, {
    chapters: [{ id: 'ch-1', title: '第一章 启程', character_count: 2100 }],
  });
  collector.recordToolResult('read_chapter', { chapter_id: 'ch-1' }, {
    chapter: { id: 'ch-1', title: '第一章 启程', content: '开头内容。' + '中间'.repeat(1_000) + '结尾悬念。' },
  });
  const built = collector.build();
  assert.ok(built);
  assert.equal(turnMemory.parseTurnMemory(built)?.version, 1);
  assert.equal(built.activatedSkills.length, 1);
  assert.ok(built.entries.some((e) => e.tool === 'read_chapter' && e.digest.includes('结尾悬念')));

  const availableSkills = [
    { id: 'builtin-skill--prose-format', name: '小说正文格式规范', description: '格式', instructions: '段落不超过 60 字', enabled: true, source: 'builtin' },
  ];
  const modifiedId = turnMemory.extractModifiedChapterId(JSON.stringify({ chapterId: 'ch-1', chapterTitle: '第一章 启程' }));
  assert.equal(modifiedId, 'ch-1');

  const formatted = turnMemory.formatCrossTurnMemoryForPrompt({
    memories: [built],
    availableSkills,
    modifiedChapterId: modifiedId,
  });
  assert.ok(formatted.memorySection);
  assert.match(formatted.memorySection, /外部变动/);
  assert.ok(formatted.skillSection);
  assert.match(formatted.skillSection, /段落不超过 60 字/);
  assert.equal(formatted.preActivatedSkillIds.has('builtin-skill--prose-format'), true);
});
