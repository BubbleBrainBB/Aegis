import {createServer} from 'vite';
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import path from 'node:path';
const root=process.cwd();
await mkdir('.aegis-design-qa',{recursive:true});
const dir=await mkdtemp(path.join(root,'.aegis-design-qa/profile-usage-'));
let server;
const harness=`
import React from 'react';
import {createRoot} from 'react-dom/client';
import {Tooltip} from '@base-ui-components/react/tooltip';
import {Toaster} from 'sonner';
import {Sidebar} from '/src/ui/components/Sidebar';
import {Settings} from '/src/ui/components/settings/Settings';
import {useAppStore} from '/src/ui/store/useAppStore';
import '/src/ui/index.css';

const calls=[];let fail=false,hold=false,resolveClaude;const pending=[];let historyHold=false;const pendingHistory=[];
let profile={displayName:'BubbleBrain',handle:'bubblebrain',customized:true};
const claude=()=>({source:'claude-agent-sdk',fetchedAt:Date.now(),rateLimitsAvailable:true,subscriptionType:'pro',fiveHour:{utilization:28,resetsAt:null},sevenDay:{utilization:62,resetsAt:null},sevenDayOpus:null,sevenDaySonnet:null,modelScoped:[{displayName:'Fable',utilization:69,resetsAt:null}],extraUsage:null});
const counted=(name,load)=>{calls.push(name);const run=()=>fail?Promise.reject(Error('Offline')):Promise.resolve(load());return hold?new Promise((resolve,reject)=>pending.push(()=>run().then(resolve,reject))):run()};
// Anything the sidebar asks for beyond what this test drives resolves empty.
// The result is both awaitable (empty list) and callable (an unsubscribe).
const emptyResult=()=>{const done=()=>{};const result=Promise.resolve([]);for(const key of ['then','catch','finally'])done[key]=result[key].bind(result);return done};
const autoStub=()=>new Proxy(function(){},{get:(_,k)=>k==='then'?undefined:autoStub(),apply:emptyResult});
const stubs={
 getUserProfile:async()=>profile,saveUserProfile:async p=>(profile={...profile,...p}),
 getBubbleProvidersConfig:async()=>({providers:[]}),getGitBranch:async()=>({ok:false}),
 getKimiModelConfig:async()=>({defaultModel:null,options:[],availableModels:[]}),
 getClaudePlanUsage:()=>counted('claude',()=>calls.filter(c=>c==='claude').length===1?new Promise(r=>resolveClaude=()=>r(claude())):claude()),
 getCodexRateLimits:()=>counted('codex',()=>({source:'codex-app-server',fetchedAt:Date.now(),rateLimits:null,rateLimitsByLimitId:{codex:{limitId:'codex',limitName:'Codex',primary:{usedPercent:15,remainingPercent:85,windowDurationMins:300,resetsAt:null},secondary:{usedPercent:36,remainingPercent:64,windowDurationMins:10080,resetsAt:null},credits:null,planType:'pro',rateLimitReachedType:null}}})),
 getDevinPlanUsage:()=>counted('devin',()=>window.qa.devinLoggedOut?null:({source:'devin-cli-cache',fetchedAt:Date.now(),subscriptionTier:'Pro',daily:{remainingPercent:75,resetsAt:null},weekly:{remainingPercent:40,resetsAt:null}})),
 getGrokPlanUsage:()=>counted('grok',()=>({source:'grok-acp',fetchedAt:Date.now(),creditUsagePercent:10,currentPeriod:{type:'USAGE_PERIOD_TYPE_WEEKLY',startsAt:null,endsAt:null},subscriptionTier:'Pro',onDemandCap:null,onDemandUsed:null,prepaidBalance:null})),
 getQoderPlanUsage:()=>counted('qoder',()=>({source:'qoder-sdk',fetchedAt:Date.now(),totalUsagePercentage:40,userQuota:null,addOnQuota:null,orgResourcePackage:null,expiresAt:null,userType:'pro'})),
 getAntigravityPlanUsage:()=>counted('antigravity',()=>({source:'antigravity-cli',fetchedAt:Date.now(),quotasAvailable:true,description:null,groups:[{name:'Gemini Models',description:null,buckets:[{id:'gemini-5h',name:'Five Hour Limit Remaining',description:null,window:'5h',remainingPercent:96,resetsAt:null},{id:'gemini-weekly',name:'Weekly Limit Remaining',description:null,window:'weekly',remainingPercent:94,resetsAt:null}]}],remainingCredits:0,upgradeUri:null})),
 getAgentUsageReport:async(provider,days)=>{calls.push(provider+':'+days);if(days===365&&historyHold)await new Promise(resolve=>pendingHistory.push(resolve));if(fail||provider==='deepseek')throw Error('Unavailable');const tokens=provider==='bubble'?(days===365?12000000:1200000):provider==='claude'&&days===365?7800000:0;return {rangeDays:days,totals:{inputTokens:tokens,outputTokens:0,totalTokens:tokens,totalCostUsd:0,sessionCount:provider==='kimi'?2:tokens?1:0,cacheReadTokens:0,cacheHitRate:0},models:[],daily:[{date:new Date().toISOString().slice(0,10),totalTokens:tokens,byModel:{}}]};},
};
window.electron=new Proxy(stubs,{get:(t,k)=>k in t?t[k]:autoStub()});
useAppStore.setState({sessions:{},sidebarCollapsed:false,sidebarWidth:280,showSettings:false,activeSettingsTab:'profile',usageSettingsProvider:'claude'});
useAppStore.getState().setTheme('light');
window.qa={store:useAppStore,calls,holdHistory:()=>historyHold=true,settleHistory:value=>{fail=value;historyHold=false;pendingHistory.splice(0).forEach(resolve=>resolve())},resolveClaude:()=>resolveClaude(),expire:()=>window.qaTimeOffset+=61000,fail:()=>fail=true,hold:()=>hold=true,settle:value=>{fail=value;hold=false;pending.splice(0).forEach(run=>run())},refresh:()=>{window.qaTimeOffset+=61000;window.qaRefreshers.forEach(run=>run())}};
function Harness(){const settings=useAppStore(s=>s.showSettings);return <Tooltip.Provider><div style={{height:'100vh',display:'flex',background:'var(--bg-primary)',color:'var(--text-primary)'}}>{settings?<><Sidebar/><Settings/></>:<><Sidebar/><main style={{padding:24,flex:1}}><h1>Workspace</h1></main></>}</div><Toaster/></Tooltip.Provider>}
createRoot(document.getElementById('root')).render(<Harness/>);
`;
const main=String.raw`
const {app,BrowserWindow}=require('electron');
// CI runners have Reduce Motion on; tests expect the default motion preference.
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
app.setPath('userData',path.join(__dirname,'profile'));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({webPreferences:{backgroundThrottling:false},width:1050,height:800,show:false});const errors=[];
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const js=s=>win.webContents.executeJavaScript(s,true).catch(e=>{console.error('Failed script:',s);throw e}),delay=ms=>new Promise(r=>setTimeout(r,ms));
 const until=async(s)=>{for(let i=0;i<100;i++){if(await js(s))return;await delay(80)}throw Error('Timeout: '+s)};
 const trigger='[aria-label^="Profile menu:"]';
 const click=async selector=>{await js('document.querySelector('+JSON.stringify(selector)+').click()');await delay(150)};
 const textClick=async text=>{await js('[...document.querySelectorAll("[role=menuitem]")].find(e=>e.textContent.trim()==='+JSON.stringify(text)+').click()');await delay(150)};
 const key=async keyCode=>{win.webContents.sendInputEvent({type:'keyDown',keyCode});if(keyCode==='Return')win.webContents.sendInputEvent({type:'char',keyCode:'\r'});win.webContents.sendInputEvent({type:'keyUp',keyCode});await delay(150)};
 const shot=async name=>{await delay(250);fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage()).toPNG())};
 const rect=async selector=>js('(()=>{const r=document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,right:r.right}})()');
 const row=provider=>'[data-usage-provider="'+provider+'"]';
 const rows='[data-usage-provider]';
 const rowText=provider=>js('document.querySelector('+JSON.stringify(row(provider))+').textContent');
 const rowStatus=provider=>js('document.querySelector('+JSON.stringify(row(provider)+' .usage-status')+')?.getAttribute("title")||""');
 const ALL=13;
 const ring='[data-rail-usage]';
 const open=async()=>{await click(ring);await until('document.querySelectorAll("[data-usage-provider]").length==='+ALL)};
 const outside=async()=>{win.webContents.sendInputEvent({type:'mouseMove',x:900,y:100});win.webContents.sendInputEvent({type:'mouseDown',x:900,y:100,button:'left',clickCount:1});win.webContents.sendInputEvent({type:'mouseUp',x:900,y:100,button:'left',clickCount:1});await delay(400)};
 const list='document.querySelector("[data-usage-provider]").closest(".overflow-y-auto")';
 try{
  await win.loadURL(process.env.QA_URL);await until('document.querySelector('+JSON.stringify(trigger)+')?.getAttribute("aria-label").includes("BubbleBrain")');
  assert.equal(await js('qa.calls.length'),0,'no usage requests before menu opens');
  await click(trigger);assert.equal(await js('qa.calls.length'),0,'profile menu alone does not fetch usage');
  assert.equal(await js('[...document.querySelectorAll("[role=menuitem]")].some(item=>item.textContent.trim()==="Usage")'),false,'profile menu has no duplicate Usage entry');
  await shot('profile-menu');
  await key('Escape');await click(ring);
  // First open: plan providers are known up front; Claude is still loading.
  await until('document.querySelectorAll("[data-usage-provider]").length===6');
  await until('document.querySelector('+JSON.stringify(row('codex'))+').textContent.includes("85%")');
  assert.equal(await js('!!document.querySelector('+JSON.stringify(row('claude')+' .usage-skeleton')+')'),true,'slow provider shows a skeleton without blocking others');
  assert.ok((await rowText('codex')).includes('64%') && !(await rowText('codex')).includes('Pro'),'codex windows, without the plan name');
  assert.equal(await js('document.querySelector(".usage-section").getAttribute("aria-label")+"|"+document.querySelector(".usage-section-label").textContent'),'Usage|Usage','the limits section is titled Usage');
  assert.ok((await rowText('devin')).includes('75%') && (await rowText('devin')).includes('40%'),'devin daily and weekly quota');
  assert.ok((await rowText('antigravity')).includes('96%') && (await rowText('antigravity')).includes('94%'),'antigravity 5-hour and weekly windows');
  assert.equal(await js('document.querySelectorAll("[aria-label=\\"Tokens, last 30 days\\"] .usage-skeleton").length>0'),true,'ledger waits behind placeholders');
  assert.equal(await js('!!document.querySelector(".usage-refresh-line")'),false,'first load is not a refresh');
  await shot('usage-loading');
  await js('qa.resolveClaude()');await until('document.querySelectorAll("[data-usage-provider]").length==='+ALL);
  assert.ok((await rowText('claude')).includes('72%') && (await rowText('claude')).includes('38%'),'claude 5-hour and weekly');
  assert.equal(await js('document.querySelectorAll(".usage-tier,.usage-skeleton-tier").length'),0,'no plan name, badge or placeholder on any row');
  assert.equal(await js('[...document.querySelector('+JSON.stringify(row('claude')+' .usage-plan-head')+').children].map(e=>e.className.split(" ")[0]).join()'),'usage-mark,usage-name,usage-status','the name line is the mark, the name and the status slot');
  assert.equal(await js('document.querySelector('+JSON.stringify(row('claude'))+').getAttribute("title").split("\n")[0]'),'Claude Code','the tooltip opens with the agent alone');
  assert.equal(await js('document.querySelector('+JSON.stringify(row('claude')+' [data-tone]')+').dataset.tone'),'ok');
  assert.equal(await js('[...document.querySelectorAll('+JSON.stringify(row('claude')+' [data-tone]')+')].map(e=>e.dataset.tone).join()'),'ok,watch,watch','meter tone follows what is left');
  // Fable's own weekly limit is a third line under Claude Code, in the same columns as the other two.
  assert.equal(await js('[...document.querySelectorAll('+JSON.stringify(row('claude')+' .usage-window')+')].map(e=>e.dataset.usageWindow).join()'),'5-hour,Weekly,Fable');
  assert.ok((await js('document.querySelector('+JSON.stringify(row('claude')+' [data-usage-model="Fable"]')+').textContent')).includes('31%'),'69% used is 31% left');
  assert.ok((await js('document.querySelector('+JSON.stringify(row('claude'))+').getAttribute("title")')).includes('Fable weekly: 31% left'),'the tooltip names its period');
  assert.equal(await js('(()=>{const edges=[...document.querySelectorAll('+JSON.stringify(row('claude')+' .usage-window')+')].map(line=>[...line.children].map(c=>Math.round(c.getBoundingClientRect().right)).join());return new Set(edges).size})()'),1,'its bar, percentage and reset column line up with the rows above');
  assert.ok((await rowText('bubble')).includes('1.2M'),'tokens in the ledger');
  assert.ok((await rowText('kimi')).includes('—'),'sessions without token counts');
  assert.ok((await rowText('deepseek')).includes('—') && (await rowStatus('deepseek')).includes('Unavailable'),'unavailable usage is flagged');
  assert.deepEqual(await js('[...document.querySelectorAll(".usage-idle [data-usage-provider]")].map(e=>e.dataset.usageProvider)'),['opencode','pi','mimo','minimax'],'providers with no usage collapse into logos');
  const menuBounds=await rect('.usage-menu');
  const ringBounds=await rect(ring);
  assert.ok(menuBounds.x>=ringBounds.right && menuBounds.bottom<=768 && menuBounds.y>=0,'usage opens beside its ring inside the viewport');
  assert.equal(await js('(()=>{const l='+list+';return l.scrollWidth<=l.clientWidth})()'),true,'no horizontal overflow');
  await shot('usage-light');
  // Sample geometry every animation frame while mounted queries refresh, fail and recover.
  await js('qa.geometry=()=>{const rows=[...document.querySelectorAll("[data-usage-provider]")];const menu=rows[0].closest("[role=menu]").getBoundingClientRect();return [menu.x,menu.y,menu.width,menu.height,rows[0].closest(".overflow-y-auto").scrollTop,...rows.flatMap(row=>{const r=row.getBoundingClientRect();return [r.y,r.height]})]};qa.layoutSamples=[];qa.sampling=true;const sample=()=>{if(!qa.sampling)return;qa.layoutSamples.push(qa.geometry());requestAnimationFrame(sample)};sample()');
  const stable=await js('qa.geometry()');
  await js('qa.hold();qa.refresh()');
  await until('!!document.querySelector(".usage-refresh-line")');
  assert.ok((await rowText('codex')).includes('85%'),'refresh retains quota');
  await delay(200);assert.deepEqual(await js('qa.geometry()'),stable,'pending refresh preserves geometry');
  await js('qa.settle(true)');
  await until('!document.querySelector(".usage-refresh-line")');
  assert.ok((await rowStatus('codex')).includes('Update failed'),'failure is flagged on the row');
  await delay(150);assert.deepEqual(await js('qa.geometry()'),stable,'failure preserves geometry');
  await shot('usage-refresh-failed');
  await js('qa.hold();qa.refresh()');
  await until('!!document.querySelector(".usage-refresh-line")');
  await js('qa.settle(false)');
  await until('!document.querySelector(".usage-refresh-line")');
  await until('document.querySelector('+JSON.stringify(row('codex')+' .usage-status')+').getAttribute("title")===null');
  await delay(150);await js('qa.sampling=false');
  const samples=await js('qa.layoutSamples');assert.ok(samples.length>10);
  for(const sample of samples)assert.deepEqual(sample,stable,'no frame resizes or repositions menu/rows');
  const calls=await js('qa.calls.length');await outside();await open();assert.equal(await js('qa.calls.length'),calls,'reopen uses cached reports');
  // Full usage uses the yearly report prefetched by the menu, without a loading frame.
  assert.equal(await js('qa.calls.filter(c=>c==="claude:365").length'),3,'only the selected yearly report was refreshed with the menu');
  assert.equal(await js('qa.calls.filter(c=>c.endsWith(":365")&&!c.startsWith("claude:")).length'),0,'other providers do not gate the selected report');
  await js('qa.detailFrames=[];qa.detailObserver=new MutationObserver(()=>{const main=document.querySelector(".aegis-settings main");if(main)qa.detailFrames.push(main.textContent)});qa.detailObserver.observe(document.getElementById("root"),{subtree:true,childList:true,characterData:true})');
  await textClick('Usage details');await until('document.querySelector("h1")?.textContent==="Usage"');
  assert.equal(await js('document.querySelector(".aegis-settings main").textContent.includes("7.8M")'),true,'first detail paint has prefetched yearly data');
  assert.equal(await js('qa.detailFrames.some(t=>t.includes("Loading usage"))'),false,'full usage does not paint a loading placeholder');
  // A slow refresh may outlive the page. Reopening joins it and keeps the charts.
  await js('qa.holdHistory();qa.refresh()');await until('document.querySelector("[data-usage-report-status]").textContent.includes("Refreshing")');
  const yearlyCalls=await js('qa.calls.filter(c=>c==="claude:365").length');
  await js('qa.store.getState().setShowSettings(false)');await delay(150);await open();await textClick('Usage details');
  assert.equal(await js('qa.calls.filter(c=>c==="claude:365").length'),yearlyCalls,'remount deduplicates the pending yearly request');
  assert.equal(await js('document.querySelector(".aegis-settings main").textContent.includes("7.8M")'),true,'cached charts survive remount during refresh');
  await js('qa.settleHistory(true)');await until('document.querySelector("[data-usage-report-status]").textContent.includes("Update failed")');
  assert.equal(await js('document.querySelector(".aegis-settings main").textContent.includes("7.8M")'),true,'refresh failure retains charts');
  await shot('usage-detail-saved');
  await js('qa.holdHistory();qa.refresh()');await until('document.querySelector("[data-usage-report-status]").textContent.includes("Refreshing")');
  await js('qa.settleHistory(false)');await until('!document.querySelector("[data-usage-report-status]").textContent.includes("Refreshing")');
  assert.equal(await js('qa.detailFrames.some(t=>t.includes("Loading usage"))'),false,'reopen, failure and recovery never replace cached charts with loading');
  await js('qa.detailObserver.disconnect();qa.store.getState().setShowSettings(false)');await delay(150);await open();
  const detailQuotaCalls=await js('qa.calls.filter(c=>c==="codex").length');
  await click(row('codex'));await until('document.querySelector("h1")?.textContent==="Usage"');
  assert.equal(await js('qa.store.getState().usageSettingsProvider'),'codex');
  assert.equal(await js('document.querySelector("[aria-label=\\"Usage provider\\"]").textContent.includes("Codex CLI")'),true);
  assert.equal(await js('qa.calls.filter(c=>c==="codex").length'),detailQuotaCalls,'detail shares quota cache with menu');
  // Every provider routes to its own selection: plan rows, ledger rows and idle logos.
  for(const provider of ['claude','opencode','kimi','grok','pi','qoder','bubble','deepseek','devin','mimo','minimax','antigravity']){
   await js('qa.store.getState().setShowSettings(false)');await delay(150);await open();await click(row(provider));
   await until('document.querySelector("h1")?.textContent==="Usage"');
   assert.equal(await js('qa.store.getState().usageSettingsProvider'),provider);
   if(provider==='bubble'){await until('document.querySelector(".aegis-settings main").textContent.includes("12M")');assert.equal(await js('document.querySelector(".aegis-settings main").textContent.includes("1.2M")'),false,'30-day totals never stand in for yearly detail');}
  }
  await js('qa.store.getState().setShowSettings(false);qa.store.getState().setTheme("dark");qa.expire();qa.fail()');await delay(150);await open();
  await until('(document.querySelector('+JSON.stringify(row('codex')+' .usage-status')+')?.getAttribute("title")||"").includes("Update failed")');
  assert.ok((await rowText('codex')).includes('85%'),'failed refresh keeps quota');
  assert.ok((await rowText('bubble')).includes('1.2M'),'failed refresh keeps local usage');
  assert.ok((await rowStatus('codex')).includes('Saved'),'stale values include timestamp');
  await shot('usage-dark-stale');
  await textClick('Usage details');await until('document.querySelector("h1")?.textContent==="Usage"');
  assert.equal(await js('qa.store.getState().usageSettingsProvider'),'antigravity','full usage preserves last selection');
  await js('qa.store.getState().setShowSettings(false)');await delay(150);
  await click(trigger);await js('[...document.querySelectorAll("[role=menuitem]")].find(e=>e.textContent.startsWith("Settings")).click()');await delay(150);assert.equal(await js('qa.store.getState().showSettings'),true,'Settings still opens');
  await js('qa.store.getState().setShowSettings(false)');await delay(150);
  await js('document.querySelector('+JSON.stringify(ring)+').focus()');await key('Return');await until('document.querySelectorAll("[data-usage-provider]").length==='+ALL);
  await key('Escape');assert.equal(await js('document.querySelectorAll("[role=menu]").length'),0);
  win.setSize(760,480);await delay(200);await open();
  const small=await js('document.querySelector("[data-usage-provider]").closest("[role=menu]").getBoundingClientRect().toJSON()');
  assert.ok(small.y>=0 && small.bottom<=448,'small window clamps menu height');
  assert.equal(await js('(()=>{const l='+list+';return l.scrollHeight>l.clientHeight})()'),true,'provider list scrolls');
  await shot('usage-small-window');
  await js(list+'.scrollTop=100');
  const scrolled=await js('qa.geometry()');await js('qa.hold();qa.refresh()');await delay(150);
  assert.deepEqual(await js('qa.geometry()'),scrolled,'refresh preserves scroll position');
  await js('qa.settle(false)');await delay(200);assert.deepEqual(await js('qa.geometry()'),scrolled,'recovery preserves scroll position');
  // With "All agents" picked, the menu loads every agent's year: the overview opens without a loading frame.
  await outside();win.setSize(1050,800);await delay(200);
  await js('qa.store.getState().setUsageSettingsProvider("all");qa.expire();qa.calls.length=0');await open();
  await until('qa.calls.filter(c=>c.endsWith(":365")).length==='+ALL);
  await js('qa.detailFrames=[];qa.detailObserver=new MutationObserver(()=>{const main=document.querySelector(".aegis-settings main");if(main)qa.detailFrames.push(main.textContent)});qa.detailObserver.observe(document.getElementById("root"),{subtree:true,childList:true,characterData:true})');
  await textClick('Usage details');await until('!!document.querySelector("[data-usage-overview] [data-usage-agent]")');
  assert.equal(await js('qa.store.getState().usageSettingsProvider'),'all','full usage keeps the overview');
  assert.equal(await js('qa.detailFrames.some(t=>t.includes("Loading usage"))'),false,'the overview does not paint a loading placeholder');
  assert.deepEqual(await js('[...document.querySelectorAll("[data-usage-agent]")].map(e=>e.dataset.usageAgent+": "+e.querySelector("[data-usage-agent-own]").textContent)'),
   ['claude: 7.8M tokens','kimi: 2 sessions','bubble: 12M tokens'],'agents without dollars show their own unit; one that failed to load is left out');
  await js('qa.detailObserver.disconnect();qa.store.getState().setShowSettings(false)');await delay(150);
  await js('(()=>{const id=qa.store.getState().createDraftSession("/projects/devin");const session=qa.store.getState().sessions[id];qa.store.setState({activeWorkspace:"chat",showNewSession:false,activeSessionId:id,sessions:{[id]:{...session,provider:"devin",title:"Quota test"}}})})()');
  const ringLabel='document.querySelector("[data-rail-usage]").getAttribute("aria-label")';
  await until(ringLabel+'.includes("40%")');
  // A limit on one model reaches the ring only for a task on that model.
  const claudeTask=model=>js('(()=>{const id=qa.store.getState().activeSessionId;const session=qa.store.getState().sessions[id];qa.store.setState({sessions:{[id]:{...session,provider:"claude",model:'+JSON.stringify(model)+'}}})})()');
  await claudeTask('claude-sonnet-5-5');await until(ringLabel+'.includes("Weekly: 38% left")');
  await claudeTask('claude-fable-5-2');await until(ringLabel+'.includes("Fable weekly: 31% left")');
  await js('(()=>{const id=qa.store.getState().activeSessionId;const session=qa.store.getState().sessions[id];qa.store.setState({sessions:{[id]:{...session,provider:"devin",model:undefined}}})})()');await until(ringLabel+'.includes("40%")');
  await js('qa.devinLoggedOut=true;qa.refresh()');
  await until(ringLabel+'==="Usage"');
  assert.deepEqual(errors,[]);console.log('PASS: lazy/independent usage with loading skeleton, plan windows without plan names, the Claude Fable line and tones, token ledger and idle logos, dedicated usage ring and keyboard access, every provider routes, prefetched/persistent yearly details without loading flashes, shared quotas, cache reopen/failure, All agents prefetch, stable geometry throughout refresh/failure/recovery, Settings and small window scrolling');app.exit(0);
 }catch(e){console.error(e,errors);await shot('failure');app.exit(1)}
});
`;
try{
 await mkdir(path.join(root,'output/sidebar-profile-usage'),{recursive:true});
 await writeFile(path.join(dir,'index.html'),'<html><body style="margin:0"><div id="root"></div><script>window.qaTimeOffset=0;const realNow=Date.now;Date.now=()=>realNow()+window.qaTimeOffset;window.qaRefreshers=new Map();const realInterval=window.setInterval,realClear=window.clearInterval;window.setInterval=(fn,ms,...args)=>{const id=realInterval(fn,ms,...args);if(ms===60000)window.qaRefreshers.set(id,()=>fn(...args));return id};window.clearInterval=id=>{window.qaRefreshers.delete(id);realClear(id)};</script><script type="module" src="./probe.tsx"></script></body></html>');
 await writeFile(path.join(dir,'probe.tsx'),harness);await writeFile(path.join(dir,'main.cjs'),main);
 // The harness is immutable during the test. A watcher reload would reset the simulated account.
 server=await createServer({root,configFile:path.join(root,'vite.config.ts'),cacheDir:path.join(dir,'vite-cache'),server:{host:'127.0.0.1',port:0,watch:null,hmr:false}});await server.listen();
 const env={...process.env,QA_URL:new URL(path.relative(root,dir)+'/index.html',server.resolvedUrls.local[0]).href,QA_CAPTURE:path.join(root,'output/sidebar-profile-usage')};delete env.ELECTRON_RUN_AS_NODE;
 await new Promise((resolve,reject)=>{const child=spawn(path.join(root,'node_modules/.bin/electron'),[path.join(dir,'main.cjs')],{env,stdio:'inherit'});const timer=setTimeout(()=>{child.kill();reject(Error('timeout'))},60000);child.on('error',reject);child.on('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error('exit '+code))})});
}finally{await server?.close();await rm(dir,{recursive:true,force:true})}
