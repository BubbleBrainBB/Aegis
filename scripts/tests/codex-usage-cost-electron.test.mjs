import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';

const root = process.cwd();
await mkdir(path.join(root, '.aegis-design-qa'), { recursive: true });
const temp = await mkdtemp(path.join(root, '.aegis-design-qa/codex-usage-cost-'));
const harness = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import '/src/ui/index.css';
let clock=Date.now();Date.now=()=>clock;
let report=null;
window.electron={getKimiModelConfig:async()=>({availableModels:[],options:[]}),getAgentUsageReport:async()=>report,getCodexRateLimits:async()=>null,getQoderPlanUsage:async()=>null};
const {useAppStore}=await import('/src/ui/store/useAppStore');
const {prefetchAgentUsageReport}=await import('/src/ui/hooks/useAgentUsageReport');
const {ClaudeUsageSettingsContent}=await import('/src/ui/components/settings/ClaudeUsageSettings');
useAppStore.getState().setUsageSettingsProvider('codex');
useAppStore.getState().setTheme('light');
window.qa={load:async (next,provider='codex')=>{report=next;clock+=60001;await prefetchAgentUsageReport(provider,365);useAppStore.getState().setUsageSettingsProvider(provider);},dark:()=>useAppStore.getState().setTheme('dark'),light:()=>useAppStore.getState().setTheme('light')};
createRoot(document.getElementById('root')).render(<main style={{maxWidth:900,margin:'32px auto',padding:16}}><ClaudeUsageSettingsContent/></main>);
`;
const main = String.raw`
const {app,BrowserWindow}=require('electron');
// CI runners have Reduce Motion on; tests expect the default motion preference.
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=process.env.QA_ROOT,temp=process.env.QA_TEMP;
app.setPath('userData',path.join(temp,'profile'));fs.mkdirSync(app.getPath('userData'),{recursive:true});
// Isolate both Codex search roots; tests must never read or write personal history.
require('node:os').homedir=()=>path.join(temp,'home');
delete process.env.CODEX_SQLITE_HOME;
process.env.CODEX_HOME=path.join(temp,'home','.codex');fs.mkdirSync(process.env.CODEX_HOME,{recursive:true});
app.whenReady().then(async()=>{
 let store,db;
 try{
  const Database=require(path.join(root,'node_modules/better-sqlite3'));
  db=new Database(path.join(process.env.CODEX_HOME,'state_5.sqlite'));
  db.exec('CREATE TABLE threads(id TEXT PRIMARY KEY,rollout_path TEXT,model TEXT,tokens_used INTEGER)');
  const rollout=path.join(temp,'rollout.jsonl');
  db.prepare('INSERT INTO threads VALUES(?,?,?,?)').run('cost-test',rollout,'gpt-5.5',0);
  store=require(path.join(root,'dist-electron/electron/libs/session-store.js'));store.initialize();
  const session=store.createSession({provider:'codex',model:'gpt-5.5',cwd:temp,title:'Usage cost regression'});
  store.updateCodexSessionId(session.id,'cost-test');
  function reportFor(segments){
   const cumulative={input_tokens:0,cached_input_tokens:0,output_tokens:0,cache_write_input_tokens:0,total_tokens:0};const lines=[];
   for(const [model,input,cached,output,age=0,writes=0] of segments){
    const last={input_tokens:input,cached_input_tokens:cached,output_tokens:output,cache_write_input_tokens:writes,total_tokens:input+output};
    for(const key of Object.keys(cumulative))cumulative[key]+=last[key];
    lines.push(JSON.stringify({type:'turn_context',payload:{model}}));
    const event=JSON.stringify({type:'event_msg',timestamp:new Date(Date.now()-age*86400000).toISOString(),payload:{type:'token_count',info:{last_token_usage:last,total_token_usage:{...cumulative}}}});
    lines.push(event,event); // Repeated native snapshots must not inflate coverage or tokens.
   }
   fs.writeFileSync(rollout,lines.join('\n'));
   store.updateSessionModel(session.id,'gpt-5.5'); // Normal store invalidation, not a private test hook.
   return store.getCodexUsageReport(365);
  }
  const known=['gpt-5.5',100000,50000,1000];
  const current=reportFor([known,['gpt-5.6-sol',100000,30000,2000,0,10000],['gpt-5.6-terra',100000,30000,2000,0,10000],['gpt-6-astra',100000,30000,2000,0,10000],['gpt-5.6-luna',100000,30000,2000,0,10000]]);
  assert.equal(current.costMode,'estimated');assert.equal(current.costBasis,'api-standard');
  assert.equal(current.totals.totalTokens,509000);assert(Math.abs(current.totals.totalCostUsd-1.6945)<1e-10);
  assert.deepEqual(current.costCoverage,{pricedTokens:509000,unpricedTokens:0,unpricedModels:[]});
  assert.equal(current.daily.reduce((sum,day)=>sum+day.totalTokens,0),509000);
  assert(Math.abs(current.daily.reduce((sum,day)=>sum+Object.values(day.byModelCostUsd).reduce((a,b)=>a+b,0),0)-1.6945)<1e-10);
  assert.equal(store.getCodexUsageReport(365),current,'cache retains cost basis and coverage');
  // Cost by type: the same dollars, split by what was billed, with uncached input apart from the cache buckets.
  const typed=r=>r.costByType.inputCostUsd+r.costByType.cacheReadCostUsd+r.costByType.cacheWriteCostUsd+r.costByType.outputCostUsd+r.costByType.unsplitCostUsd;
  const typeTokens=r=>[r.costByType.inputTokens,r.costByType.cacheReadTokens,r.costByType.cacheWriteTokens,r.costByType.outputTokens];
  assert(Math.abs(typed(current)-1.6945)<1e-10);assert.deepEqual(typeTokens(current),[290000,170000,40000,9000]);
  assert(Math.abs(current.costByType.cacheWriteCostUsd-(5+2.5+12.5+.25)*10000/1e6)<1e-10,'cache writes at their own rates');
  assert.equal(current.costByType.unsplitCostUsd,0);
  const mixed=reportFor([known,['future-unpriced-model',1000000,500000,100]]);
  assert.equal(mixed.costMode,'partial');assert(Math.abs(mixed.totals.totalCostUsd-.305)<1e-10);
  assert.deepEqual(mixed.costCoverage,{pricedTokens:101000,unpricedTokens:1000100,unpricedModels:['future-unpriced-model']});
  assert(Math.abs(typed(mixed)-.305)<1e-10,'an unpriced model adds tokens and no dollars');assert.equal(typeTokens(mixed)[1],550000);
  assert(!Object.hasOwn(mixed.daily.find(day=>day.totalTokens>0).byModelCostUsd,'future-unpriced-model'));
  const unknown=reportFor([['future-unpriced-model',1000,900,20]]);
  assert.equal(unknown.costMode,'unavailable');assert.equal(unknown.costCoverage.pricedTokens,0);
  const priced=reportFor([known]);assert.equal(priced.costMode,'estimated');assert.equal(priced.costCoverage.unpricedTokens,0);
  const ranged=reportFor([['unknown-older-model',1000,0,10,400],known]);
  assert.equal(ranged.costMode,'estimated');assert.equal(ranged.totals.totalTokens,101000,'out-of-range unknown usage must not affect coverage');
  const empty=reportFor([]);assert.equal(empty.costMode,'estimated');assert.equal(empty.totals.totalTokens,0);
  const zero=reportFor([['unpriced-zero',0,0,0],known]);assert.equal(zero.costMode,'estimated','zero usage needs no price');
  // Agent-reported prices remain authoritative; this change must not replace
  // an SDK amount with a token estimate, including a genuinely reported zero.
  const native=store.createSession({provider:'claude',model:'claude-sonnet-4-6',cwd:temp,title:'Reported cost'});
  store.addMessage(native.id,{type:'result',subtype:'success',duration_ms:1,total_cost_usd:12.34,usage:{input_tokens:1000,output_tokens:100}});
  store.addMessage(native.id,{type:'result',subtype:'success',duration_ms:1,total_cost_usd:0,usage:{input_tokens:1000,output_tokens:100}});
  const reported=store.getAgentUsageReport('claude',365);assert.equal(reported.totals.totalCostUsd,12.34);
  assert(!reported.costMode || reported.costMode==='actual');
  // A reported amount is shared out by the model's list rates: 1000 in at $3, 100 out at $15, once for the paid turn.
  assert(Math.abs(typed(reported)-12.34)<1e-10);assert(Math.abs(reported.costByType.inputCostUsd-12.34*3000/4500)<1e-10);
  assert.deepEqual(typeTokens(reported),[2000,0,0,200]);
  // Claude's total_cost_usd and modelUsage are running totals of its session
  // (usage is the turn alone): a turn counts for what it added to them.
  {
   const close=(actual,expected,what)=>assert(Math.abs(actual-expected)<1e-9,(what||'')+' '+actual+' != '+expected);
   const mu=(models)=>Object.fromEntries(Object.entries(models).map(([model,[inputTokens,outputTokens,costUSD,cacheReadInputTokens=0,cacheCreationInputTokens=0]])=>
     [model,{inputTokens,outputTokens,cacheReadInputTokens,cacheCreationInputTokens,costUSD,contextWindow:200000,maxOutputTokens:64000,webSearchRequests:0}]));
   const turn=(total,models,[input,output,cacheRead=0,cacheCreation=0],extra={})=>({type:'result',subtype:'success',duration_ms:1,total_cost_usd:total,
     usage:{input_tokens:input,output_tokens:output,cache_read_input_tokens:cacheRead,cache_creation_input_tokens:cacheCreation},modelUsage:mu(models),...extra});
   const claude=(title)=>store.createSession({provider:'claude',model:'claude-sonnet-4-6',cwd:temp,title}).id;
   const cost=(days=365)=>store.getAgentUsageReport('claude',days).totals.totalCostUsd;
   const model=(name,days=365)=>store.getAgentUsageReport('claude',days).models.find(m=>m.model===name);
   const dayAgo=(days)=>Date.now()-days*86400000;
   let before=cost();
   // Running totals 1, 3, 6 are 6 in all, and each model ends at the last row's figures.
   const running=claude('Running totals');
   store.addMessage(running,turn(1,{'run-main':[100,10,1,1000,50]},[100,10,1000,50]));
   store.addMessage(running,turn(3,{'run-main':[300,30,2.5,3000,50],'run-side':[40,4,.5]},[200,20,2000]));
   // A stopped turn's row has no totals: it is neither counted by them nor the next row's base.
   store.addMessage(running,{type:'result',subtype:'error_during_execution',duration_ms:1,total_cost_usd:0,usage:{input_tokens:0,output_tokens:0}});
   // A subagent's result is not a turn of this session either.
   store.addMessage(running,turn(.2,{'run-main':[20,2,.2]},[20,2],{parentToolUseId:'toolu_subagent'}));
   store.addMessage(running,turn(6,{'run-main':[600,60,5.25,6000,50],'run-side':[80,8,.75]},[300,30,3000]));
   close(cost()-before,6,'running totals count once');
   // The same totals again (nothing added) count for nothing.
   store.addMessage(running,turn(6,{'run-main':[600,60,5.25,6000,50],'run-side':[80,8,.75]},[0,0]));
   close(cost()-before,6,'an unchanged total adds nothing');
   const main=model('run-main'),side=model('run-side');
   assert.deepEqual([main.inputTokens,main.outputTokens,main.totalTokens,main.cacheReadTokens,main.sessionCount],[600,60,660,6000,1]);
   close(main.totalCostUsd,5.25);
   assert.deepEqual([side.inputTokens,side.outputTokens,side.sessionCount],[80,8,1]);close(side.totalCostUsd,.75);
   // A total below the one before is a new start and counts in full; the row after it carries on from it.
   before=cost();
   const restarted=claude('Restarted totals');
   store.addMessage(restarted,turn(5,{'restart-main':[500,50,5]},[500,50]));
   store.addMessage(restarted,turn(2,{'restart-main':[200,20,2]},[200,20]));
   store.addMessage(restarted,turn(3,{'restart-main':[300,30,3]},[100,10]));
   close(cost()-before,8,'5, then 2 from zero, then 1 more');
   assert.equal(model('restart-main').inputTokens,800);close(model('restart-main').totalCostUsd,8);
   // Rows that hold one turn each match their own usage as they stand, and count in
   // full even when a turn is larger than the one before. A side model's tokens are in
   // modelUsage only and do not change that.
   before=cost();
   const perTurn=claude('Per-turn rows');
   store.addMessage(perTurn,turn(1,{'turn-main':[100,10,1,1000]},[100,10,1000]));
   store.addMessage(perTurn,turn(4,{'turn-main':[400,40,3.9,5000],'turn-side':[30,3,.1]},[400,40,5000]));
   store.addMessage(perTurn,turn(2,{'turn-main':[200,20,2,2000]},[200,20,2000]));
   store.addMessage(perTurn,turn(2.5,{'turn-main':[250,25,2.5,2500]},[250,25,2500]));
   close(cost()-before,9.5,'per-turn rows add up');
   assert.equal(model('turn-main').inputTokens,950);assert.equal(model('turn-main').cacheReadTokens,10500);
   // A session that began before the range counts only what the range added.
   before=cost();const beforeWeek=cost(7);
   const ranged=claude('Across the range start');
   store.addMessage(ranged,turn(10,{'range-main':[1000,100,10]},[1000,100],{createdAt:dayAgo(10)}));
   store.addMessage(ranged,turn(12,{'range-main':[1200,120,12]},[200,20]));
   store.addMessage(ranged,turn(15,{'range-main':[1500,150,15]},[300,30]));
   close(cost(7)-beforeWeek,5,'the range counts what was added inside it');
   assert.equal(model('range-main',7).inputTokens,500);close(model('range-main',7).totalCostUsd,5);
   close(cost()-before,15);assert.equal(model('range-main').inputTokens,1500);
   // A copied result holds another task's totals: it is not counted and is no base, in or before the range.
   before=cost();const copyWeek=cost(7);
   const copied=claude('Copied history');
   store.addMessage(copied,turn(1,{'copy-main':[100,10,1]},[100,10],{createdAt:dayAgo(10),copiedFromSessionId:running}));
   store.addMessage(copied,turn(3,{'copy-main':[300,30,3]},[200,20]));
   close(cost(7)-copyWeek,3,'a copy before the range is no base');
   store.addMessage(copied,turn(4,{'copy-main':[400,40,4]},[100,10],{copiedFromSessionId:running}));
   store.addMessage(copied,turn(5,{'copy-main':[500,50,5]},[200,20]));
   close(cost()-before,5,'a copy in the range is no base either');
   assert.equal(model('copy-main').inputTokens,500);
   // Days and models add up to the total.
   for(const days of [7,365]){
    const report=store.getAgentUsageReport('claude',days);
    close(report.daily.reduce((sum,day)=>sum+Object.values(day.byModelCostUsd).reduce((a,b)=>a+b,0),0),report.totals.totalCostUsd,'daily costs');
    close(report.models.reduce((sum,m)=>sum+m.totalCostUsd,0),report.totals.totalCostUsd,'model costs');
   }
   // Totals that carry on have grown by at least the turn's own usage in every counter. Here every
   // total is above the one before, but output grew by 160 where the turn itself wrote 200: a new start
   // whose totals happen to be higher, counted in full. (By distance alone it reads as carrying on.)
   before=cost();
   const higher=claude('A new start above the old totals');
   store.addMessage(higher,turn(1,{'higher-main':[1000,100,1]},[1000,100]));
   store.addMessage(higher,turn(1.5,{'higher-main':[1100,260,1.5,50000]},[60,200,30000]));
   close(cost()-before,2.5,'a counter that grew by less than the turn is a new start');
   assert.equal(model('higher-main').outputTokens,360);
   // /cost adds a task up the same way: running totals by what each turn added, a new start in full,
   // copies left out, a subagent's result left out (the totals already hold it), and other agents'
   // results as the cost of their own turn.
   const taskCost=(id,provider='claude')=>store.sumUsageCostUsd(provider,store.getSessionHistory(id));
   close(taskCost(running),6,'/cost: running totals');close(taskCost(restarted),8,'/cost: restart');
   close(taskCost(perTurn),9.5,'/cost: per-turn rows');close(taskCost(ranged),15,'/cost: whole task, whatever the range');
   close(taskCost(copied),5,'/cost: copies are not this task\'s spend');close(taskCost(higher),2.5,'/cost: new start above the old totals');
   close(taskCost(native.id),12.34,'/cost: a row without totals is its own turn');
   close(taskCost(running,'kimi'),1+3+.2+6+6,'/cost: another agent\'s results are per turn');
   // The week still counts the task that began before it from its base (5), next to the tasks that began in it.
   close(cost(7)-beforeWeek,5+5+2.5,'only the task with earlier results gets a base');
   close(cost(),12.34+6+8+9.5+15+5+2.5);
   // Cost by type follows the same turns: it adds up to the total, and tokens are counted once.
   const split=store.getAgentUsageReport('claude',365);close(typed(split),split.totals.totalCostUsd,'cost by type');
   assert.equal(split.costByType.outputTokens,split.models.reduce((sum,m)=>sum+m.outputTokens,0));
  }
  // Codex's adapter emits a placeholder zero, not a reported bill.
  store.addMessage(session.id,{type:'result',subtype:'success',duration_ms:1,total_cost_usd:0,usage:{input_tokens:0,output_tokens:0}});
  assert(Math.abs(store.getCodexUsageReport(365).totals.totalCostUsd-.305)<1e-10);
  const clock=Date.now();
  reportFor([['future-unpriced-model',100000,30000,2000,-1/86400,10000],['gpt-6-astra',100000,30000,2000,-2/86400,10000]]);
  store.addMessage(session.id,{type:'result',subtype:'success',createdAt:clock+1250,duration_ms:1,total_cost_usd:999,
    costSource:'reported',sourceProvider:'claude',parentToolUseId:'delegated',usage:{input_tokens:1,output_tokens:1}});
  store.addMessage(session.id,{type:'result',subtype:'success',createdAt:clock+1500,duration_ms:1,total_cost_usd:42,costSource:'reported',usage:{input_tokens:100000,output_tokens:2000}});
  const combined=store.getCodexUsageReport(365);
  assert(Math.abs(combined.totals.totalCostUsd-42.855)<1e-10,'reported first turn replaces its estimate; next turn uses API fallback');
  assert(Math.abs(typed(combined)-42.855)<1e-10);assert(Math.abs(combined.costByType.unsplitCostUsd-42)<1e-10,'a reported amount for a model without rates stays unsplit');
  assert.equal(combined.costBasis,'reported-and-api');assert.equal(combined.costMode,'estimated');assert.equal(combined.costCoverage.unpricedTokens,0);
  store.addMessage(session.id,{type:'result',subtype:'success',createdAt:clock+2500,duration_ms:1,total_cost_usd:0,costSource:'reported',usage:{input_tokens:100000,output_tokens:2000}});
  const nativeOnly=store.getCodexUsageReport(365);
  assert.equal(nativeOnly.totals.totalCostUsd,42,'explicitly reported zero overrides the fallback');assert.equal(nativeOnly.costMode,'actual');assert.equal(nativeOnly.costBasis,undefined);
  // Other runners must share the same priority rules, including a returned free zero.
  const near=(actual,expected)=>assert(Math.abs(actual-expected)<1e-9,actual+' != '+expected);
  const result=(extra={})=>({type:'result',subtype:'success',duration_ms:1,total_cost_usd:0,
    usage:{input_tokens:1000,output_tokens:100},...extra});
  const costTestSessions={};
  for(const provider of ['kimi','grok','qoder','pi','bubble']){
    const s=store.createSession({provider,model:'gpt-5.5',cwd:temp,title:provider+' cost priority'});costTestSessions[provider]=s.id;
    store.addMessage(s.id,result({total_cost_usd:9,costSource:'reported'}));
    store.addMessage(s.id,result({costSource:'reported'}));
    let r=store.getAgentUsageReport(provider,365);near(r.totals.totalCostUsd,9);assert.equal(r.costMode,'actual');
    store.addMessage(s.id,result({costSource:'unavailable'}));
    r=store.getAgentUsageReport(provider,365);near(r.totals.totalCostUsd,9.008);assert.equal(r.costMode,'estimated');
    store.addMessage(s.id,result({costSource:'unavailable',model:'unpriced-model'}));
    r=store.getAgentUsageReport(provider,365);near(r.totals.totalCostUsd,9.008);assert.equal(r.costMode,'partial');
    assert(r.note.includes('unpriced-model'));
    store.addMessage(s.id,result({total_cost_usd:999,costSource:'reported',sourceProvider:'claude',parentToolUseId:'delegation'}));
    near(store.getAgentUsageReport(provider,365).totals.totalCostUsd,9.008);
  }
  // Real adapter folds: one reported step, one missing step, one returned free step.
  const {emptyCostDetails}=require(path.join(root,'dist-electron/electron/libs/agent-cost.js'));
  const {PiSdkAdapter}=require(path.join(root,'dist-electron/electron/libs/provider/pi-sdk-adapter.js'));
  const {BubbleSdkAdapter}=require(path.join(root,'dist-electron/electron/libs/provider/bubble-sdk-adapter.js'));
  for(const provider of ['pi','bubble']){
    const adapter=provider==='pi'?new PiSdkAdapter():new BubbleSdkAdapter();const emitted=[];
    adapter.events.on('event',e=>{if(e.type==='message'&&e.message.type==='result')emitted.push(e.message)});
    const s={threadId:'cost-fold',model:'gpt-5.5',usage:{input_tokens:0,output_tokens:0},
      costDetails:emptyCostDetails(),session:{model:{provider:'openai',id:'gpt-5.5'}},
      ingestedUsageKeys:new Set(),currentAssistant:null,durationStartMs:Date.now()};
    for(const [i,usd] of [3,undefined,0].entries()){
      if(provider==='pi')adapter.ingestUsage(s,{role:'assistant',model:'gpt-5.5',timestamp:i+1,
        usage:{input:1000,output:100,...(usd===undefined?{}:{cost:{total:usd}})}});
      else adapter.handleBubbleEvent(s,{type:'turn_end',usage:{promptTokens:1000,completionTokens:100},
        ...(usd===undefined?{}:{cost:{currency:'USD',cost:usd}})});
    }
    adapter.emitResult(s);assert.equal(emitted.length,1);near(emitted[0].total_cost_usd,3.008);
    assert.equal(emitted[0].costDetails.reportedCount,2);assert.equal(emitted[0].costDetails.estimatedCount,1);
    const stored=store.createSession({provider,model:'gpt-5.5',cwd:temp,title:'Adapter persistence'});
    store.addMessage(stored.id,emitted[0]);near(store.getAgentUsageReport(provider,365).totals.totalCostUsd,12.016);
  }
  // OpenCode's native database: explicit cost 0 is free; an absent key needs fallback.
  const ocDir=path.join(temp,'home','.local','share','opencode');fs.mkdirSync(ocDir,{recursive:true});
  const oc=new Database(path.join(ocDir,'opencode.db'));
  oc.exec('CREATE TABLE message(session_id TEXT,time_created INTEGER,data TEXT)');
  const os=store.createSession({provider:'opencode',model:'gpt-5.5',cwd:temp,title:'Native cost presence'});
  store.updateOpencodeSessionId(os.id,'oc-cost');
  for(const cost of [0,undefined,7])oc.prepare('INSERT INTO message VALUES(?,?,?)').run('oc-cost',Date.now(),JSON.stringify({
    role:'assistant',modelID:'gpt-5.5',tokens:{input:1000,output:100},...(cost===undefined?{}:{cost})}));
  const or=store.getAgentUsageReport('opencode',365);near(or.totals.totalCostUsd,7.008);assert.equal(or.costMode,'estimated');oc.close();
  near(typed(or),7.008);near(or.costByType.inputCostUsd,7.008*5000/8000);assert.deepEqual(typeTokens(or),[3000,0,0,300]);
  store.close();store.initialize();near(store.getAgentUsageReport('bubble',365).totals.totalCostUsd,12.016);
  // DeepSeek's historical double-fold repair and request-time estimates stay intact.
  const {estimateDeepseekUsageCost,DEEPSEEK_COST_ACCOUNTING}=require(path.join(root,'dist-electron/electron/libs/deepseek-pricing.js'));
  const ds=store.createSession({provider:'deepseek',model:'deepseek-v4-flash',cwd:temp,title:'Historical pricing repair'});
  const at=Date.now();
  store.addMessage(ds.id,result({createdAt:at,usage:{input_tokens:200,output_tokens:40,cache_read_input_tokens:10}}));
  const expected=estimateDeepseekUsageCost('deepseek-v4-flash',{inputTokens:100,outputTokens:20,cacheReadTokens:5},at);
  near(store.getAgentUsageReport('deepseek',365).totals.totalCostUsd,expected);
  assert.equal(store.getAgentUsageReport('deepseek',365).costMode,'estimated');
  store.addMessage(ds.id,result({usageAccounting:'deepseek-step-last-wins-v1',total_cost_usd:.003,
    costAccounting:DEEPSEEK_COST_ACCOUNTING,costEstimate:{usd:.003}}));
  near(store.getDeepseekSessionCost(ds.id).usd,expected+.003);
  store.addMessage(ds.id,result({costSource:'reported',total_cost_usd:4}));
  near(store.getDeepseekSessionCost(ds.id).usd,expected+.003+4);
  store.addMessage(ds.id,result({model:'unknown-deepseek',usageAccounting:'deepseek-step-last-wins-v1'}));
  assert.equal(store.getAgentUsageReport('deepseek',365).costMode,'partial');
  near(store.getAgentUsageReport('deepseek',365).totals.totalCostUsd,expected+.003+4);
  store.deleteSession(costTestSessions.kimi);
  const kimi=store.createSession({provider:'kimi',model:'kimi-code/k3',cwd:temp,title:'Kimi subscription API equivalent'});
  for(const model of ['kimi-code/k3','kimi-for-coding/k3','kimi-code/kimi-for-coding','kimi-for-coding/kimi-for-coding-highspeed']){
    store.addMessage(kimi.id,result({model,costSource:'unavailable',usage:{input_tokens:100000,output_tokens:1000,cache_read_input_tokens:50000,cache_creation_input_tokens:10000}}));
  }
  store.addMessage(kimi.id,result({model:'moonshot-cn/kimi-k2.7-code-highspeed',usage:{input_tokens:0,output_tokens:0}}));
  const kimiReport=store.getAgentUsageReport('kimi',365);assert.equal(kimiReport.costMode,'estimated');near(kimiReport.totals.totalCostUsd,1.316);
  store.close();store.initialize();near(store.getAgentUsageReport('kimi',365).totals.totalCostUsd,1.316);
  // MiniMax Code records its select value; a row is the model, priced at MiniMax list rates.
  const minimax=store.createSession({provider:'minimax',model:'m:minimax:MiniMax-M3.1-Flash:v:thinking',cwd:temp,title:'MiniMax estimate'});
  for(const model of ['m:minimax:MiniMax-M3.1-Flash:v:thinking','m:minimax:MiniMax-M3.1-Flash:v:thinking','m:minimax:MiniMax-M3:v:'])
    store.addMessage(minimax.id,result({model,costSource:'unavailable',usage:{input_tokens:21937,output_tokens:179,cache_read_input_tokens:66048,cache_creation_input_tokens:0}}));
  // A stopped batch's incurred usage (usage_unreported) is stored as an accounting-only usage_record.
  const usageRecord={type:'usage_record',uuid:'minimax-usage-qa',duration_ms:5,model:'m:minimax:MiniMax-M3.1-Flash:v:thinking',costSource:'estimated',total_cost_usd:(170*.15)/1e6,
    costDetails:{reportedUsd:0,estimatedUsd:(170*.15)/1e6,reportedCount:0,estimatedCount:2,unpricedCount:0},usage:{input_tokens:170,output_tokens:0,cache_read_input_tokens:0,cache_creation_input_tokens:0}};
  assert.equal(store.addUsageRecord('missing-session',usageRecord),false,'a deleted session gets no record');
  assert.equal(store.addUsageRecord(minimax.id,result()),false,'only usage records are stored this way');
  assert.equal(store.addUsageRecord(minimax.id,usageRecord),true);
  const minimaxHistory=store.getSessionHistory(minimax.id);
  assert(!minimaxHistory.some(m=>m.type==='usage_record'),'not part of the transcript or of what agents read');
  assert.equal(minimaxHistory.filter(m=>m.type==='result').length,3,'no extra turn result');
  store.replaceSessionHistory(minimax.id,minimaxHistory);
  assert.equal(store.getSessionUsageRecords(minimax.id).length,1,'a history rewrite keeps the incurred usage');
  const minimaxReport=store.getAgentUsageReport('minimax',365);
  assert.deepEqual(minimaxReport.models.map(m=>m.model).sort(),['MiniMax-M3','MiniMax-M3.1-Flash'],'select values collapse to model names');
  assert.equal(minimaxReport.costMode,'estimated');
  near(minimaxReport.totals.totalCostUsd,(2*(21937*.15+66048*.015+179*.6)+(21937*.3+66048*.06+179*1.2)+170*.15)/1e6);
  assert.equal(minimaxReport.models.find(m=>m.model==='MiniMax-M3.1-Flash').inputTokens,2*21937+170,'the stopped usage row counts toward its model');
  // Devin's model ids are its own catalog: a Claude name is the model picked, not an SDK alias.
  const devin=store.createSession({provider:'devin',model:'claude-opus-5-5-medium',cwd:temp,title:'Devin on Opus'});
  store.addMessage(devin.id,result({model:'claude-opus-5-5-medium',costSource:'unavailable',usage:{input_tokens:1000,output_tokens:10}}));
  store.addMessage(devin.id,result({model:'swe-2-high',costSource:'unavailable',usage:{input_tokens:500,output_tokens:5}}));
  store.addMessage(devin.id,result({model:'claude-opus-5-5-medium',modelLabel:'Claude Opus 5.5',thoughtLevel:'high',thoughtLevelLabel:'High',costSource:'unavailable',usage:{input_tokens:2000,output_tokens:20}}));
  store.addMessage(devin.id,result({model:'claude-opus-5-5-medium',modelLabel:'Claude Opus 5.5',thoughtLevel:'xhigh',thoughtLevelLabel:'XHigh',costSource:'unavailable',usage:{input_tokens:300,output_tokens:3}}));
  // "max" ends a model name, not a level suffix: the level is appended.
  store.addMessage(devin.id,result({model:'gpt-5.1-codex-max',thoughtLevel:'xhigh',costSource:'unavailable',usage:{input_tokens:40,output_tokens:1}}));
  // A model without thinking control keeps its id, not its catalog name.
  store.addMessage(devin.id,result({model:'swe-2-medium',modelLabel:'SWE-2 Medium',costSource:'unavailable',usage:{input_tokens:20,output_tokens:1}}));
  // Malformed stored fields neither throw nor leak into the label.
  store.addMessage(devin.id,result({model:'swe-2-medium',modelLabel:42,thoughtLevel:' Low ',thoughtLevelLabel:{},costSource:'unavailable',usage:{input_tokens:5,output_tokens:0}}));
  const devinModels=store.getAgentUsageReport('devin',365).models;
  assert.deepEqual(devinModels.map(m=>m.model).sort(),['claude-opus-5-5-high','claude-opus-5-5-medium','claude-opus-5-5-xhigh','gpt-5.1-codex-max-xhigh','swe-2-high','swe-2-low','swe-2-medium'],'Devin rows keep their Claude id and split by recorded thinking level');
  assert.equal(devinModels.find(m=>m.model==='claude-opus-5-5-high').inputTokens,2000);
  // Devin bills in messages, but its tokens are priced as the API model behind the id: Opus 5.5 at $4 in and
  // $20 out, whatever the thinking level. Its own models and ids with no listed rates stay unpriced.
  const devinCost=name=>store.getAgentUsageReport('devin',365).models.find(m=>m.model===name).totalCostUsd;
  near(devinCost('claude-opus-5-5-medium'),(1000*4+10*20)/1e6);near(devinCost('claude-opus-5-5-high'),(2000*4+20*20)/1e6);
  assert.equal(devinCost('swe-2-high'),0);assert.equal(devinCost('gpt-5.1-codex-max-xhigh'),0);
  assert.equal(store.getAgentUsageReport('devin',365).costMode,'partial');
  // Devin's input count includes its cache reads, and its ids write a version's dot as a dash.
  const devinCached=store.createSession({provider:'devin',model:'gpt-6-1-sol-medium',cwd:temp,title:'Devin cached'});
  store.addMessage(devinCached.id,result({model:'gpt-6-1-sol-medium',costSource:'unavailable',usage:{input_tokens:10,output_tokens:1,cache_read_input_tokens:8}}));
  near(devinCost('gpt-6-1-sol-medium'),(2*2+8*.1+1*10)/1e6);
  {const split=store.getAgentUsageReport('devin',365).costByType;near(typed({costByType:split}),store.getAgentUsageReport('devin',365).totals.totalCostUsd);
   assert.equal(split.cacheReadTokens,8);assert.equal(split.inputTokens,1000+500+2000+300+40+20+5+2,'uncached input, cache reads taken out');}
  // A row without a model id stays under the provider label, undecorated.
  const devinBare=store.createSession({provider:'devin',cwd:temp,title:'Devin without a model'});
  store.addMessage(devinBare.id,result({thoughtLevel:'high',costSource:'unavailable',usage:{input_tokens:7,output_tokens:0}}));
  assert(store.getAgentUsageReport('devin',365).models.some(m=>m.model==='Devin'),'no "Devin-high"');
  // Pricing uses the model id, not the label: a level does not change a row's price or coverage.
  const devinPriced=store.createSession({provider:'devin',model:'claude-opus-4-7',cwd:temp,title:'Devin priced'});
  const pricedUsage={input_tokens:1000000,output_tokens:10000};
  const before=store.getAgentUsageReport('devin',365);
  store.addMessage(devinPriced.id,result({model:'claude-opus-4-7',usage:pricedUsage}));
  const plain=store.getAgentUsageReport('devin',365);
  store.addMessage(devinPriced.id,result({model:'claude-opus-4-7',modelLabel:'Claude Opus 4.7',thoughtLevel:'high',usage:pricedUsage}));
  const leveled=store.getAgentUsageReport('devin',365);
  assert(plain.totals.totalCostUsd>before.totals.totalCostUsd,'the Devin id is priced');
  near(leveled.totals.totalCostUsd-plain.totals.totalCostUsd,plain.totals.totalCostUsd-before.totals.totalCostUsd);
  assert.equal(leveled.costMode,plain.costMode,'the level does not change cost coverage');
  // Devin bills in agent messages (quota plans) and credits (credit plans), per model and day.
  assert.deepEqual(leveled.billing,{agentMessages:0,credits:0},'rows recorded before billing count as nothing billed');
  const devinBilled=store.createSession({provider:'devin',model:'swe-2-high',cwd:temp,title:'Devin billed'});
  store.addMessage(devinBilled.id,result({model:'swe-2-high',costSource:'unavailable',devinBilling:{agentMessages:3,credits:0},usage:{input_tokens:10,output_tokens:1}}));
  store.addMessage(devinBilled.id,result({model:'swe-2-high',costSource:'unavailable',devinBilling:{agentMessages:2,credits:0},usage:{input_tokens:10,output_tokens:1}}));
  store.addMessage(devinBilled.id,result({model:'claude-opus-5-5-medium',thoughtLevel:'high',costSource:'unavailable',devinBilling:{agentMessages:1,credits:1.25},usage:{input_tokens:10,output_tokens:1}}));
  store.addMessage(devinBilled.id,result({model:'swe-2-high',costSource:'unavailable',devinBilling:{agentMessages:'x',credits:null},usage:{input_tokens:1,output_tokens:0}}));
  // A turn that failed after billing: messages, no tokens.
  store.addMessage(devinBilled.id,result({model:'adaptive',subtype:'error',costSource:'unavailable',devinBilling:{agentMessages:1,credits:0},usage:{input_tokens:0,output_tokens:0}}));
  const devinReport=store.getAgentUsageReport('devin',365);
  assert.deepEqual(devinReport.billing,{agentMessages:7,credits:1.25},'billing totals add up; malformed values count as zero');
  assert.equal(devinReport.models.find(m=>m.model==='swe-2-high').agentMessages,5);
  assert.equal(devinReport.models.find(m=>m.model==='claude-opus-5-5-high').credits,1.25,'billing goes under the leveled model label');
  assert.equal(devinReport.models.find(m=>m.model==='adaptive').agentMessages,1,'a zero-token billed turn still counts');
  const devinToday=devinReport.daily.at(-1);
  assert.deepEqual(devinToday.byModelAgentMessages,{'swe-2-high':5,'claude-opus-5-5-high':1,adaptive:1});
  assert.deepEqual(devinToday.byModelCredits,{'swe-2-high':0,'claude-opus-5-5-high':1.25,adaptive:0});
  assert.equal(store.getAgentUsageReport('minimax',365).billing,undefined,'other agents carry no Devin billing');
  // A Devin result holds only its turn's last request. The turn is counted by the usage updates Devin sent
  // while it ran: every request once (an update comes twice), each priced on its own.
  {
   const report=()=>store.getAgentUsageReport('devin',365);
   const update=(task,input,cached,output,write,extra={})=>({type:'system',subtype:'token_usage',uuid:'devin-usage-'+Math.random(),session_id:task.id,provider:'devin',requestUsage:true,
     usage:{inputTokens:input,cachedInputTokens:cached,outputTokens:output,reasoningOutputTokens:0,totalTokens:input+output,contextWindow:1000000,...(write?{cacheWriteInputTokens:write}:{})},...extra});
   // An update as stored before it said whether a request was behind it.
   const unmarked=(...args)=>{const message=update(...args);delete message.requestUsage;return message};
   const devinTask=(title,model='claude-opus-5-5-medium')=>store.createSession({provider:'devin',model,cwd:temp,title});
   const done=(input,output,cached,extra={})=>result({costSource:'unavailable',usage:{input_tokens:input,output_tokens:output,...(cached?{cache_read_input_tokens:cached}:{})},...extra});
   const opus=(input,cached,output,write=0)=>((input-cached-write)*4+cached*.2+write*5+output*20)/1e6;
   const sol=(input,cached,output)=>((input-cached)*2+cached*.1+output*10)/1e6;
   const tokens=()=>{const r=report();return [r.totals.inputTokens,r.totals.outputTokens,r.totals.cacheReadTokens,r.totals.totalCostUsd,r.totals.sessionCount]};
   const grew=(before,expected,what)=>{const now=tokens();assert.deepEqual(now.slice(0,3).map((v,i)=>v-before[i]),expected.slice(0,3),what);near(now[3]-before[3],expected[3]);return now};
   const requests=devinTask('Devin requests');
   let seen=tokens();
   store.addMessage(requests.id,update(requests,1000,0,10));store.addMessage(requests.id,update(requests,1000,0,10));
   store.addMessage(requests.id,update(requests,3000,2000,20));
   store.addMessage(requests.id,done(3000,20,2000));
   seen=grew(seen,[4000,30,2000,opus(1000,0,10)+opus(3000,2000,20)],'both requests of the turn, not just the last');
   // A request past a long-context boundary pays that rate itself; the turn's other request does not.
   const long=devinTask('Devin long request','gpt-6-1-sol-medium');
   store.addMessage(long.id,update(long,300000,250000,100));store.addMessage(long.id,update(long,1000,0,10));
   store.addMessage(long.id,done(1000,10));
   seen=grew(seen,[301000,110,250000,((50000*2+250000*.1)*2+100*10*1.5+1000*2+10*10)/1e6],'each request at its own tier');
   // Cache writes, when Devin reports them, are priced as writes (the 5-minute rate), not as plain input.
   store.addMessage(requests.id,update(requests,5000,3000,10,1000));
   store.addMessage(requests.id,done(5000,10,3000));
   seen=grew(seen,[5000,10,3000,opus(5000,3000,10,1000)],'a cache write');
   // Requests after the last result (a turn still running) are counted too, under the task's model.
   store.addMessage(requests.id,update(requests,2000,0,5));
   seen=grew(seen,[2000,5,0,opus(2000,0,5)],'a turn without a result yet');
   // A result from before requests were kept stands on its own, and the task's later turns go by their requests.
   const old=devinTask('Devin before updates','gpt-6-1-sol-medium');
   store.addMessage(old.id,done(100,10));
   seen=grew(seen,[100,10,0,sol(100,0,10)],'a result without any request before it stands on its own');
   store.addMessage(old.id,update(old,400,0,4));store.addMessage(old.id,done(400,4));
   seen=grew(seen,[400,4,0,sol(400,0,4)],'the next turn by its request');
   // Where a task's requests are known, a result with none of its own adds nothing: what it reports is counted already.
   store.addMessage(long.id,done(1000,10));
   seen=grew(seen,[0,0,0,0],'a result is not counted on top of the requests');

   // What is a request, and what is not. Devin sends each update twice; a session loaded again starts with the
   // reading it had, which is no request. A request whose counts equal the last one's is still a request.
   const turns=devinTask('Devin repeated counts');
   store.addMessage(turns.id,update(turns,1000,0,10));store.addMessage(turns.id,done(1000,10));
   seen=grew(seen,[1000,10,0,opus(1000,0,10)],'the first turn');
   store.addMessage(turns.id,update(turns,1000,0,10,0,{requestUsage:false}));
   store.addMessage(turns.id,update(turns,1000,0,10));store.addMessage(turns.id,update(turns,1000,0,10));
   store.addMessage(turns.id,update(turns,2000,0,20));store.addMessage(turns.id,done(2000,20));
   seen=grew(seen,[3000,30,0,opus(1000,0,10)+opus(2000,0,20)],'a request with the counts of the turn before is counted; the restored reading and the second copy are not');
   const paced=devinTask('Devin equal requests in a turn');const pacedAt=Date.now()-60000;
   store.addMessage(paced.id,update(paced,500,0,5,0,{createdAt:pacedAt}));store.addMessage(paced.id,update(paced,500,0,5,0,{createdAt:pacedAt+3}));
   store.addMessage(paced.id,update(paced,500,0,5,0,{createdAt:pacedAt+5000}));
   store.addMessage(paced.id,done(500,5,0,{createdAt:pacedAt+6000}));
   seen=grew(seen,[1000,10,0,opus(500,0,5)*2],'two requests of one turn with the same counts, seconds apart, are two');
   // Updates stored before they were marked: the first after a turn that repeats its last request is the restored reading.
   const unmarkedTask=devinTask('Devin unmarked updates');
   store.addMessage(unmarkedTask.id,unmarked(unmarkedTask,1000,0,10));store.addMessage(unmarkedTask.id,unmarked(unmarkedTask,1000,0,10));
   store.addMessage(unmarkedTask.id,done(1000,10));
   seen=grew(seen,[1000,10,0,opus(1000,0,10)],'an unmarked update sent twice');
   store.addMessage(unmarkedTask.id,unmarked(unmarkedTask,1000,0,10));
   store.addMessage(unmarkedTask.id,unmarked(unmarkedTask,1500,1000,15));store.addMessage(unmarkedTask.id,done(1500,15,1000));
   seen=grew(seen,[1500,15,1000,opus(1500,1000,15)],'an unmarked reading restored on load');

   // History copied into a task (a fork, a handoff) brings its updates along. Their requests were made in the
   // task they came from, by the agent that ran there: the copy counts only its own.
   const origin=devinTask('Devin original');
   store.addMessage(origin.id,update(origin,6000,0,60));store.addMessage(origin.id,done(6000,60));
   seen=grew(seen,[6000,60,0,opus(6000,0,60)],'the original turn');
   const copy=devinTask('Devin copy');store.copySessionHistory(origin.id,copy.id);
   seen=grew(seen,[0,0,0,0],'copied history adds nothing');
   store.addMessage(copy.id,update(copy,7000,6000,70));store.addMessage(copy.id,done(7000,70,6000));
   seen=grew(seen,[7000,70,6000,opus(7000,6000,70)],'the copy counts its own turn only');
   const other=store.createSession({provider:'codex',model:'gpt-5.5',cwd:temp,title:'Handed to Devin'});
   store.addMessage(other.id,{type:'system',subtype:'token_usage',uuid:'codex-usage-'+Math.random(),session_id:other.id,provider:'codex',
     usage:{inputTokens:8000,cachedInputTokens:0,outputTokens:80,reasoningOutputTokens:0,totalTokens:8080,contextWindow:400000}});
   const handed=devinTask('Devin after a handoff');store.copySessionHistory(other.id,handed.id);
   store.addMessage(handed.id,update(handed,2000,0,20));store.addMessage(handed.id,done(2000,20));
   seen=grew(seen,[2000,20,0,opus(2000,0,20)],'another agent\'s history is not Devin\'s usage');

   // Devin's own session database, when it is there, has every request with its model and its cache writes.
   // It is used for a task in place of the updates, each request once (it sits on more than one row).
   const ownDir=path.join(temp,'home','.local','share','devin','cli');fs.mkdirSync(ownDir,{recursive:true});
   const own=new Database(path.join(ownDir,'sessions.db'));
   own.exec('CREATE TABLE message_nodes(row_id INTEGER PRIMARY KEY AUTOINCREMENT,session_id TEXT NOT NULL,node_id INTEGER NOT NULL,parent_node_id INTEGER,chat_message TEXT NOT NULL,created_at INTEGER NOT NULL,metadata TEXT)');
   own.exec('CREATE INDEX idx_message_nodes_session ON message_nodes(session_id)');
   let node=0;
   const nowSecond=()=>Math.floor(Date.now()/1000);
   const record=(session,requestId,model,metrics,role='assistant',second=nowSecond()-5)=>own.prepare('INSERT INTO message_nodes(session_id,node_id,chat_message,created_at) VALUES(?,?,?,?)')
     .run(session,++node,JSON.stringify({role,content:'',metadata:{request_id:requestId,generation_model:model,metrics}}),second);
   const plain=(input,output)=>({input_tokens:input,cache_read_tokens:null,cache_creation_tokens:null,output_tokens:output});
   // The report is built again when the task's history gains usage; Devin's database changing does not tell it.
   const refresh=task=>store.addMessage(task.id,update(task,1,0,1,0,{requestUsage:false}));
   const modelRow=name=>report().models.find(m=>m.model===name)??{inputTokens:0,outputTokens:0,totalCostUsd:0,agentMessages:0};
   const recorded=devinTask('Devin own records');
   const rowsBefore=['claude-opus-5-5-high','gpt-6-1-sol-medium','compactor'].map(modelRow);
   store.updateDevinSessionId(recorded.id,'devin-own-1');
   store.addMessage(recorded.id,update(recorded,5000,3000,10));store.addMessage(recorded.id,update(recorded,700,0,7));
   const first={input_tokens:1000,cache_read_tokens:3000,cache_creation_tokens:1000,output_tokens:10};
   record('devin-own-1','req-1','claude-opus-5-5-high',first);record('devin-own-1','req-1','claude-opus-5-5-high',first);
   record('devin-own-1','req-2','gpt-6-1-sol-medium',plain(700,7));
   // A call of Devin's own (compacting the context) is in its records and not in the updates: its tokens count, without a price.
   record('devin-own-1','req-3','compactor',plain(50,5));
   record('devin-own-1','req-4','claude-opus-5-5-high',{input_tokens:9,output_tokens:9},'user');
   // A task whose records are short of its updates (another machine's session, rows Devin removed) keeps the updates.
   const partial=devinTask('Devin partly recorded');
   record('devin-own-2','req-9','claude-opus-5-5-high',plain(1,1));
   store.addMessage(recorded.id,done(700,7,0,{model:'claude-opus-5-5-medium',devinBilling:{agentMessages:2,credits:0}}));
   seen=grew(seen,[5000+700+50,10+7+5,3000,opus(5000,3000,10,1000)+sol(700,0,7)],'three recorded requests, each by its own model, the cache write as a write');
   assert.equal(report().costByType.cacheWriteTokens,1000+1000,'the write is counted as one (with the reported write above)');
   // Each request is under the model that answered it, not under the one the turn's result names.
   {const [opusRow,solRow,compactor]=['claude-opus-5-5-high','gpt-6-1-sol-medium','compactor'].map(modelRow);
    assert.deepEqual([opusRow.inputTokens-rowsBefore[0].inputTokens,solRow.inputTokens-rowsBefore[1].inputTokens,compactor.inputTokens],[5000,700,50]);
    assert.deepEqual([opusRow.outputTokens-rowsBefore[0].outputTokens,solRow.outputTokens-rowsBefore[1].outputTokens,compactor.outputTokens],[10,7,5]);
    near(opusRow.totalCostUsd-rowsBefore[0].totalCostUsd,opus(5000,3000,10,1000));near(solRow.totalCostUsd-rowsBefore[1].totalCostUsd,sol(700,0,7));
    assert.equal(compactor.totalCostUsd,0);assert(/excluded: .*\bcompactor\b/.test(report().note),'a model without a price is named as such');
    assert.equal(report().daily.at(-1).byModel.compactor,55,'and has its own share of the day');
    // The turn's messages are one amount: under the model that used most of it.
    assert.equal((opusRow.agentMessages||0)-(rowsBefore[0].agentMessages||0),2);assert(!compactor.agentMessages&&!((solRow.agentMessages||0)-(rowsBefore[1].agentMessages||0)));}
   store.updateDevinSessionId(partial.id,'devin-own-2');
   store.addMessage(partial.id,update(partial,1000,0,10));store.addMessage(partial.id,update(partial,2000,0,20));
   store.addMessage(partial.id,done(2000,20));
   seen=grew(seen,[3000,30,0,opus(1000,0,10)+opus(2000,0,20)],'updates stand where the records fall short');
   // Holding as many requests, or more, does not make the records whole: a request of the task that is missing
   // from them is still missing when calls of Devin's own make up the number. The updates stand then too.
   for(const extra of [1,2]){
    const short=devinTask('Devin records short by one, '+extra+' of its own');const id='devin-own-short-'+extra;
    record(id,'k-1','claude-opus-5-5-high',plain(1000,10));
    for(let call=0;call<extra;call++)record(id,'k-c'+call,'compactor',plain(50,5));
    store.updateDevinSessionId(short.id,id);
    store.addMessage(short.id,update(short,1000,0,10));store.addMessage(short.id,update(short,2000,0,20));
    store.addMessage(short.id,done(2000,20));
    seen=grew(seen,[3000,30,0,opus(1000,0,10)+opus(2000,0,20)],'a missing request is not made up for by '+extra+' other record(s)');
   }
   // Only what a session gained since the last read is read: a later copy of a request already counted is not
   // a request, and rows read before are not read again. A session that lost rows is read from the start.
   record('devin-own-1','req-1','claude-opus-5-5-high',first,'assistant',nowSecond());record('devin-own-1','req-5','claude-opus-5-5-high',plain(100,1),'assistant',nowSecond());
   store.addMessage(recorded.id,update(recorded,100,0,1));
   seen=grew(seen,[100,1,0,opus(100,0,1)],'the new request only');
   own.prepare("UPDATE message_nodes SET chat_message=json_set(chat_message,'$.metadata.metrics.output_tokens',105) WHERE session_id='devin-own-1' AND json_extract(chat_message,'$.metadata.request_id')='req-3'").run();
   record('devin-own-1','req-6','claude-opus-5-5-high',plain(200,2),'assistant',nowSecond());store.addMessage(recorded.id,update(recorded,200,0,2));
   seen=grew(seen,[200,2,0,opus(200,0,2)],'rows read before are not read again');
   own.prepare("DELETE FROM message_nodes WHERE session_id='devin-own-1' AND json_extract(chat_message,'$.role')='user'").run();refresh(recorded);
   seen=grew(seen,[0,100,0,0],'a session that lost rows is read again');
   // What was read is kept in Aegis's own database, so the next run does not read Devin's sessions from the
   // start: after a restart a row read before is still not read again, and a new one is.
   const keptDb=options=>new Database(path.join(app.getPath('userData'),'sessions.db'),options);
   store.close();
   own.prepare("UPDATE message_nodes SET chat_message=json_set(chat_message,'$.metadata.metrics.output_tokens',1105) WHERE session_id='devin-own-1' AND json_extract(chat_message,'$.metadata.request_id')='req-3'").run();
   record('devin-own-1','req-7','claude-opus-5-5-high',plain(300,3),'assistant',nowSecond());
   store.initialize();store.addMessage(recorded.id,update(recorded,300,0,3));
   seen=grew(seen,[300,3,0,opus(300,0,3)],'after a restart, only the new request is read');
   // A copy kept in another version's layout is dropped and the session read again; so is one whose task is gone.
   store.close();
   {const kept=keptDb();
    assert.equal(kept.prepare("SELECT count(*) FROM devin_request_cache WHERE devin_session_id='devin-own-1'").pluck().get(),1);
    kept.prepare("UPDATE devin_request_cache SET version=0 WHERE devin_session_id='devin-own-1'").run();
    kept.prepare("INSERT INTO devin_request_cache(db_path,devin_session_id,version,last_row_id,row_count,requests) VALUES('x','devin-gone',1,1,1,'[]')").run();kept.close();}
   store.initialize();refresh(recorded);
   seen=grew(seen,[0,1000,0,0],'a copy kept by another version is not used');
   {const kept=keptDb({readonly:true});
    assert.deepEqual(kept.prepare("SELECT version FROM devin_request_cache WHERE devin_session_id='devin-own-1'").pluck().all(),[1],'and is replaced');
    assert.equal(kept.prepare("SELECT count(*) FROM devin_request_cache WHERE devin_session_id='devin-gone'").pluck().get(),0);kept.close();}
   // Devin stamps a request with the second it was answered in. A request answered in the second its turn's
   // result came in is stamped no later than that result, and so is one the next turn made in the same second:
   // the result tells them apart, as it reports its own turn's last request.
   const stamped=devinTask('Devin same second');store.updateDevinSessionId(stamped.id,'devin-own-3');
   const second=nowSecond()-120;
   record('devin-own-3','s-1','claude-opus-5-5-high',plain(1000,10),'assistant',second);
   store.addMessage(stamped.id,done(1000,10,0,{createdAt:second*1000+100}));
   record('devin-own-3','s-2','gpt-6-1-sol-high',plain(2000,20),'assistant',second);refresh(stamped);
   seen=grew(seen,[3000,30,0,opus(1000,0,10)+sol(2000,0,20)],'a request of the next turn, made in the same second, is counted once');
   const solHighMessages=modelRow('gpt-6-1-sol-high').agentMessages||0;
   store.addMessage(stamped.id,done(2000,20,0,{createdAt:second*1000+1200,model:'claude-opus-5-5-medium',devinBilling:{agentMessages:4,credits:0}}));
   seen=grew(seen,[0,0,0,0],'and not again when its own turn ends');
   assert.equal((modelRow('gpt-6-1-sol-high').agentMessages||0)-solHighMessages,4,'it belongs to its own turn: that turn\'s messages are under its model');
   // The same when the turn's last request was stamped a full second before its result.
   record('devin-own-3','s-3','claude-opus-5-5-high',plain(300,3),'assistant',second+10);
   store.addMessage(stamped.id,done(300,3,0,{createdAt:(second+11)*1000+10}));
   record('devin-own-3','s-4','claude-opus-5-5-high',plain(400,4),'assistant',second+11);
   store.addMessage(stamped.id,done(400,4,0,{createdAt:(second+12)*1000+500}));
   seen=grew(seen,[700,7,0,opus(300,0,3)+opus(400,0,4)],'each turn its own request');
   // Devin's records do not say which task made a request: two tasks on one Devin session go by their own updates.
   const shared=[devinTask('Devin shared session A'),devinTask('Devin shared session B')];
   record('devin-own-4','x-1','claude-opus-5-5-high',plain(800,8));record('devin-own-4','x-2','claude-opus-5-5-high',plain(900,9));
   shared.forEach((task,index)=>{store.updateDevinSessionId(task.id,'devin-own-4');
     store.addMessage(task.id,update(task,800+index*100,0,8+index));store.addMessage(task.id,done(800+index*100,8+index));});
   seen=grew(seen,[1700,17,0,opus(800,0,8)+opus(900,0,9)],'a shared Devin session is counted once');
   own.close();
   const split=report().costByType;near(typed({costByType:split}),report().totals.totalCostUsd);
  }
  const grok=store.createSession({provider:'grok',model:'claude-sonnet-4-6',cwd:temp,title:'Grok under an alias'});
  store.addMessage(grok.id,result({model:'claude-sonnet-4-6',costSource:'unavailable',usage:{input_tokens:100,output_tokens:1}}));
  const grokModels=store.getAgentUsageReport('grok',365).models.map(m=>m.model);
  assert(grokModels.includes('Grok')&&!grokModels.includes('claude-sonnet-4-6'),'an SDK alias still falls back to the provider label');
  // Antigravity: API-equivalent cost for known Gemini/Claude models, including legacy rows saved with empty unpriced costDetails.
  {
   const agy=store.createSession({provider:'antigravity',model:'gemini-4-neon',cwd:temp,title:'Antigravity cost'});
   const legacyUnpriced={reportedUsd:0,estimatedUsd:0,reportedCount:0,estimatedCount:0,unpricedCount:1};
   const neonUsage={input_tokens:200000,output_tokens:10000,cache_read_input_tokens:4000000,cache_creation_input_tokens:0,total_tokens:4210000};
   const expectedNeon=(200000*3+4000000*.15+10000*15)/1e6; // 0.60 + 0.60 + 0.15 = $1.35
   // Legacy row (saved before API pricing existed) + zero-token self-started turn.
   store.addMessage(agy.id,result({model:'gemini-4-neon',total_cost_usd:0,costSource:'unavailable',costDetails:legacyUnpriced,usage:neonUsage}));
   store.addMessage(agy.id,result({model:'gemini-4-neon',total_cost_usd:0,costSource:'unavailable',costDetails:legacyUnpriced,usage:{input_tokens:0,output_tokens:0,cache_read_input_tokens:0,cache_creation_input_tokens:0,total_tokens:0}}));
   const agyBeforeUnpriced=store.getAgentUsageReport('antigravity',365);
   assert.equal(agyBeforeUnpriced.costMode,'estimated','legacy Antigravity rows backfill cleanly and zero-token self-turns stay estimated');
   near(agyBeforeUnpriced.totals.totalCostUsd,expectedNeon);
   near(typed(agyBeforeUnpriced),expectedNeon);
   assert.deepEqual(typeTokens(agyBeforeUnpriced),[200000,4000000,0,10000]);
   near(store.sumUsageCostUsd('antigravity',store.getSessionHistory(agy.id),agy.model),expectedNeon);
   // A model without an official API price stays unpriced and surfaces in costCoverage.
   store.addMessage(agy.id,result({model:'gpt-oss-120b-medium',total_cost_usd:0,costSource:'unavailable',costDetails:legacyUnpriced,usage:{input_tokens:10000,output_tokens:500,cache_read_input_tokens:0,cache_creation_input_tokens:0,total_tokens:10500}}));
   const agyPartial=store.getAgentUsageReport('antigravity',365);
   assert.equal(agyPartial.costMode,'partial');
   near(agyPartial.totals.totalCostUsd,expectedNeon);
   assert.deepEqual(agyPartial.costCoverage?.unpricedModels,['gpt-oss-120b-medium']);
  }
  const win=new BrowserWindow({width:1140,height:900,show:false,webPreferences:{backgroundThrottling:false}});
  const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
  const js=code=>win.webContents.executeJavaScript(code);
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const until=async code=>{for(let i=0;i<80;i++){if(await js(code))return;await wait(40);}throw Error('Timed out: '+code)};
  const load=async (report,provider='codex')=>{await js('qa.load('+JSON.stringify(report)+','+JSON.stringify(provider)+')');await wait(100)};
  const shot=async name=>{fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage()).toPNG())};
  await win.loadURL(process.env.QA_URL);await until('!!window.qa');
  const costHeader='document.querySelector("[data-usage-cost-label]")?.textContent === "Cost"';
  await load(current);await until(costHeader);
  let copy=await js('document.body.innerText');
  assert(copy.includes('≈$1.69'));
  assert(!copy.includes('tokens excluded'));assert(!copy.includes('Standard API rates'));
  assert(!(await js('!!document.querySelector("[data-usage-api-basis], [data-usage-cost-note], [data-usage-cost-coverage]")')));
  await shot('api-equivalent-light');await js('qa.dark()');await wait(100);await shot('api-equivalent-dark');
  win.setContentSize(390,850);await wait(100);
  assert(await js('document.documentElement.scrollWidth<=innerWidth'),'API cost copy wraps on narrow windows');await shot('api-equivalent-narrow');
  await load(mixed);copy=await js('document.body.innerText');
  assert(copy.includes('Priced usage only'));assert(copy.includes('future-unpriced-model'));
  assert(!copy.includes('Cost covers only'));
  await load(unknown);assert((await js('document.body.innerText')).includes('Unavailable'));
  assert(!(await js('document.body.innerText')).includes('$0'),'unknown-only usage never appears free');
  await load(priced);assert(await js(costHeader));
  assert(!(await js('!!document.querySelector("[data-usage-cost-coverage]")')),'fully priced usage has no missing-price notice');
  await load(combined);assert((await js('document.body.innerText')).includes('Estimated cost'));
  await load(nativeOnly);assert((await js('document.body.innerText')).includes('Total cost'));
  assert(!(await js('document.body.innerText')).includes('≈$42'));
  win.setContentSize(1140,900);await js("window.document.documentElement.classList.remove('dark')");
  await load(kimiReport,'kimi');await until('document.body.innerText.includes("≈$1.32")');
  copy=await js('document.body.innerText');assert(copy.includes('Estimated cost'));assert(!copy.includes('Unavailable'));
  assert(!copy.includes('usage record(s)'));assert(!copy.includes('No reliable USD cost'));
  assert(!(await js('!!document.querySelector("[data-usage-api-basis], [data-usage-cost-note], [data-usage-cost-coverage]")')));
  await shot('kimi-estimated-clean');
  await load(minimaxReport,'minimax');await until('document.body.innerText.includes("MiniMax-M3.1-Flash")');
  copy=await js('document.body.innerText');assert(copy.includes('Estimated cost'));assert(!copy.includes('m:minimax:'));
  // Every cost label stays on one line: the cost header is as tall as its neighbours.
  const oneLine='(()=>{const c=document.querySelector("[data-usage-cost-label]"),m=c.parentElement.firstElementChild;return c.getBoundingClientRect().height===m.getBoundingClientRect().height})()';
  assert(await js(oneLine),'Estimated cost fits on one line');await shot('minimax-estimated');
  await load(current);await until(costHeader);assert(await js(oneLine),'Cost fits on one line');
  await load(mixed);await until('document.body.innerText.includes("Priced usage only")');assert(await js(oneLine),'Priced usage only fits on one line');
  // Devin: messages and credits replace the cost columns. No By day table: the model table and the activity map cover it.
  await load(devinReport,'devin');await until('document.body.innerText.includes("7 agent messages")');
  copy=await js('document.body.innerText');
  assert(copy.includes('7 agent messages · 1.25 credits'),'headline shows billed totals');
  assert(!copy.includes('Estimated cost')&&!copy.includes('Per 1M'),'no USD cost columns for Devin');
  assert.equal(await js('document.querySelector("[data-usage-model-row=\\"swe-2-high\\"] [data-usage-messages]").textContent'),'5');
  assert.equal(await js('document.querySelector("[data-usage-model-row=\\"claude-opus-5-5-high\\"] [data-usage-credits]").textContent'),'1.25');
  assert.equal(await js('document.querySelector("[data-usage-model-row=\\"swe-2-high\\"] [data-usage-credits]").textContent'),'—','no credits reads as a dash, not 0');
  assert.equal(await js('!!document.querySelector("[data-usage-daily-billing]")'),false,'no By day table');
  assert(!copy.includes('By day'),'no By day heading');
  assert.deepEqual(await js('Array.from(document.querySelectorAll("[data-usage-ledger] thead th")).map(th=>th.innerText.trim())'),['Model','Tokens','Share','Messages','Credits','Sessions','Cache hit','Last 13 weeks','Last used'],'credits billed in the range bring the Credits column');
  await js('Array.from(document.querySelectorAll("[data-usage-model-row=\\"others\\"] button")).forEach(b=>b.click())');
  assert.equal(await js('document.querySelector("[data-usage-model-row=\\"adaptive\\"] [data-usage-messages]")?.textContent'),'1','a billed model without tokens stays in the ledger');
  // The folded row and the rows it opens line up with the header, the footer and the column widths.
  assert.equal(await js('!!document.querySelector("[data-usage-model-row=\\"others\\"]")'),true,'the fixture folds models into one row');
  const columns='(()=>{const t=document.querySelector("[data-usage-ledger] table");return {cols:t.querySelectorAll("col").length,rows:Array.from(new Set(Array.from(t.querySelectorAll("tr")).map(r=>r.children.length))),messages:Math.round(t.querySelectorAll("thead th")[3].getBoundingClientRect().width)}})()';
  assert.deepEqual(await js(columns),{cols:9,rows:[9],messages:84},'nine columns everywhere with credits');
  await shot('devin-billing');
  // Only billed, zero-token turns in the year: the report still shows instead of hiding.
  const billedOnly={...devinReport,totals:{...devinReport.totals,totalTokens:0,inputTokens:0,outputTokens:0,sessionCount:1},billing:{agentMessages:2,credits:0},
    models:[{model:'adaptive',inputTokens:0,outputTokens:0,totalTokens:0,totalCostUsd:0,sessionCount:1,cacheReadTokens:0,agentMessages:2,credits:0}],
    daily:devinReport.daily.map((d,i,all)=>({date:d.date,totalTokens:0,byModel:{},byModelCostUsd:{},byModelAgentMessages:i===all.length-1?{adaptive:2}:{},byModelCredits:i===all.length-1?{adaptive:0}:{}}))};
  await load(billedOnly,'devin');await until('document.body.innerText.includes("2 agent messages")');
  copy=await js('document.body.innerText');
  assert(!copy.includes('No usage recorded in the last year'),'billed-only usage is not reported as empty');
  assert(await js('!!document.querySelector("[data-usage-range]")'),'the range switch stays');
  assert.equal(await js('document.querySelector("[data-usage-model-row=\\"adaptive\\"] [data-usage-messages]")?.textContent'),'2');
  // A plan billed by message reports no credits: no Credits column of dashes.
  assert.deepEqual(await js('Array.from(document.querySelectorAll("[data-usage-ledger] thead th")).map(th=>th.innerText.trim())'),['Model','Tokens','Share','Messages','Sessions','Cache hit','Last 13 weeks','Last used']);
  assert.equal(await js('document.querySelectorAll("[data-usage-credits]").length'),0);
  assert.deepEqual(await js(columns),{cols:8,rows:[8],messages:84},'eight columns everywhere without credits');
  await shot('devin-messages-only');
  await load({...devinReport,billing:{agentMessages:0,credits:0},daily:devinReport.daily.map(d=>({...d,byModelAgentMessages:{},byModelCredits:{}}))},'devin');
  await until('document.querySelector("[data-usage-billing-total]")?.innerText.trim()==="0 agent messages"');
  assert(!(await js('document.body.innerText')).includes('No billed messages recorded'),'nothing billed leaves no empty table behind');
  // Qoder reports credits and no tokens: the whole page counts in credits.
  const noTokens={inputTokens:0,outputTokens:0,totalTokens:0,totalCostUsd:0,cacheReadTokens:0};
  const qoderReport={...devinReport,totals:{...noTokens,sessionCount:2,cacheHitRate:0},billing:{agentMessages:0,credits:36.21},
    models:[{model:'Fast',...noTokens,sessionCount:1,credits:6.01},{model:'Auto',...noTokens,sessionCount:2,credits:30.2}],
    daily:devinReport.daily.map((d,i,all)=>({date:d.date,totalTokens:0,byModel:{},byModelCostUsd:{},byModelAgentMessages:{},byModelCredits:i===all.length-1?{Auto:17.7,Fast:6.01}:i===all.length-2?{Auto:12.5}:{}}))};
  win.setContentSize(1140,900);await js('qa.light()');
  await load(qoderReport,'qoder');await until('document.querySelector("[data-usage-total]")?.innerText.includes("credits")');
  assert.equal(await js('document.querySelector("[data-usage-total]").innerText.split(/\\s+/).join(" ").trim()'),'36.21 credits','the headline counts in credits');
  assert.equal(await js('!!document.querySelector("[data-usage-billing-total]")'),false,'no second total beside it');
  assert.equal(await js('document.querySelector("[data-usage-ledger]").dataset.usageLedger'),'credits');
  assert.deepEqual(await js('Array.from(document.querySelectorAll("[data-usage-ledger] thead th")).map(th=>th.innerText.trim())'),['Model','Credits','Share','Sessions','Last 13 weeks','Last used']);
  assert.deepEqual(await js('Array.from(document.querySelectorAll("[data-usage-ledger] tbody tr")).map(r=>r.dataset.usageModelRow+" "+r.querySelector("[data-usage-credits]").innerText)'),['Auto 30.2','Fast 6.01'],'most credits first');
  assert.equal(await js('!!document.querySelector("[data-usage-daily-billing]")'),false,'no By day table');
  // Each model row carries the agent's logo, not a placeholder dot.
  const logos=await js('Array.from(document.querySelectorAll("[data-usage-ledger] tbody tr")).map(r=>{const i=r.querySelector("[data-usage-model-logo] img");return i?i.getAttribute("src"):null})');
  assert.equal(logos.length,2);assert.ok(logos.every(src=>src&&/qoder/.test(src)),'Qoder logo on every model row: '+JSON.stringify(logos));
  assert.equal(await js('document.querySelectorAll("[data-usage-ledger] tbody [data-usage-model-logo] img").length'),2);
  copy=await js('document.body.innerText');
  assert(!copy.includes('tokens')&&!copy.includes('agent message')&&!copy.includes('Cache hit'),'nothing on the page counts tokens: '+copy.slice(0,200));
  assert(copy.split(/\s+/).join(' ').includes('· 23.71'),'the activity strip counts the busiest day in credits');
  await shot('qoder-credits-light');await js('qa.dark()');await wait(100);await shot('qoder-credits-dark');
  // A report with tokens and credits and no billed messages names only what it has.
  await load({...devinReport,billing:{agentMessages:0,credits:3.5}},'devin');await until('!!document.querySelector("[data-usage-billing-total]")');
  assert.equal(await js('document.querySelector("[data-usage-billing-total]").innerText.trim()'),'3.5 credits');
  assert.deepEqual(errors,[]);store.close();db.close();
  console.log('codex-usage-cost: persisted rollouts, mixed/unknown/known/empty/range coverage, cache and Electron UI passed');app.exit(0);
 }catch(error){console.error(error);store?.close();db?.close();app.exit(1)}
});
`;
let server;
try {
  await writeFile(path.join(temp,'index.html'),'<html><body style="margin:0;background:var(--bg-primary)"><div id="root"></div><script type="module" src="./harness.tsx"></script></body></html>');
  await writeFile(path.join(temp,'harness.tsx'),harness);
  await writeFile(path.join(temp,'main.cjs'),main);
  server=await createServer({root,configFile:path.join(root,'vite.config.ts'),server:{host:'127.0.0.1',port:0,watch:{ignored:['**/.aegis-design-qa/**']}}});await server.listen();
  const env={...process.env,QA_ROOT:root,QA_TEMP:temp,QA_URL:new URL(path.relative(root,temp)+'/index.html',server.resolvedUrls.local[0]).href,QA_CAPTURE:path.join(root,'output/codex-usage-cost')};delete env.ELECTRON_RUN_AS_NODE;
  await new Promise((resolve,reject)=>{
    const child=spawn(path.join(root,'node_modules/.bin/electron'),[path.join(temp,'main.cjs')],{cwd:root,env,stdio:'inherit'});
    const timer=setTimeout(()=>{child.kill();reject(Error('Codex usage cost test timed out'));},60000);
    child.on('error',error=>{clearTimeout(timer);reject(error)});child.on('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error('Codex usage cost test failed'))});
  });
} finally {await server?.close();await rm(temp,{recursive:true,force:true});}
