import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { inspectAndroidElf } from './harness-artifact.mjs';
const source = fs.readFileSync(new URL('../src/agent/harness/workspace.ts', import.meta.url), 'utf8');
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const {buildHarnessWorkspace,harnessUserPrompt}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
function elf(interpreter='/system/bin/linker64',alignment=16384){const b=Buffer.alloc(512);b.set([127,69,76,70,2,1]);b.writeUInt16LE(3,16);b.writeUInt16LE(183,18);b.writeBigUInt64LE(64n,32);b.writeUInt16LE(56,54);b.writeUInt16LE(2,56);b.writeUInt32LE(3,64);b.writeBigUInt64LE(400n,72);b.writeBigUInt64LE(BigInt(Buffer.byteLength(interpreter)+1),96);b.write(interpreter,400);b.writeUInt32LE(1,120);b.writeBigUInt64LE(512n,152);b.writeBigUInt64LE(BigInt(alignment),168);return b;}
const agent={id:'writer',skillIds:['chosen'],systemPrompt:'write novels'};
const skill=(id,enabled=true)=>({id,name:id,description:'creative writing',instructions:'safe instruction',enabled});
test('Android staging requires AArch64 Bionic PIE and 16 KiB alignment',()=>{assert.equal(inspectAndroidElf(elf()).minimumLoadAlignment,16384);const wrong=elf();wrong.writeUInt16LE(62,18);assert.throws(()=>inspectAndroidElf(wrong),/AArch64/);assert.throws(()=>inspectAndroidElf(elf('/system/bin/linker64',4096)),/16 KiB/)});
test('Linux glibc and musl artifacts cannot masquerade as Android builds',()=>{assert.throws(()=>inspectAndroidElf(elf('/lib/ld-musl-aarch64.so.1')),/Bionic/);assert.throws(()=>inspectAndroidElf(elf('/lib64/ld-linux-aarch64.so.1')),/Bionic/)});
test('truncated ELF headers fail before staging',()=>{assert.throws(()=>inspectAndroidElf(Buffer.alloc(32)));assert.throws(()=>inspectAndroidElf(elf().subarray(0,80)),/headers/)});
test('enabled oh-story is loaded even when the primary has a legacy skill whitelist',()=>{const files=buildHarnessWorkspace({title:'Book',description:''},agent,[],[skill('chosen'),skill('other'),skill('oh-story-skill--story-long-write'),skill('oh-story-skill--disabled',false)]);assert.equal(files.length,3);assert.ok(files.some(x=>x.name.includes('oh-story-skill--story-long-write')));assert.ok(!files.some(x=>x.name.includes('disabled')))});
test('skill identifiers cannot escape the app-owned workspace',()=>{const files=buildHarnessWorkspace({title:'Book',description:''},{...agent,skillIds:[]},[],[skill('../../sqlite'),skill('😀'),skill('😁')]);const names=files.map(x=>x.name);assert.equal(new Set(names).size,names.length);assert.ok(names.every(name=>name==='AGENTS.md'||/^\.agents\/skills\/[a-zA-Z0-9_-]+\/SKILL\.md$/.test(name)))});
test('oversized skill content is rejected before native launch',()=>{assert.throws(()=>buildHarnessWorkspace({title:'Book',description:''},agent,[],[{...skill('chosen'),instructions:'x'.repeat(524289)}]),/容量/)});
test('resumed conversation sends only latest user request',()=>{assert.equal(harnessUserPrompt([{id:'1',role:'user',content:'old'},{id:'2',role:'assistant',content:'answer'},{id:'3',role:'user',content:'继续'}],true),'继续')});
test('initial migrated history skips failed assistant runs and never silently truncates',()=>{const prompt=harnessUserPrompt([{id:'1',role:'user',content:'old'},{id:'2',role:'assistant',content:'FAILED_PRIVATE_OUTPUT',metadata:{taskStatus:'failed'}},{id:'3',role:'user',content:'new'}],false);assert.ok(!prompt.includes('FAILED_PRIVATE_OUTPUT'));assert.ok(prompt.includes('old'));assert.throws(()=>harnessUserPrompt([{id:'1',role:'user',content:'x'.repeat(160001)},{id:'2',role:'user',content:'new'}],false),/迁移上限/)});

test('workspace advertises MCP skill activation instead of unavailable shell reads',()=>{
 const files=buildHarnessWorkspace({title:'Book',description:''},agent,[],[skill('chosen')]);assert.match(files[0].content,/activate_skill/);assert.match(files[0].content,/chosen/);assert.match(files[0].content,/未安装上游 Python\/Bash\/Node/);
});
