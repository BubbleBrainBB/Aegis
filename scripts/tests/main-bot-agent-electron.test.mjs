import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// The agent Aegis (the main bot) runs on, rendered with the real components
// against a mocked main process: its first-run screen lists the agents, ready
// ones first and none disabled while the check runs, and starts it on the one
// picked; Settings → Bots shows that agent locked with Change… and the
// person's bots; the Change dialog marks the current agent, keeps agents that
// are not ready out of reach, shows "Handing off…" until the move is made and
// stays open when it fails; a failed turn's button opens the same dialog.
// QA_CAPTURE=<dir> saves screenshots.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const qaRoot = path.join(root, 'dev-fixtures');
await mkdir(qaRoot, { recursive: true });
const tmp = await mkdtemp(path.join(qaRoot, 'main-bot-agent-'));
const harness = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {Tooltip} from '@base-ui-components/react/tooltip';
import {Toaster} from 'sonner';
import {MainBotAgentSetup, MainBotAgentDialogHost, MainBotSwitchAgentButton} from '/src/ui/components/main-bot/MainBotAgent.tsx';
import {BotsSettingsContent} from '/src/ui/components/settings/BotsSettings.tsx';
import {useAppStore} from '/src/ui/store/useAppStore.ts';
import {useBotStore} from '/src/ui/store/useBotStore.ts';
import '/src/ui/index.css';
const a=useAppStore.getState();const draft=a.createDraftSession('/projects/coworker');const base=useAppStore.getState().sessions[draft];
const now=Date.now();
const session=(id,provider,extra={})=>({...base,id,isDraft:false,title:id,cwd:'/projects/coworker',projectCwd:'/projects/coworker',provider,model:null,messages:[],permissionRequests:[],status:'idle',updatedAt:now,createdAt:now,...extra});
useAppStore.setState({mainBotSessionId:'main',showSettings:true,sessions:{main:session('main','claude',{isChat:true}),'hano-dm':session('hano-dm','codex',{isChat:true})}});
useBotStore.setState({loaded:true,bots:[{id:'b-hano',name:'Hano',role:'Developer',sessionId:'hano-dm',avatarShape:'circle',avatarColor:'blue',instructions:'',folder:'/tmp/hano',createdAt:now,updatedAt:now}],tasks:[]});
window.qa={app:useAppStore};
function Harness(){
 return <Tooltip.Provider><div style={{display:'flex',gap:24,minHeight:'100vh',background:'var(--bg-primary)'}}>
  <div data-qa="setup" style={{width:620,display:'flex'}}><MainBotAgentSetup/></div>
  <div style={{flex:1,padding:'24px 0'}}>
   <div data-qa="settings" className="settings-standard" style={{maxWidth:640}}><BotsSettingsContent/></div>
   <div data-qa="failed" style={{marginTop:24}}><MainBotSwitchAgentButton/></div>
  </div>
  <MainBotAgentDialogHost/>
  <Toaster/>
 </div></Tooltip.Provider>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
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
 ipcMain.handle('get-session-organization',()=>({sessions:{},sections:[],projectSources:{}}));
 ipcMain.handle('get-app-preferences',()=>({mainBotProvider:'claude',mainBotAgentChosen:false}));
 // The agents on this Mac: answered only once the test lets it, so the list is seen while the check runs.
 const entry=(provider,title,state)=>({provider,title,state,version:null,summary:state,detail:null,installCommand:null,canAutoInstall:false,loginCommand:null,docsUrl:null,checkedAt:Date.now()});
 const report={checkedAt:Date.now(),readyCount:11,entries:[
  entry('claude','Claude Code','ready'),entry('codex','Codex CLI','ready'),entry('opencode','OpenCode','login_required'),entry('kimi','Kimi Code','ready'),
  entry('grok','Grok Build','not_installed'),entry('pi','Pi','ready'),entry('qoder','Qoder','ready'),entry('bubble','Bubble','ready'),
  entry('deepseek','DeepSeek Harness','ready'),entry('devin','Devin','ready'),entry('mimo','MiMo Code','ready'),entry('minimax','MiniMax Code','ready'),entry('antigravity','Antigravity','ready'),
 ]};
 let releaseDirectory;const directory=new Promise(r=>{releaseDirectory=r});
 ipcMain.handle('get-agent-runtime-directory',()=>directory.then(()=>report));
 // Moves of Aegis: each answered as the test says, the second held until it lets it go.
 const moves=[];let releaseMove;
 const answers=[
  async(provider)=>({ok:true,session:{id:'main',provider,model:null}}),
  (provider)=>new Promise(r=>{releaseMove=()=>r({ok:true,session:{id:'main',provider,model:null}})}),
  async()=>({ok:false,error:'Wait for Aegis to finish its current reply before switching its agent.'}),
 ];
 ipcMain.handle('main-bot-set-provider',(_e,provider)=>{moves.push(provider);return answers[moves.length-1](provider)});
 const win=new BrowserWindow({width:1300,height:900,show:true,webPreferences:{backgroundThrottling:false,preload:path.join(root,'dist-electron/electron/preload.cjs')}});
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const until=(cond,ms=5000)=>js('new Promise((r,j)=>{const end=Date.now()+'+ms+';const t=()=>('+cond+')?r(true):Date.now()>end?j(new Error("timed out: '+cond.replace(/"/g,"'")+'")):setTimeout(t,50);t()})');
 const screenshot=async name=>{if(!process.env.QA_CAPTURE)return;fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG())};
 const rows=(scope)=>js('[...document.querySelectorAll("'+scope+' [data-main-bot-agent]")].map(e=>[e.dataset.mainBotAgent,e.disabled,e.getAttribute("aria-checked")==="true"])');
 const startLabel='[...document.querySelectorAll("[data-qa=setup] button")].find(b=>b.textContent.startsWith("Start"))';
 const dialog='[data-main-bot-agent-dialog]';
 const switchButton='document.querySelector("[data-main-bot-agent-switch]")';
 try{
  await win.loadURL(process.env.QA_URL);
  await until('document.querySelector("[data-main-bot-agent-setup] [data-main-bot-agent]")');

  // First run, while the agents are still being looked at: the first five in their usual order, none disabled, the first picked.
  assert.deepEqual(await rows('[data-qa=setup]'),[['claude',false,true],['codex',false,false],['opencode',false,false],['kimi',false,false],['grok',false,false]]);
  assert.equal(await js(startLabel+'.textContent'),'Start with Claude Code');
  assert.equal(await js(startLabel+'.disabled'),false,'Start works before the check is back');
  assert.equal(await js('document.querySelector("[data-main-bot-agent-setup] h1").textContent'),'Choose Aegis’s agent');

  // Once the check is back: ready agents first, the rest behind "N more", where those not ready say why and cannot be picked.
  await js('0');releaseDirectory();
  await until('document.querySelector("[data-qa=setup] [data-main-bot-agent=pi]")');
  assert.deepEqual((await rows('[data-qa=setup]')).map(r=>r[0]),['claude','codex','kimi','pi','qoder']);
  assert.match(await js('[...document.querySelectorAll("[data-qa=setup] button")].find(b=>/more$/.test(b.textContent)).textContent'),/8 more$/);
  await js('[...document.querySelectorAll("[data-qa=setup] button")].find(b=>/more$/.test(b.textContent)).click()');
  await until('document.querySelector("[data-qa=setup] [data-main-bot-agent=grok]")');
  const notReady=await js('["opencode","grok"].map(p=>{const e=document.querySelector("[data-qa=setup] [data-main-bot-agent="+p+"]");return [p,e.disabled,e.textContent]})');
  assert.deepEqual(notReady,[['opencode',true,'OpenCodeNot signed in'],['grok',true,'Grok BuildNot installed']]);
  await screenshot('1-setup');

  // Picking another agent names it on the button; Start moves Aegis there, and its conversation shows the new agent.
  await js('document.querySelector("[data-qa=setup] [data-main-bot-agent=codex]").click()');
  assert.equal(await js(startLabel+'.textContent'),'Start with Codex');
  await js(startLabel+'.click()');
  await until('window.qa.app.getState().sessions.main.provider==="codex"');
  assert.deepEqual(moves,['codex']);

  // Settings → Bots: the agent Aegis runs on, locked, with Change…; the person's bots with the agent each runs on.
  await until('document.querySelector("[data-main-bot-agent-value=codex]")');
  assert.equal(await js('document.querySelector("[data-main-bot-agent-value]").textContent'),'Codex');
  assert.equal(await js('!!document.querySelector("[data-main-bot-agent-value] svg")'),true,'a lock leads the agent');
  assert.deepEqual(await js('[...document.querySelectorAll("[data-qa=settings] [data-settings-bot]")].map(e=>[e.dataset.settingsBot,e.textContent])'),[['b-hano','HanoDeveloperCodex']]);
  assert.equal(await js('[...document.querySelectorAll("[data-qa=settings] button")].some(b=>b.textContent==="New bot")'),true);
  await screenshot('2-settings-bots');

  // Change…: the current agent is marked and cannot be picked, nor can one that is not ready; the first other ready one is picked.
  await js('document.querySelector("[data-main-bot-agent-change]").click()');
  await until('document.querySelector("'+dialog+'")');
  const inDialog=await rows(dialog);
  assert.deepEqual(inDialog.find(r=>r[0]==='codex'),['codex',true,false]);
  assert.match(await js('document.querySelector("'+dialog+' [data-main-bot-agent=codex]").textContent'),/Current$/);
  assert.deepEqual(inDialog.filter(r=>r[2]).map(r=>r[0]),['claude']);
  assert.deepEqual(inDialog.filter(r=>r[1]).map(r=>r[0]).sort(),['codex','grok','opencode']);
  assert.equal(await js(switchButton+'.textContent'),'Switch to Claude Code');
  await js('document.querySelector("'+dialog+' [data-main-bot-agent=bubble]").click()');
  assert.equal(await js(switchButton+'.textContent'),'Switch to Bubble');
  await screenshot('3-change-dialog');

  // Switch: "Handing off…" and nothing to press while the agent it leaves writes its handoff; closed once Aegis runs on the new one.
  await js(switchButton+'.click()');
  await until(switchButton+'.textContent==="Handing off…"');
  assert.equal(await js(switchButton+'.disabled'),true);
  assert.equal(await js('[...document.querySelectorAll("'+dialog+' button")].find(b=>b.textContent==="Cancel").disabled'),true);
  await screenshot('4-handing-off');
  releaseMove();
  await until('!document.querySelector("'+dialog+'")');
  assert.deepEqual(moves,['codex','bubble']);
  assert.equal(await js('window.qa.app.getState().sessions.main.provider'),'bubble');
  await until('document.querySelector("[data-main-bot-agent-value=bubble]")');

  // A failed turn's button opens the same dialog; a move that is refused says why and leaves it open.
  await js('document.querySelector("[data-qa=failed] [data-main-bot-switch-agent]").click()');
  await until('document.querySelector("'+dialog+'")');
  assert.match(await js('document.querySelector("'+dialog+' [data-main-bot-agent=bubble]").textContent'),/Current$/);
  await js(switchButton+'.click()');
  await until('document.body.textContent.includes("Wait for Aegis to finish its current reply")');
  assert.equal(await js('!!document.querySelector("'+dialog+'")'),true,'the dialog stays open');
  assert.equal(await js(switchButton+'.disabled'),false,'and can be tried again');
  assert.equal(await js('window.qa.app.getState().sessions.main.provider'),'bubble','Aegis stays where it was');
  await js('[...document.querySelectorAll("'+dialog+' button")].find(b=>b.textContent==="Cancel").click()');
  await until('!document.querySelector("'+dialog+'")');
  assert.equal(moves.length,3);

  // A bot's row opens its settings page: its agent locked, the model and level its new tasks run on, Save and Cancel off until a change.
  await js('document.querySelector("[data-settings-bot=b-hano]").click()');
  await until('document.querySelector("[data-bot-settings=b-hano]")');
  assert.equal(await js('document.querySelector("[data-bot-settings-agent]").dataset.botSettingsAgent'),'codex');
  assert.equal(await js('!!document.querySelector("[data-bot-settings-model]")'),true);
  assert.equal(await js('document.querySelector("[data-bot-settings-save]").disabled'),true);
  assert.equal(await js('document.querySelector("[data-bot-settings-cancel]").disabled'),true);
  assert.equal(await js('window.qa.app.getState().showSettings'),true);
  await screenshot('5-bot-settings');
  // Open conversation goes to it and leaves Settings.
  await js('document.querySelector("[data-bot-open-conversation]").click()');
  await until('window.qa.app.getState().activeSessionId==="hano-dm"');
  assert.equal(await js('window.qa.app.getState().showSettings'),false);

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
    child.stdout.on('data', (c) => { out += c; process.stdout.write(c); });
    child.stderr.on('data', (c) => { err += c; process.stderr.write(c); });
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Timed out\n' + out + '\n' + err)); }, 120000);
    child.on('error', reject);
    child.on('exit', (code) => { clearTimeout(timeout); code === 0 && out.includes('"ok":true') ? resolve() : reject(new Error(out + '\n' + err)); });
  });
  console.log('Main bot agent Electron regression passed');
} finally { await server?.close(); await rm(tmp, { recursive: true, force: true }); }
