import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// The Automations page, rendered with the real component against fixtures:
// each row says who runs it, a bot (its face, name and role, and no project)
// or an agent in a project; how it stands, with one that Aegis paused saying
// why; and the dialog picks who runs it in one control, bots first, with no
// project or model to pick once a bot does. The page is a full page: the task
// sidebar steps aside for it, as it does for Design.
// QA_CAPTURE=<dir> saves screenshots.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const qaRoot = path.join(root, 'dev-fixtures');
await mkdir(qaRoot, { recursive: true });
const tmp = await mkdtemp(path.join(qaRoot, 'automations-ui-'));
const harness = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {Tooltip} from '@base-ui-components/react/tooltip';
import {Toaster} from 'sonner';
import {AutomationsView} from '/src/ui/components/AutomationsView.tsx';
import {useAppStore} from '/src/ui/store/useAppStore.ts';
import {useDesignStore} from '/src/ui/store/useDesignStore.ts';
import {sidebarShowsCollapsed, toggleSidebar} from '/src/ui/store/sidebar-collapse.ts';
import {usePageStore} from '/src/ui/store/usePageStore.ts';
import '/src/ui/index.css';
useAppStore.setState({projectCwd:'/projects/coworker'});
window.qa={app:useAppStore,pages:usePageStore,collapsed:()=>sidebarShowsCollapsed(useAppStore.getState(),useDesignStore.getState()),toggleSidebar};
createRoot(document.getElementById('root')).render(<Tooltip.Provider><div style={{display:'flex',height:'100vh',background:'var(--bg-primary)'}}><AutomationsView/><Toaster/></div></Tooltip.Provider>);
`;
const main = `
const {app,BrowserWindow,ipcMain}=require('electron');
const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
app.setPath('userData',path.join(__dirname,'profile'));fs.mkdirSync(app.getPath('userData'),{recursive:true});
const root=process.env.QA_ROOT;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 ipcMain.on('get-ui-resume-state-sync',e=>{e.returnValue=null});ipcMain.on('renderer-state:get-all-sync',e=>{e.returnValue={}});ipcMain.on('save-ui-resume-state-sync',e=>{e.returnValue=true});
 ipcMain.on('renderer-state:set',()=>{});ipcMain.handle('set-theme',()=>{});
 ipcMain.handle('get-app-preferences',()=>({}));
 ipcMain.handle('get-recent-cwds',()=>['/projects/coworker','/projects/my-coding-agent']);
 const at=Date.now();
 const bot=(id,sessionId,name,role,avatarShape,avatarColor)=>({id,sessionId,name,role,instructions:'',avatarShape,avatarColor,folder:'/Users/me/Documents/Aegis/Bots/'+name.toLowerCase(),createdAt:at,updatedAt:at});
 const bots=[bot('b1','ada','Ada','Developer','squircle','blue'),bot('b2','release','Release','Releases','circle','orange'),bot('b3','scout','Scout','Researcher','blob','green')];
 ipcMain.handle('bots-list',()=>bots);ipcMain.handle('bots-tasks',()=>[]);
 const automation=(id,name,extra)=>({id,name,projectCwd:'',prompt:'In coworker, look at CI on master.',schedule:{kind:'daily',timeOfDay:'09:00'},runtime:{provider:'claude',model:null},botId:null,enabled:true,pausedReason:null,nextRunAt:at+3600000,lastRunAt:null,lastRunStatus:null,lastRunSessionId:null,runCount:0,failureCount:0,createdAt:at,updatedAt:at,...extra});
 const automations=[
  automation('a1','Morning check',{botId:'b2',lastRunStatus:'completed',lastRunSessionId:'old-run',runCount:12}),
  automation('a2','New issues',{botId:'b3',schedule:{kind:'interval',intervalMinutes:120},lastRunStatus:'completed',lastRunSessionId:'run-2',runCount:31,failureCount:1}),
  automation('a3','Docs links',{botId:'b1',schedule:{kind:'weekly',dayOfWeek:1,timeOfDay:'18:30'},enabled:false,nextRunAt:null,pausedReason:'Paused after 3 failed runs',lastRunStatus:'failed',runCount:5,failureCount:3}),
  automation('a4','Dependency check',{projectCwd:'/projects/my-coding-agent',runtime:{provider:'codex',model:null},schedule:{kind:'weekly',dayOfWeek:1,timeOfDay:'11:00'},lastRunStatus:'completed',runCount:4}),
  automation('a5','Never yet',{projectCwd:'/projects/coworker',runtime:{provider:'claude',model:'opus'},schedule:{kind:'interval',intervalMinutes:45}}),
 ];
 const runs=[{id:'r1',automationId:'a1',sessionId:'live-run',status:'running',error:null,startedAt:at,finishedAt:null,createdAt:at}];
 const snapshot=()=>({automations,recentRuns:runs});
 ipcMain.handle('get-automations',()=>snapshot());
 const saved=[];const toggled=[];const ran=[];
 ipcMain.handle('save-automation',(_e,input)=>{saved.push(input);const made=automation(input.id||'a9',input.name,{prompt:input.prompt,schedule:input.schedule,botId:input.botId||null,projectCwd:input.botId?'':input.projectCwd,runtime:input.runtime||{provider:'claude',model:null},enabled:input.enabled!==false});const i=automations.findIndex(a=>a.id===made.id);if(i>=0)automations[i]=made;else automations.push(made);return made});
 ipcMain.handle('set-automation-enabled',(_e,id,enabled)=>{toggled.push([id,enabled]);const a=automations.find(x=>x.id===id);a.enabled=enabled;a.pausedReason=null;return a});
 ipcMain.handle('run-automation-now',(_e,id)=>{ran.push(id);return {ok:true,sessionId:'started-'+id}});
 const win=new BrowserWindow({width:1280,height:860,show:true,webPreferences:{backgroundThrottling:false,preload:path.join(root,'dist-electron/electron/preload.cjs')}});
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const screenshot=async name=>{if(!process.env.QA_CAPTURE)return;fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage(undefined,{stayHidden:true})).toPNG())};
 const type=(selector,text)=>js('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');const proto=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:el.tagName==="SELECT"?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,"value").set.call(el,'+JSON.stringify(text)+');el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}))})()');
 const until=async(code,label)=>{for(let i=0;i<80;i++){if(await js(code))return;await delay(50)}throw new Error('Timed out: '+label)};
 const fields=()=>js('[...document.querySelectorAll("[data-automation-dialog] [data-automation-field]")].map(e=>e.dataset.automationField)');
 const pick=async option=>{
  await js('document.querySelector("[data-automation-run-by-trigger]").click()');
  await until('!!document.querySelector("[data-automation-run-by-menu]")','the Run by list opens');
  await js('document.querySelector(\\'[data-automation-run-by-option="'+option+'"]\\').click()');
  await until('!document.querySelector("[data-automation-run-by-menu]")','the Run by list closes');await delay(100);
 };
 try{
  await win.loadURL(process.env.QA_URL);
  await until('document.querySelectorAll("[data-automation-row]").length===5&&!!document.querySelector("[data-automation-row] [data-bot-avatar]")','the rows');await delay(300);
  await screenshot('automations');

  // Each row says who runs it: a bot, with its face, name and role and no project; or an agent, its model and its project.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-automation-row]")].map(e=>[e.querySelector("button").textContent,e.querySelector("[data-automation-run-by]").textContent,(e.querySelector("[data-automation-run-by] [data-bot-avatar]")||{dataset:{}}).dataset.botAvatar||null])'),[
   ['Morning check','ReleaseReleases','circle:orange'],
   ['New issues','ScoutResearcher','blob:green'],
   ['Docs links','AdaDeveloper','squircle:blue'],
   ['Dependency check','CodexDefault modelmy-coding-agent',null],
   ['Never yet','Claude Codeopuscoworker',null],
  ]);
  // When it runs, in words; and when next.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-automation-row]")].map(e=>e.children[1].firstElementChild.textContent)'),['Daily 9:00 AM','Every 2 hours','Mondays 6:30 PM','Mondays 11:00 AM','Every 45 minutes']);
  assert.equal(await js('document.querySelectorAll("[data-automation-row]")[2].children[1].lastElementChild.textContent'),'Next: Not scheduled');
  // How it stands: running now, how the last run ended, and why Aegis paused one, in the warning color.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-automation-standing]")].map(e=>[e.firstElementChild.textContent,e.lastElementChild.textContent,e.lastElementChild.className.includes("warning")])'),[
   ['Running now','Runs 12 · Failures 0',false],
   ['Completed','Runs 31 · Failures 1',false],
   ['Failed','Paused after 3 failed runs',true],
   ['Completed','Runs 4 · Failures 0',false],
   ['Never run','Runs 0 · Failures 0',false],
  ]);
  assert.equal(await js('!!document.querySelector("[data-automation-standing] .animate-spin")'),true);
  // The run that is going is the one its row opens, not the one before it.
  await js('document.querySelector("[data-automation-standing]").click()');await delay(100);
  assert.equal(await js('window.qa.app.getState().activeSessionId'),'live-run');
  // One Aegis paused is enabled again from its row.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-automation-row]")].map(e=>[...e.lastElementChild.querySelectorAll("button")].find(b=>/Pause|Enable/.test(b.textContent)).textContent)'),['Pause','Pause','Enable','Pause','Pause']);

  // Add: a title and the fields, nothing said beside them. An agent runs it in a project, on a model.
  await js('[...document.querySelectorAll("header button")].find(b=>b.textContent.trim()==="Add").click()');
  await until('!!document.querySelector("[data-automation-dialog]")','the dialog');await delay(150);
  assert.equal(await js('document.querySelector("[data-automation-dialog] h2").textContent'),'Add automation');
  assert.equal(await js('document.querySelector("[data-automation-dialog] h2").parentElement.querySelectorAll("p").length'),0,'no description under the title');
  assert.equal(await js('getComputedStyle(document.querySelector("[data-automation-dialog] h2").parentElement).borderBottomWidth'),'0px','no rule under the title');
  assert.deepEqual(await fields(),['Name','Run by','Model','Project','Prompt','Schedule']);
  assert.equal(await js('document.querySelector("[data-automation-run-by-trigger]").textContent'),'Claude Code');
  // Run by: one list, the bots first with face, name and role, then the agents.
  await js('document.querySelector("[data-automation-run-by-trigger]").click()');
  await until('!!document.querySelector("[data-automation-run-by-menu]")','the Run by list');await delay(150);
  assert.deepEqual(await js('[...document.querySelectorAll("[data-automation-run-by-menu] [data-automation-run-by-option]")].map(e=>[e.dataset.automationRunByOption,e.textContent])'),[
   ['bot:b1','AdaDeveloper'],['bot:b2','ReleaseReleases'],['bot:b3','ScoutResearcher'],
   ['agent:claude','Claude Code'],['agent:codex','Codex'],['agent:kimi','Kimi'],['agent:grok','Grok'],['agent:opencode','OpenCode'],
  ]);
  assert.match(await js('document.querySelector("[data-automation-run-by-menu]").textContent'),/^BotsAda.*AgentsClaude Code/);
  await screenshot('run-by-list');
  await js('document.querySelector(\\'[data-automation-run-by-option="bot:b2"]\\').click()');
  await until('!document.querySelector("[data-automation-run-by-menu]")','the list closes');await delay(100);
  // A bot runs it: no project and no model to pick.
  assert.deepEqual(await fields(),['Name','Run by','Prompt','Schedule']);
  assert.equal(await js('document.querySelector("[data-automation-run-by-trigger]").textContent'),'ReleaseReleases');
  assert.equal(await js('document.querySelector("[data-automation-run-by-trigger] [data-bot-avatar]").dataset.botAvatar'),'circle:orange');
  await type('[data-automation-dialog] input','Evening check');
  await type('[data-automation-dialog] textarea','In coworker, look at the open pull requests.');
  await screenshot('add-dialog');
  await js('[...document.querySelectorAll("[data-automation-dialog] button")].find(b=>b.textContent.trim()==="Add").click()');
  await until('!document.querySelector("[data-automation-dialog]")','saved: the dialog closes');
  // What is saved names the bot, and neither a project nor an agent.
  assert.deepEqual(JSON.parse(JSON.stringify(saved[0])),{name:'Evening check',prompt:'In coworker, look at the open pull requests.',enabled:true,schedule:{kind:'daily',timeOfDay:'09:00'},botId:'b2'});
  await until('document.querySelectorAll("[data-automation-row]").length===6','the new row');

  // Edit one a bot runs: it opens on its bot; handing it to an agent brings the project and the model back.
  await js('document.querySelectorAll("[data-automation-row]")[2].querySelector("button[aria-label=Edit]").click()');
  await until('!!document.querySelector("[data-automation-dialog]")','the dialog');await delay(150);
  assert.equal(await js('document.querySelector("[data-automation-dialog] h2").textContent'),'Edit automation');
  assert.equal(await js('document.querySelector("[data-automation-run-by-trigger]").textContent'),'AdaDeveloper');
  assert.deepEqual(await fields(),['Name','Run by','Prompt','Schedule']);
  await pick('agent:codex');
  assert.deepEqual(await fields(),['Name','Run by','Model','Project','Prompt','Schedule']);
  assert.equal(await js('document.querySelector("[data-automation-run-by-trigger]").textContent'),'Codex');
  assert.equal(await js('document.querySelector("[data-automation-field=Project] select").value'),'/projects/coworker','the project in front, when it had none');
  await js('[...document.querySelectorAll("[data-automation-dialog] button")].find(b=>b.textContent.trim()==="Save").click()');
  await until('!document.querySelector("[data-automation-dialog]")','saved');
  assert.deepEqual([saved[1].id,saved[1].botId,saved[1].projectCwd,saved[1].runtime.provider],['a3',null,'/projects/coworker','codex']);

  // A full page: the task sidebar steps aside for it whatever its saved state, opening it lasts for the visit, and Home has it as saved.
  assert.equal(await js('window.qa.app.getState().sidebarCollapsed'),false);
  await js('window.qa.app.getState().setActiveWorkspace("automations")');
  assert.equal(await js('window.qa.collapsed()'),true);
  await js('window.qa.toggleSidebar()');
  assert.equal(await js('window.qa.collapsed()'),false);
  assert.equal(await js('window.qa.app.getState().sidebarCollapsed'),false,'the saved state is left alone');
  await js('window.qa.app.getState().setActiveWorkspace("chat")');
  assert.equal(await js('window.qa.collapsed()'),false);
  await js('window.qa.app.getState().setActiveWorkspace("automations")');
  assert.equal(await js('window.qa.collapsed()'),true,'the next visit starts folded again');

  // Pages is a full page too, but it is moved around in through the sidebar: opened there, it is open on the next visit.
  const visit=async(workspace)=>{await js('window.qa.app.getState().setActiveWorkspace("'+workspace+'")');return js('window.qa.collapsed()')};
  assert.equal(await visit('pages'),true,'Pages starts folded');
  await js('window.qa.toggleSidebar()');
  assert.equal(await js('window.qa.collapsed()'),false);
  assert.equal(await js('window.qa.app.getState().sidebarCollapsed'),false,'the saved state of Home is left alone');
  assert.equal(await visit('chat'),false);
  assert.equal(await visit('pages'),false,'Pages has the sidebar as it was left');
  assert.equal(await visit('automations'),true,'opening it in Pages opens it nowhere else');
  assert.equal(await visit('pages'),false);
  assert.equal(await js('window.qa.pages.persist.getOptions().partialize(window.qa.pages.getState()).sidebarOpen'),true,'and it is saved with the rest of Pages');
  await js('window.qa.toggleSidebar()');
  assert.equal(await visit('chat'),false);
  assert.equal(await visit('pages'),true,'folded there, it stays folded');
  await js('window.qa.app.getState().setActiveWorkspace("automations")');

  assert.deepEqual(errors.filter(e=>!/No handler registered|Unable to load preload|ENOENT/.test(e)),[]);
  console.log(JSON.stringify({ok:true}));
  app.exit(0);
 }catch(e){console.error(e);console.error(errors);await screenshot('failure');app.exit(1)}
});
`;
let server;
try {
  await writeFile(path.join(tmp, 'index.html'), '<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="./harness.tsx"></script></body></html>');
  await writeFile(path.join(tmp, 'harness.tsx'), harness);
  await writeFile(path.join(tmp, 'main.cjs'), main);
  server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), cacheDir: path.join(tmp, 'vite-cache'), server: { host: '127.0.0.1', port: 0, strictPort: false } });
  await server.listen();
  const url = new URL(path.relative(root, tmp) + '/index.html', server.resolvedUrls.local[0]).href;
  await new Promise((resolve, reject) => {
    const env = { ...process.env, QA_ROOT: root, QA_URL: url, DEV_SERVER_URL: server.resolvedUrls.local[0] };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(process.env.QA_ELECTRON_EXECUTABLE || path.join(root, 'node_modules/.bin/electron'), [path.join(tmp, 'main.cjs')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Timed out\n' + out + '\n' + err)); }, 120000);
    child.on('error', reject);
    child.on('exit', (code) => { clearTimeout(timeout); code === 0 && out.includes('"ok":true') ? resolve() : reject(new Error(out + '\n' + err.split('\n').filter((line) => !/No handler registered|browser_init|events:/.test(line)).join('\n'))); });
  });
  console.log('Automations UI Electron regression passed');
} finally { await server?.close(); await rm(tmp, { recursive: true, force: true }); }
