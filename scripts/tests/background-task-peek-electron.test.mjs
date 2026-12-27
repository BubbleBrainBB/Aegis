// The Environment card opens command output and subagent traces in a floating peek.
// Captures light and dark for review.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';
const root=process.cwd();
await mkdir(path.join(root,'.aegis-design-qa'),{recursive:true});
const tmp=await mkdtemp(path.join(root,'.aegis-design-qa/background-task-peek-'));
const harness=`
import React,{useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {Tooltip} from '@base-ui-components/react/tooltip';
import {AppearancePreferences} from '/src/ui/components/AppearancePreferences';
import {PromptInput} from '/src/ui/components/PromptInput';
import {DockEnvironmentHub,EnvironmentHub} from '/src/ui/components/environment/EnvironmentHub';
import {EnvironmentPanelProvider} from '/src/ui/components/environment/EnvironmentPanelLayout';
import {useAppStore} from '/src/ui/store/useAppStore';
import {subscribeAppPreferences} from '/src/ui/store/useAppPreferences';
import '/src/ui/index.css';
window.electron={...window.preferenceBridge,
 getSystemFonts:async()=>[],getSystemFontFamilies:async()=>[],
 getAgentUsageReport:async()=>{throw Error('No test usage');},
 getCodexRateLimits:async()=>{throw Error('No test account');},getClaudePlanUsage:async()=>{throw Error('No test account');},
 getGrokPlanUsage:async()=>{throw Error('No test account');},getQoderPlanUsage:async()=>{throw Error('No test account');},
 getBubbleProvidersConfig:async()=>({providers:[],defaultProviderId:null}),
 getRecentCwds:async()=>['/tmp'],getSessionUserPrompts:async()=>[],sendClientEvent:e=>window.qaEvents.push(e),
 listSessionPullRequests:async()=>[],onSessionPullRequestsChanged:()=>()=>{},
 getAgentRuntimeDirectory:async()=>({checkedAt:Date.now(),entries:[]}),
 getSessionGoal:async id=>({sessionId:id,supported:false,goal:null,revision:0}),onSessionGoalChanged:()=>()=>{},
 getProjectGitSummary:async()=>({isGitRepository:false}),getProjectTree:async()=>null,
 openExternalUrl:async url=>{window.qaOpened.push(url);return {ok:true};},
 getGitOverview:async cwd=>({...git.overview,repoRoot:cwd,branch:'feature/dock'}),
 readBackgroundTaskOutput:async(sessionId,taskId)=>{window.qaReads.push(sessionId);return taskId==='b1'?{text:window.qaOutput,truncated:false,repo:'BubbleBrainBB/Aegis'}:null;},
};
window.qaOpened=[];window.qaReads=[];window.qaEvents=[];
const run='https://github.com/BubbleBrainBB/Aegis/actions/runs/18842391207';
window.qaOutput=['Refreshing checks status every 10 seconds. Press Ctrl+C to quit.','',
 'CI/Lint & Typecheck\\tpass\\t1m12s\\t'+run+'/job/53719921034','CI/Unit tests\\tpass\\t2m40s\\t'+run+'/job/53719921102',
 'CI/Test & Build (macOS)\\tpending\\t0\\t'+run+'/job/53719921187',''].join('\\n');
for(const p of ['Claude','Codex','Kimi','Grok','Opencode','Pi','Bubble','Qoder','Deepseek','Devin','Mimo','Minimax','Antigravity'])window.electron['get'+p+'ModelConfig']=async()=>({defaultModel:null,options:[],availableModels:[]});
window.electron.getDevinThoughtLevels=async()=>({model:null,levels:[],defaultLevel:null});
window.electron.getMinimaxThinkingEfforts=async()=>({model:null,levels:[],defaultLevel:null});window.electron.getAntigravityThoughtLevels=async()=>({model:null,levels:[],defaultLevel:null});
const store=useAppStore.getState();const id=store.createDraftSession('/tmp');
const call={type:'assistant',uuid:'a1',createdAt:Date.now()-252000,message:{role:'assistant',content:[{type:'tool_use',id:'toolu_b1',name:'Bash',input:{command:'gh pr checks 103 --watch',run_in_background:true,description:'Wait for CI rerun to finish'}}]}};
const agent={...call,uuid:'a2',createdAt:Date.now()-87000,message:{role:'assistant',content:[{type:'tool_use',id:'toolu_a2',name:'Agent',input:{subagent_type:'Explore',prompt:'Locate the usage indicator in the composer.'}}]}};
const child={...call,uuid:'a3',parentToolUseId:'toolu_a2',message:{role:'assistant',content:[{type:'tool_use',id:'read',name:'Read',input:{file_path:'src/ui/components/PromptInput.tsx'}}]}};
useAppStore.setState(s=>({connected:true,sessions:{...s.sessions,[id]:{...s.sessions[id],isDraft:false,provider:'claude',status:'idle',model:'claude-opus-5-5',messages:[call,agent,child],
 backgroundTasks:[{taskId:'b1',toolUseId:'toolu_b1',description:'Wait for CI rerun to finish',taskType:'local_bash'},
  {taskId:'a2',toolUseId:'toolu_a2',description:'Find where usage chips render',taskType:'local_agent',subagentType:'Explore'}]}},pendingStart:false}));
window.qaPanels=[];useAppStore.setState({openSubagentPanel:t=>window.qaPanels.push(t)});
useAppStore.setState(s=>({sessions:{...s.sessions,dock:{...s.sessions[id],id:'dock',cwd:'/dock',projectCwd:'/dock',backgroundTasks:[{...s.sessions[id].backgroundTasks[0],description:'Watch dock CI'}]}}}));
window.qa={id,store:useAppStore,patch:patch=>useAppStore.setState(s=>({sessions:{...s.sessions,[id]:{...s.sessions[id],...patch}}}))};
const git={overview:{ok:true,hasRepo:true,repoRoot:'/tmp',branch:'feature/usage',totalChanges:2,insertions:42,deletions:8,hasUpstream:true,aheadCount:0,behindCount:0},refresh:async()=>{}};
function Harness(){
 useEffect(subscribeAppPreferences,[]);
 const session=useAppStore(s=>s.sessions[id]);
 const [dock,setDock]=React.useState(false);window.qa.setDock=setDock;
 const context={session,sessionId:id,contextKey:id,effectiveCwd:'/tmp',projectCwd:'/tmp'};
 return <AppearancePreferences><Tooltip.Provider><EnvironmentPanelProvider><div style={{height:'100vh',display:'flex',flexDirection:'column',justifyContent:'space-between',padding:20,background:'var(--bg-primary)',color:'var(--text-primary)'}}>
  <header className="flex justify-between items-center"><span>{dock?'Dock conversation':'Usage indicator'}</span>{dock ? <DockEnvironmentHub sessionId="dock"/> : <EnvironmentHub context={context} git={git} onOpenProjectPanel={()=>{}}/>}</header>
  <PromptInput sessionId={dock?'dock':id}/></div></EnvironmentPanelProvider></Tooltip.Provider></AppearancePreferences>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
`;
const preload=String.raw`
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('preferenceBridge',{
 getEnvironmentEditorLaunchers:async()=>[],
 getAppPreferences:()=>ipcRenderer.invoke('prefs:get'),setAppPreferences:p=>ipcRenderer.invoke('prefs:set',p),
 getTerminalShellOptions:async()=>[],
 getNotificationSettings:async()=>({}),setNotificationSettings:async p=>p,
 onAppPreferencesChanged:()=>()=>{},
});
`;
const main=String.raw`
const {app,BrowserWindow,ipcMain}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
app.setPath('userData',path.join(__dirname,'profile'));
const prefs=require(path.join(process.cwd(),'dist-electron/electron/libs/app-preferences.js'));
ipcMain.handle('prefs:get',()=>prefs.getAppPreferences());ipcMain.handle('prefs:set',(_,p)=>prefs.setAppPreferences(p));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({width:900,height:720,show:true,webPreferences:{backgroundThrottling:false,preload:path.join(__dirname,'preload.cjs')}});
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error'){errors.push(e.message);console.error(e.message);}});
 const js=c=>win.webContents.executeJavaScript(c,true);
 const until=async(c,label)=>{for(let i=0;i<100;i++){if(await js(c))return;await delay(100);}throw Error('Timed out: '+label);};
 const shot=async name=>{await delay(200);fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage()).toPNG());};
 const center=async s=>js('(()=>{const r=document.querySelector('+JSON.stringify(s)+').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()');
 const hover=async s=>{const p=await center(s);win.webContents.sendInputEvent({type:'mouseMove',...p});await delay(150);};
 const click=async s=>{const p=await center(s);win.webContents.sendInputEvent({type:'mouseMove',...p});win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...p});win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...p});await delay(200);};

 const hub='[aria-label="Open environment panel"]',peek='[data-testid="background-task-peek"]';
 const byText=t=>'document.evaluate('+JSON.stringify("//button[contains(., '"+t+"')]")+',document,null,9,null).singleNodeValue';
 const clickText=async t=>{const p=await js('(()=>{const r='+byText(t)+'.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()');win.webContents.sendInputEvent({type:'mouseMove',...p});win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...p});win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...p});await delay(200);};
 try{
  await win.loadURL(process.env.QA_URL);await until('!!document.querySelector('+JSON.stringify(hub)+')','Environment');
  assert.equal(await js('!!'+byText('Wait for CI rerun to finish')),false,'no composer chips');
  await js('qa.store.setState({mainBotSessionId:qa.id})');await delay(250);
  assert.equal(await js('!!'+byText('Wait for CI rerun to finish')),false,'no main bot composer list');
  await click(hub);await until('!!'+byText('Wait for CI rerun to finish'),'main bot tasks');
  assert.equal(await js('!!'+byText('Changes')),false,'main bot hides Git');await shot('main-bot');
  await click(hub);await js('qa.store.setState({mainBotSessionId:null})');await delay(250);
  await click(hub);await until('!!'+byText('Wait for CI rerun to finish'),'background rows');
  assert.equal(await js('document.body.innerText.includes("Subagents")'),false,'no duplicate agent');
  await shot('list');
  assert.equal(await js('window.qaReads.length'),0,'nothing is read while the peek is closed');
  await clickText('Wait for CI rerun to finish');
  await until('!!document.querySelector('+JSON.stringify(peek)+')?.innerText.includes("Open CI run on GitHub")','peek opens with the run link');
  const text=await js('document.querySelector('+JSON.stringify(peek)+').innerText');
  for(const part of ['$ gh pr checks 103 --watch','Running','4m','CI/Test & Build (macOS)','BubbleBrainBB/Aegis · run 18842391207','Show in transcript','Stop'])assert(text.includes(part),'peek shows '+part);
  assert.equal((text.match(/Open /g)||[]).length,1,'job URLs of one run fold into one link');
  assert.equal(await js('document.querySelectorAll("[data-testid=background-task-output] > span").length'),5,'the output tail, trailing newline dropped');
  // It follows the output while open.
  await js('window.qaOutput+="CI/Test & Build (macOS)\\tpass\\t5m3s\\thttps://github.com/BubbleBrainBB/Aegis/actions/runs/18842391207/job/53719921187\\n"');
  await until('document.querySelector("[data-testid=background-task-output]").innerText.includes("5m3s")','output refreshes');
  await shot('light-open');
  await clickText('Open CI run on GitHub');
  assert.deepEqual(await js('window.qaOpened'),['https://github.com/BubbleBrainBB/Aegis/actions/runs/18842391207'],'the run opens externally');
  win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await until('!document.querySelector('+JSON.stringify(peek)+')','Escape closes the peek');
  const reads=await js('window.qaReads.length');await delay(1500);
  assert.equal(await js('window.qaReads.length'),reads,'polling stops once closed');
  await js('qa.store.getState().setTheme("dark")');await until('document.documentElement.classList.contains("dark")','dark theme');
  await clickText('Wait for CI rerun to finish');await until('!!document.querySelector('+JSON.stringify(peek)+')','peek reopens');await delay(300);
  await shot('dark-open');
  await clickText('Find where usage chips render');
  await until('!!'+byText('Open subagent trace'),'agent details');await shot('agent');
  assert.equal(await js('document.querySelectorAll("[data-testid=background-task-peek]").length'),1,'switch replaces the command popup');
  await clickText('Open subagent trace');
  assert.deepEqual(await js('window.qaPanels'),['toolu_a2'],'subagent opens its panel');
  await js('qa.setDock(true)');await delay(250);
  assert.equal(await js('!!'+byText('Watch dock CI')),false,'no dock composer list');
  await click(hub);await until('!!'+byText('Watch dock CI'),'dock tasks');
  assert.equal(await js('!!'+byText('Wait for CI rerun to finish')),false,'main tasks stay out of dock');
  await until('document.body.innerText.includes("feature/dock")','dock branch');await shot('dock-list');
  await clickText('Watch dock CI');await until('!!'+byText('Open CI run on GitHub'),'dock output');await shot('dock');
  assert.equal(await js('qaReads.at(-1)'),'dock');await clickText('Stop');
  assert.equal(await js('qaEvents.some(e=>e.type==="session.stopBackgroundTask")'),false);
  await clickText('Confirm stop');
  assert.deepEqual(await js('qaEvents.filter(e=>e.type==="session.stopBackgroundTask").map(e=>e.payload)'),[{sessionId:'dock',taskId:'b1'}]);
  await js('qa.setDock(false)');await delay(250);await click(hub);
  await until('!!'+byText('Wait for CI rerun to finish'),'main tasks unaffected');
  await js('qa.patch({backgroundTasks:[]})');await until('!document.querySelector("section[aria-label=Background]")','empty section removed');
  await js('qa.patch({provider:"kimi",backgroundTasks:[{taskId:"k1",taskType:"local_bash",description:"Kimi command"}]})');
  await until('!!'+byText('Kimi command'),'Kimi row');const before=await js('qaReads.length');await clickText('Kimi command');
  assert.equal(await js('!!'+byText('Stop')),false);assert.equal(await js('qaReads.length'),before);
  await js('qa.store.setState({connected:false})');await until('document.body.innerText.includes("1 unknown")','disconnected');
  await js('qa.store.setState({connected:true});qa.patch({provider:"codex",backgroundTasks:[],messages:[{type:"assistant",message:{content:[{type:"tool_use",name:"Bash",id:"c",input:{command:"npm run dev"},execution:{background:true}}]}}]})');
  await until('document.body.innerText.includes("Reported")','Codex event');
  assert.equal(await js('document.querySelector("section[aria-label=Background]").innerText.includes("running")'),false);
  await js('qa.patch({provider:"deepseek",messages:[{type:"assistant",message:{content:[{type:"tool_use",name:"job_list",id:"j",input:{}}]}},{type:"user",message:{content:[{type:"tool_result",tool_use_id:"j",content:"bash-42 pending"}]}}]})');
  await until('!!'+byText('Background jobs'),'DeepSeek snapshot');await clickText('Background jobs');
  await until('document.body.innerText.includes("Last checked") && document.body.innerText.includes("bash-42 pending")','last query result');
  assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,captures:process.env.QA_CAPTURE}));app.exit(0);
 }catch(error){console.error(error);await shot('failure');app.exit(1);}
});
`;
let server;
try{
 await writeFile(path.join(tmp,'index.html'),'<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="./harness.tsx"></script></body></html>');
 await writeFile(path.join(tmp,'harness.tsx'),harness);await writeFile(path.join(tmp,'preload.cjs'),preload);await writeFile(path.join(tmp,'main.cjs'),main);
 server=await createServer({root,configFile:path.join(root,'vite.config.ts'),cacheDir:path.join(tmp,'.vite'),server:{host:'127.0.0.1',port:0,strictPort:false,watch:{ignored:['**/.aegis-design-qa/**']}}});await server.listen();
 const url=new URL(path.relative(root,tmp)+'/index.html',server.resolvedUrls.local[0]).href;
 await new Promise((resolve,reject)=>{
  const env={...process.env,QA_URL:url,QA_CAPTURE:path.join(root,'output/playwright/background-task-peek')};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(path.join(root,'node_modules/.bin/electron'),[path.join(tmp,'main.cjs')],{cwd:root,env,stdio:['ignore','pipe','pipe']});let out='';
  child.stdout.on('data',c=>{out+=c;process.stdout.write(c);});child.stderr.on('data',c=>process.stderr.write(c));
  const timeout=setTimeout(()=>{child.kill();reject(Error('Background task peek Electron test timed out'));},90000);
  child.on('error',reject);child.on('exit',code=>{clearTimeout(timeout);code===0&&out.includes('"ok":true')?resolve():reject(Error('Background task peek Electron test failed'));});
 });
}finally{await server?.close();await rm(tmp,{recursive:true,force:true});}
