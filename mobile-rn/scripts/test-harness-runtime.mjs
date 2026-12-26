import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
const root = fileURLToPath(new URL('../src/', import.meta.url));
const encode = text => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const stub = {
  '@/agent/tools': `export const agentTools = [{name:'read_chapter',description:'read',parameters:{}},{name:'edit_chapter',description:'edit',parameters:{}},{name:'activate_skill',description:'skill',parameters:{}},{name:'ask_user',description:'catalog ask',parameters:{type:'object'}}]; export async function executeAgentTool(projectId,name,args){const f=globalThis.__fixture;f.executions.push({projectId,name,args});return {ok:true};}`,
  '@/data/repositories': `export async function getSetting(key){return globalThis.__fixture.settings.get(key)??null} export async function setSetting(key,value){globalThis.__fixture.settings.set(key,value)} export async function getProviderCustomHeaders(){return []}`,
  '@/data/workspace-repositories': `export async function listAttachments(){return []} export async function listSearchProviders(){return []}`,
  '@/lib/id': `let id=0;export function createId(){return 'test-id-'+(++id)}`,
  '@/llm/client': `export async function getConnectionRetrySettings(){const f=globalThis.__fixture;return {requestTimeoutMs:1000,maxServerErrorAttempts:f.maxServerErrorAttempts??2,maxRateLimitAttempts:f.maxRateLimitAttempts??3}}`,
  '@/settings/config': `export async function getAgentDefinitions(){return [{id:'writer',name:'writer',kind:'primary',enabled:true,toolNames:[],skillIds:[],systemPrompt:'write novels'}]} export async function getAgentRules(){return []} export async function getAgentSkills(){return [{id:'oh-story',name:'oh-story',description:'creative writing',instructions:'read and write with book tools',enabled:true}]} export async function getToolPermissions(){return {read_chapter:'allow',edit_chapter:'ask',ask_user:'allow',activate_skill:'allow'}}`,
};
const nativePath=path.join(root,'agent/harness/native-bridge.ts');
const nativeMock=`export async function getHarnessStatuses(){return globalThis.__fixture.statuses} export function subscribeHarness(id,listener){const f=globalThis.__fixture;f.listener=listener;return ()=>{f.listener=null}} export async function startHarness(options){const f=globalThis.__fixture;f.start=options;f.starts++;f.startList.push(options);if(options.kernel==='agy')f.emit({type:'stdout',data:JSON.stringify({event:'init',conversation_id:'agy-conversation',init:{}})+'\\n'});return {runId:options.runId,cwd:'/private/book'}} export async function writeHarness(id,text){return globalThis.__fixture.write(text)} export async function returnHarnessTool(id,callId,text,isError){const f=globalThis.__fixture;f.toolResults.push({callId,text,isError});if(f.finishAfterTool)f.finish()} export async function stopHarness(id){globalThis.__fixture.stops.push(id)}`;
const cache = new Map();
function loadUrl(file){
 const absolute=path.resolve(file);if(absolute===nativePath)return encode(nativeMock);if(cache.has(absolute))return cache.get(absolute);
 let js=ts.transpileModule(fs.readFileSync(absolute,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
 js=js.replace(/from\s+(["'])([^"']+)\1/g,(_,q,spec)=>{
  if(stub[spec])return `from ${q}${encode(stub[spec])}${q}`;
  const location=spec.startsWith('@/')?path.join(root,spec.slice(2)+'.ts'):path.resolve(path.dirname(absolute),spec+'.ts');
  return `from ${q}${loadUrl(location)}${q}`;
 });
 const url=encode(js);cache.set(absolute,url);return url;
}
const {runCliAgent,runCliAgentWithRetry,HarnessRunError}=await import(loadUrl(path.join(root,'agent/harness/runtime.ts')));
const {classifyTransientModelError}=await import(loadUrl(path.join(root,'llm/transient-errors.ts')));
const {CodexRpcPeer,createJsonLineDecoder,codexFinalText}=await import(loadUrl(path.join(root,'agent/harness/protocol-client.ts')));
function fixture(kernel='agy'){
 const f={kernel,statuses:{agy:{available:true,installed:true},codex:{available:true,installed:true}},settings:new Map(),executions:[],toolResults:[],stops:[],writes:[],start:null,starts:0,startList:[],listener:null,finishAfterTool:false};
 f.emit=e=>f.listener?.({runId:f.start?.runId,...e});
 f.stdout=o=>f.emit({type:'stdout',data:JSON.stringify(o)+'\n'});
 f.finish=()=>kernel==='agy'?f.stdout({event:'result',result:{conversation_id:'agy-conversation',status:'SUCCESS',response:'创作完成'}}):f.stdout({method:'turn/completed',params:{threadId:'thread-1',turn:{id:'turn-1',status:'completed',items:[{type:'agentMessage',id:'a1',phase:'final_answer',text:'创作完成'}]}}});
 f.write=async line=>{
  const frame=JSON.parse(line);f.writes.push(frame);
  if(kernel==='agy'){if(f.onPrompt)await f.onPrompt(frame);else f.finish();return;}
  if(!frame.method)return;
  if(frame.method==='initialize')f.stdout({id:frame.id,result:{userAgent:'Codex-test'}});
  if(frame.method==='thread/start'||frame.method==='thread/resume')f.stdout({id:frame.id,result:{thread:{id:'thread-1'}}});
  if(frame.method==='turn/start'){
   if(f.onTurn)await f.onTurn(frame);else f.finish();
   // 故意让 turn/completed 先于 turn/start ACK，覆盖真实 pipe 竞态。
   f.stdout({id:frame.id,result:{turn:{id:'turn-1',status:'inProgress',items:[]}}});
  }
 };
 globalThis.__fixture=f;return f;
}
function input(kernel='agy',extras={}){
 return {kernel,project:{id:'book-1',title:'Book',description:''},sessionId:'chat-1',selection:{provider:{id:'p1',name:'AnyRouter',type:kernel==='agy'?'google-genai':'openai-compatible',apiMode:'responses',baseUrl:kernel==='agy'?'https://anyrouter.top':'https://anyrouter.top/v1'},model:{id:'model-1',modelId:kernel==='agy'?'gemini-4-neon':'gpt-6.1-sol'},apiKey:'FAKE_TEST_KEY_NOT_A_CREDENTIAL'},history:[{id:'u1',role:'user',content:'写小说'}],...extras};
}
test('AGY completes on result without process EOF and retains real conversation',async()=>{
 const f=fixture();const traces=[];const result=await runCliAgent(input('agy',{onTrace:t=>traces.push(t)}));
 assert.equal(result.content,'创作完成');assert.equal(result.trace.status,'completed');assert.equal(f.stops.length,1);assert.ok([...f.settings.values()].includes('agy-conversation'));assert.ok(f.start.files.some(x=>x.name.includes('oh-story')&&x.name.endsWith('SKILL.md')));assert.ok(!f.start.settingsContent.includes('FAKE_TEST_KEY'));assert.ok(traces.every(t=>t.primaryAgentName.includes('AGY')));
});
test('AGY MCP tool definitions contain each name only once',async()=>{
  const f=fixture();await runCliAgent(input('agy'));
  const names=f.start.tools.map(tool=>tool.name);
  assert.equal(names.filter(name=>name==='ask_user').length,1);
  assert.equal(new Set(names).size,names.length);
});
test('Codex initializes real app-server sequence and handles early completion',async()=>{
 const f=fixture('codex');const result=await runCliAgent(input('codex'));
 assert.equal(result.content,'创作完成');assert.deepEqual(f.writes.filter(x=>x.method).map(x=>x.method),['initialize','initialized','thread/start','turn/start']);assert.equal(f.stops.length,1);assert.ok([...f.settings.values()].includes('thread-1'));assert.equal(f.start.arguments[0],'app-server');
 assert.deepEqual(f.start.auth,{kind:'apiKey',apiKey:'FAKE_TEST_KEY_NOT_A_CREDENTIAL',baseUrl:'https://anyrouter.top/v1'});
 assert.equal(f.start.modelId,'gpt-6.1-sol');
 assert.equal('apiKey' in f.start,false);
});
test('missing Android runtime fails before spawning and does not fall back',async()=>{
 const f=fixture();f.statuses.agy.available=false;f.statuses.agy.reason='not installed';
 await assert.rejects(runCliAgent(input()),e=>e instanceof HarnessRunError&&e.message.includes('不会静默切回'));
 assert.equal(f.start,null);assert.equal(f.writes.length,0);assert.equal(f.executions.length,0);
});
test('AGY cannot consume GPT OpenAI profile by silently converting it',async()=>{
 const f=fixture();await assert.rejects(runCliAgent({...input('codex'),kernel:'agy'}),/Gemini 兼容/);assert.equal(f.start,null);
});
test('MCP tool executions receive only the current book and session',async()=>{
 const f=fixture();f.finishAfterTool=true;f.onPrompt=async()=>f.emit({type:'tool',callId:'call-1',name:'read_chapter',argumentsJson:'{"chapter_id":"c1"}'});
 const result=await runCliAgent(input());assert.equal(result.content,'创作完成');assert.deepEqual(f.executions,[{projectId:'book-1',name:'read_chapter',args:{chapter_id:'c1'}}]);assert.equal(f.toolResults[0].isError,false);
});
test('denied write permission returns tool error and performs no write',async()=>{
 const f=fixture();f.finishAfterTool=true;f.onPrompt=async()=>f.emit({type:'tool',callId:'call-1',name:'edit_chapter',argumentsJson:'{"chapter_id":"c1"}'});
 await runCliAgent(input('agy',{approveTool:async()=>false}));assert.equal(f.executions.length,0);assert.equal(f.toolResults[0].isError,true);assert.match(f.toolResults[0].text,/未批准/);
});
test('unknown tool cannot escape the tool whitelist',async()=>{
 const f=fixture();f.finishAfterTool=true;f.onPrompt=async()=>f.emit({type:'tool',callId:'call-1',name:'shell',argumentsJson:'{}'});
 await runCliAgent(input());assert.equal(f.executions.length,0);assert.equal(f.toolResults[0].isError,true);
});
test('cancel while waiting for author approval prevents delayed writes',async()=>{
 const f=fixture();const controller=new AbortController();let decide;let waiting;
 const approved=new Promise(resolve=>{decide=resolve});const entered=new Promise(resolve=>{waiting=resolve});
 f.onPrompt=async()=>f.emit({type:'tool',callId:'call-1',name:'edit_chapter',argumentsJson:'{}'});
 const run=runCliAgent(input('agy',{signal:controller.signal,approveTool:async()=>{waiting();return approved}}));
 await entered;controller.abort();await assert.rejects(run,/已取消/);decide(true);await new Promise(resolve=>setImmediate(resolve));assert.equal(f.executions.length,0);assert.equal(f.stops.length,1);
});
test('AGY WAITING does not hang or trigger unrestricted permissions',async()=>{
 const f=fixture();f.onPrompt=async()=>f.stdout({event:'result',result:{status:'WAITING',response:''}});
 await assert.rejects(runCliAgent(input()),/headless/);assert.ok(!f.start.arguments.includes('--dangerously-skip-permissions'));assert.equal(f.stops.length,1);
});
test('premature process exit retains a bounded diagnostic and fails the run',async()=>{
 const f=fixture();f.onPrompt=async()=>{f.emit({type:'stderr',data:'API route rejected'});f.emit({type:'exit',code:1})};
 await assert.rejects(runCliAgent(input()),/进程提前退出.*API route rejected/);assert.equal(f.stops.length,1);
});
test('same phone conversation is resumed instead of embedding old chat again',async()=>{
 const f=fixture();await runCliAgent(input());f.writes=[];f.stops=[];
 await runCliAgent(input('agy',{history:[{id:'u1',role:'user',content:'first'},{id:'a1',role:'assistant',content:'old answer'},{id:'u2',role:'user',content:'继续'}]}));
 assert.ok(f.start.arguments.includes('--conversation'));assert.equal(f.writes[0].message.content,'继续');
});
test('Codex never auto-approves arbitrary shell execution',async()=>{
 const f=fixture('codex');f.onTurn=async()=>{f.stdout({id:'server-approval',method:'item/commandExecution/requestApproval',params:{command:'arbitrary'}});await new Promise(resolve=>setImmediate(resolve));f.finish()};
 await runCliAgent(input('codex'));assert.equal(f.writes.find(x=>x.id==='server-approval').result.decision,'decline');
});
test('Codex peer request timeout rejects without requiring EOF',async()=>{
 const peer=new CodexRpcPeer(async()=>{},()=>{},async()=>({}),()=>{});await assert.rejects(peer.request('test',{},10),/超时/);peer.close();
});
test('Codex peer close rejects all pending requests',async()=>{
 const peer=new CodexRpcPeer(async()=>{},()=>{},async()=>({}),()=>{});const request=peer.request('test',{});peer.close(new Error('cancelled'));await assert.rejects(request,/cancelled/);
});
test('fragmented NDJSON and size bounds are enforced without echoing payloads',()=>{
 const events=[];const decoder=createJsonLineDecoder(x=>events.push(x));for(const ch of '{"text":"中文"}\r\n')decoder.feed(ch);assert.equal(events[0].text,'中文');assert.throws(()=>createJsonLineDecoder(()=>{},3).feed('1234'),/过大/);assert.throws(()=>createJsonLineDecoder(()=>{}).feed('PRIVATE_PAYLOAD\n'),e=>!e.message.includes('PRIVATE_PAYLOAD'));
});
test('Codex final body excludes reasoning and intermediate commentary',()=>{
 const body=codexFinalText({items:[{type:'reasoning',text:'not visible'},{type:'agentMessage',phase:'commentary',text:'working'},{type:'agentMessage',phase:'final_answer',text:'小说正文'}]},new Map());assert.equal(body,'小说正文');
});

test('parallel MCP writes are serialized so author approvals do not overlap',async()=>{
 const f=fixture();f.finishAfterTool=true;const final=f.finish;f.finish=()=>{if(f.toolResults.length===2)final()};
 let active=0,maximum=0;f.onPrompt=async()=>{for(let i=1;i<=2;i++)f.emit({type:'tool',callId:'call-'+i,name:'edit_chapter',argumentsJson:'{}'})};
 await runCliAgent(input('agy',{approveTool:async()=>{maximum=Math.max(maximum,++active);await new Promise(resolve=>setImmediate(resolve));active--;return false}}));
 assert.equal(maximum,1);assert.equal(f.executions.length,0);assert.equal(f.toolResults.length,2);
});
test('failure trace and error text do not reproduce the configured API Key',async()=>{
 const f=fixture();const key=input().selection.apiKey;f.onPrompt=async()=>{f.emit({type:'stderr',data:'credential '+key});f.emit({type:'exit',code:1})};
 await assert.rejects(runCliAgent(input()),e=>!e.message.includes(key)&&!JSON.stringify(e.trace).includes(key));
});


test('CLI skill activation returns enabled Markdown without executing filesystem tools',async()=>{
 const f=fixture();f.finishAfterTool=true;f.onPrompt=async()=>f.emit({type:'tool',callId:'skill-call',name:'activate_skill',argumentsJson:'{"skill_name":"oh-story"}'});
 const result=await runCliAgent(input());assert.equal(result.trace.status,'completed');assert.equal(f.executions.length,0);assert.equal(f.toolResults[0].isError,false);assert.equal(JSON.parse(f.toolResults[0].text).instructions,'read and write with book tools');assert.ok(result.trace.events.some(e=>e.kind==='skill'));
});
test('unknown or disabled CLI skills cannot be activated through the MCP bridge',async()=>{
 const f=fixture();f.finishAfterTool=true;f.onPrompt=async()=>f.emit({type:'tool',callId:'skill-call',name:'activate_skill',argumentsJson:'{"skill_name":"not-enabled"}'});
 await runCliAgent(input());assert.equal(f.executions.length,0);assert.equal(f.toolResults[0].isError,true);assert.match(f.toolResults[0].text,/已启用列表/);
});

// 切回 CLI 内核时，补上它上次应答之后由其他内核处理的几轮；应答靠消息上的 agentTrace.primaryAgentId 认出。
const turn=(id,role,content,metadata=null)=>({id,role,content,metadata});
const answeredBy=(kernel,status='completed')=>({agentTrace:{primaryAgentId:kernel},taskStatus:status});
const sentPrompt=(f,kernel)=>kernel==='agy'?f.writes[0].message.content:f.writes.find(x=>x.method==='turn/start').params.input[0].text;
test('a resumed CLI conversation receives the turns other kernels handled in between',async()=>{
 const f=fixture();await runCliAgent(input());f.writes=[];
 await runCliAgent(input('agy',{history:[turn('u1','user','first'),turn('a1','assistant','agy answer',answeredBy('agy')),turn('u2','user','换个内核问的'),turn('a2','assistant','native answer',answeredBy('writer')),turn('u3','user','接着刚才的写')]}));
 const prompt=sentPrompt(f,'agy');assert.ok(f.start.arguments.includes('--conversation'));
 assert.match(prompt,/上次应答之后新增的对话/);assert.match(prompt,/换个内核问的/);assert.match(prompt,/native answer/);
 assert.ok(!prompt.includes('agy answer')&&!prompt.includes('first'));assert.ok(prompt.endsWith('当前用户请求：\n接着刚才的写'));
});
test('nothing new since the last answer means only the latest message is sent',async()=>{
 const f=fixture();await runCliAgent(input());f.writes=[];
 await runCliAgent(input('agy',{history:[turn('u1','user','first'),turn('a1','assistant','agy answer',answeredBy('agy')),turn('u2','user','继续')]}));
 assert.equal(sentPrompt(f,'agy'),'继续');
});
test('a turn the CLI never answered is resent as context',async()=>{
 const f=fixture();await runCliAgent(input());f.writes=[];
 await runCliAgent(input('agy',{history:[turn('u1','user','first'),turn('a1','assistant','agy answer',answeredBy('agy')),turn('u2','user','上一次失败的那条'),turn('a2','assistant','失败正文',answeredBy('agy','failed')),turn('u3','user','再试一次')]}));
 const prompt=sentPrompt(f,'agy');assert.match(prompt,/上一次失败的那条/);assert.ok(!prompt.includes('失败正文'));assert.ok(prompt.endsWith('再试一次'));
});
test('Codex catch-up is delivered through turn/start on the resumed thread',async()=>{
 const f=fixture('codex');await runCliAgent(input('codex'));f.writes=[];
 await runCliAgent(input('codex',{history:[turn('u1','user','first'),turn('a1','assistant','codex answer',answeredBy('codex')),turn('u2','user','别的内核处理的'),turn('u3','user','继续')]}));
 assert.equal(f.writes.find(x=>x.method==='thread/resume').params.threadId,'thread-1');assert.match(sentPrompt(f,'codex'),/别的内核处理的/);
});
test('oversized catch-up fails instead of truncating the missed turns',async()=>{
 const f=fixture();await runCliAgent(input());f.writes=[];
 await assert.rejects(runCliAgent(input('agy',{history:[turn('u1','user','first'),turn('a1','assistant','agy answer',answeredBy('agy')),turn('u2','user','x'.repeat(160_001)),turn('u3','user','继续')]})),/超过 CLI 补发上限/);
 // 超限在启动 CLI 进程之前就报错，不会再起一个进程。
 assert.equal(f.stops.length,1);assert.equal(f.writes.length,0);
});
test('first migration carries messages after the latest user message, such as an execution record',async()=>{
 const f=fixture();
 await runCliAgent(input('agy',{history:[turn('u1','user','之前'),turn('a1','assistant','old answer'),turn('u2','user','重试'),turn('execution-record-x','assistant','已创建第 1 章')]}));
 const prompt=f.writes[0].message.content;assert.match(prompt,/已创建第 1 章/);assert.match(prompt,/old answer/);assert.ok(prompt.endsWith('当前用户请求：\n重试'));
});

// 上游瞬时故障的整轮重发：只有本轮既没有模型输出、也没有调用过工具时才重发，次数取"连接"设置。
const upstreamFailure='Upstream HTTP 502: {"error":{"message":"未检测到会话亲和，请求来自vertex，重试渠道均失败（共 1 次尝试）: bad response status code 502","type":"new_api_error","param":"","code":"get_channel_failed"}}';
const failFirstPrompt=f=>{let prompts=0;f.onPrompt=async()=>{if(++prompts===1)f.stdout({event:'result',result:{status:'ERROR',error:upstreamFailure}});else f.finish();};};
test('transient upstream errors are recognised from their wording alone',()=>{
 assert.equal(classifyTransientModelError(upstreamFailure),'server');
 assert.equal(classifyTransientModelError('unexpected status 503 Service Unavailable: upstream connect error'),'server');
 assert.equal(classifyTransientModelError('unexpected status 429 Too Many Requests'),'rate-limit');
 assert.equal(classifyTransientModelError('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Rate limit exceeded"}}'),'rate-limit');
 assert.equal(classifyTransientModelError('status code 502: bad gateway'),'server');
 for(const message of ['HTTP 400: invalid tool schema','You exceeded your current quota, please check your plan and billing details','手机 AGY 进程提前退出（1）','AGY 需要当前 headless 模式不能提供的授权','max_tokens must be at most 500','this model is unavailable for your plan']) assert.equal(classifyTransientModelError(message),null,message);
});
test('a transient upstream failure before any output resends the turn',async()=>{
 const f=fixture();failFirstPrompt(f);const traces=[];
 const result=await runCliAgentWithRetry(input('agy',{onTrace:t=>traces.push(t)}));
 assert.equal(result.content,'创作完成');assert.equal(result.trace.status,'completed');assert.equal(f.starts,2);assert.equal(f.stops.length,2);
 assert.ok(traces.some(t=>t.events[0].detail.includes('自动重发')));assert.ok(!JSON.stringify(traces).includes('FAKE_TEST_KEY'));
});
test('the failed attempt leaves no conversation behind, so the resend starts clean',async()=>{
 const f=fixture();failFirstPrompt(f);
 await runCliAgentWithRetry(input());
 assert.equal(f.starts,2);assert.ok(!f.startList[1].arguments.includes('--conversation'));
});
test('no resend once the model has started writing',async()=>{
 const f=fixture();f.onPrompt=async()=>{f.stdout({event:'step_update',step_update:{step_type:'agent_response',text_delta:'写到一半'}});f.stdout({event:'result',result:{status:'ERROR',error:upstreamFailure}})};
 await assert.rejects(runCliAgentWithRetry(input()),e=>e instanceof HarnessRunError&&e.message===upstreamFailure&&e.transient===null);assert.equal(f.starts,1);
});
test('no resend after a tool call, so book writes are never repeated',async()=>{
 const f=fixture();f.onPrompt=async()=>{await f.emit({type:'tool',callId:'call-1',name:'read_chapter',argumentsJson:'{"chapter_id":"c1"}'});f.stdout({event:'result',result:{status:'ERROR',error:upstreamFailure}})};
 await assert.rejects(runCliAgentWithRetry(input()),e=>e instanceof HarnessRunError&&e.transient===null);assert.equal(f.starts,1);assert.equal(f.executions.length,1);
});
test('resends stop at the configured attempt limit and surface the upstream error',async()=>{
 const f=fixture();f.maxServerErrorAttempts=3;f.onPrompt=async()=>f.stdout({event:'result',result:{status:'ERROR',error:upstreamFailure}});
 await assert.rejects(runCliAgentWithRetry(input()),e=>e instanceof HarnessRunError&&e.transient==='server'&&e.message.includes('get_channel_failed'));
 assert.equal(f.starts,3);assert.equal(f.stops.length,3);
});
test('cancelling during the resend wait stops without a second attempt',async()=>{
 const f=fixture();const controller=new AbortController();f.onPrompt=async()=>f.stdout({event:'result',result:{status:'ERROR',error:upstreamFailure}});
 const run=runCliAgentWithRetry(input('agy',{signal:controller.signal}));
 await new Promise(resolve=>setTimeout(resolve,30));controller.abort();
 await assert.rejects(run,/已取消/);assert.equal(f.starts,1);
});
test('failures that are not transient upstream errors are not resent',async()=>{
 const f=fixture();f.onPrompt=async()=>f.stdout({event:'result',result:{status:'WAITING',response:''}});
 await assert.rejects(runCliAgentWithRetry(input()),/headless/);assert.equal(f.starts,1);
});
test('Codex upstream failures are resent on a fresh thread',async()=>{
 const f=fixture('codex');let turns=0;f.onTurn=async()=>{if(++turns===1)f.stdout({method:'error',params:{error:{message:'unexpected status 502 Bad Gateway: upstream connect error'},willRetry:false}});else f.finish()};
 const result=await runCliAgentWithRetry(input('codex'));
 assert.equal(result.content,'创作完成');assert.equal(f.starts,2);assert.equal(f.writes.filter(x=>x.method==='thread/start').length,2);assert.equal(f.writes.filter(x=>x.method==='thread/resume').length,0);
});

function subscriptionInput(ref='11111111-2222-4333-8444-555555555555',extras={}){
 return input('codex',{
  selection:{
   provider:{id:ref,name:'ChatGPT 订阅',type:'chatgpt_subscription',apiMode:'responses',baseUrl:'https://api.openai.com/v1'},
   model:{id:'sub-model-1',modelId:'gpt-6-luna'},
   apiKey:'',
  },
  ...extras,
 });
}
test('ChatGPT subscription Codex passes chatgptSubscription ref without apiKey and uses openai_chatgpt_plan',async()=>{
 const f=fixture('codex');
 const apiKeyRun=await runCliAgent(input('codex'));
 assert.equal(apiKeyRun.content,'创作完成');
 assert.equal(f.start.scope,'book-1:chat-1:model-1');
 assert.equal(f.writes.find(x=>x.method==='thread/start').params.modelProvider,'openficm');

 const f2=fixture('codex');
 const subRef='11111111-2222-4333-8444-555555555555';
 const result=await runCliAgent(subscriptionInput(subRef));
 assert.equal(result.content,'创作完成');
 assert.deepEqual(f2.start.auth,{kind:'chatgptSubscription',ref:subRef});
 assert.equal(f2.start.scope,`book-1:${subRef}:chat-1:sub-model-1`);
 assert.equal(f2.writes.find(x=>x.method==='thread/start').params.modelProvider,'openai_chatgpt_plan');
 assert.ok(!f2.start.settingsContent.includes('OPENFICM_CODEX_API_KEY'));
 assert.ok(f2.start.settingsContent.includes('model_provider = "openai_chatgpt_plan"'));
});
test('different ChatGPT subscription accounts isolate Codex scopes and thread resumption',async()=>{
 const f=fixture('codex');
 const accountA='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const accountB='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 await runCliAgent(subscriptionInput(accountA));
 const scopeA=f.start.scope;
 f.writes=[];
 await runCliAgent(subscriptionInput(accountB,{history:[turn('u1','user','first'),turn('a1','assistant','ans',answeredBy('codex')),turn('u2','user','second')]}));
 assert.notEqual(f.start.scope,scopeA);
 assert.ok(f.writes.some(x=>x.method==='thread/start'));
 assert.equal(f.writes.some(x=>x.method==='thread/resume'),false);
 f.writes=[];
 await runCliAgent(subscriptionInput(accountA,{history:[turn('u1','user','first'),turn('a1','assistant','ans',answeredBy('codex')),turn('u2','user','resume A')]}));
 const resumed=f.writes.find(x=>x.method==='thread/resume');
 assert.ok(resumed);
 assert.equal(resumed.params.threadId,'thread-1');
 assert.equal(resumed.params.modelProvider,'openai_chatgpt_plan');
});
test('ChatGPT subscription pre-output 401 refreshes token once, while quota exhaustion or persistent 401 does not loop',async()=>{
 const f=fixture('codex');
 const subRef='11111111-2222-4333-8444-555555555555';
 await f.settings.set(`assistant.cli.conversation.codex.${encodeURIComponent(`book-1:${subRef}:chat-1:sub-model-1`)}`,'saved-thread-9');
 let turns=0;
 f.onTurn=async()=>{
  if(++turns===1)f.stdout({method:'error',params:{error:{message:'unexpected status 401 Unauthorized: token_expired'},willRetry:false}});
  else f.finish();
 };
 const recovered=await runCliAgentWithRetry(subscriptionInput(subRef,{history:[turn('u1','user','old'),turn('a1','assistant','ok',answeredBy('codex')),turn('u2','user','继续')]}));
 assert.equal(recovered.content,'创作完成');
 assert.equal(f.starts,2);
 assert.deepEqual(f.startList[0].auth,{kind:'chatgptSubscription',ref:subRef});
 assert.deepEqual(f.startList[1].auth,{kind:'chatgptSubscription',ref:subRef,forceRefresh:true});
 assert.equal(f.writes.filter(x=>x.method==='thread/resume').length,2);

 const fQuota=fixture('codex');
 fQuota.onTurn=async()=>fQuota.stdout({method:'error',params:{error:{message:'HTTP 429: subscription_sharing_usage_limit_exceeded'},willRetry:false}});
 await assert.rejects(runCliAgentWithRetry(subscriptionInput(subRef)),/套餐额度已用尽/);
 assert.equal(fQuota.starts,1);

 const f401=fixture('codex');
 f401.onTurn=async()=>f401.stdout({method:'error',params:{error:{message:'HTTP 401 Unauthorized'},willRetry:false}});
 await assert.rejects(runCliAgentWithRetry(subscriptionInput(subRef)),/重新授权/);
 assert.equal(f401.starts,2);
});
test('Codex streams final_answer text deltas to onTextDelta while filtering commentary',async()=>{
 const f=fixture('codex');
 let liveText='';
 const onTextDelta=delta=>{liveText=delta?liveText+delta:''};
 f.onTurn=async()=>{
  f.stdout({method:'item/started',params:{threadId:'thread-1',item:{id:'c1',type:'agentMessage',phase:'commentary',text:''}}});
  f.stdout({method:'item/agentMessage/delta',params:{threadId:'thread-1',itemId:'c1',delta:'内部思考草稿'}});
  f.stdout({method:'item/completed',params:{threadId:'thread-1',item:{id:'c1',type:'agentMessage',phase:'commentary',text:'内部思考草稿'}}});
  f.stdout({method:'item/started',params:{threadId:'thread-1',item:{id:'a1',type:'agentMessage',phase:'final_answer',text:''}}});
  f.stdout({method:'item/agentMessage/delta',params:{threadId:'thread-1',itemId:'a1',delta:'第一段正文，'}});
  f.stdout({method:'item/agentMessage/delta',params:{threadId:'thread-1',itemId:'a1',delta:'第二段正文。'}});
  f.stdout({method:'item/completed',params:{threadId:'thread-1',item:{id:'a1',type:'agentMessage',phase:'final_answer',text:'第一段正文，第二段正文。'}}});
  f.stdout({method:'turn/completed',params:{threadId:'thread-1',turn:{id:'turn-1',status:'completed',items:[{type:'agentMessage',id:'c1',phase:'commentary',text:'内部思考草稿'},{type:'agentMessage',id:'a1',phase:'final_answer',text:'第一段正文，第二段正文。'}]}}});
 };
 const result=await runCliAgent(subscriptionInput(undefined,{onTextDelta}));
 assert.equal(liveText,'第一段正文，第二段正文。');
 assert.equal(result.content,'第一段正文，第二段正文。');
});
