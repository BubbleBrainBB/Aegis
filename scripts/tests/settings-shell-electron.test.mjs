// Settings in the full app, Codex-style: the rail stays, the sidebar panel
// holds the Settings nav and the page sits on the main sheet like any other
// section. Back (button or shortcut) leaves Settings for the view you came
// from and Forward is off; a search or a revealed result lasts one visit; the
// title bar has no sidebar toggle and a collapsed sidebar opens for Settings,
// then collapses again after; at the window's minimum width nothing overflows.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';

const root = process.cwd();
await mkdir(path.join(root, '.aegis-design-qa'), { recursive: true });
const tmp = await mkdtemp(path.join(root, '.aegis-design-qa/settings-shell-'));
const capture = path.join(root, 'output/playwright/settings-shell');

const harness = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {AppearancePreferences} from '/src/ui/components/AppearancePreferences';
import {App} from '/src/ui/App';
import {useAppStore} from '/src/ui/store/useAppStore';
import '/src/ui/index.css';
window.addEventListener('blur',e=>e.stopImmediatePropagation(),true);
window.qa={app:useAppStore,seed(){
 const a=useAppStore.getState();const draft=a.createDraftSession('/projects/coworker');const base=useAppStore.getState().sessions[draft];
 const now=Date.now();
 useAppStore.setState({connected:true,sessionsLoaded:true,sidebarCollapsed:false,sidebarWidth:280,activeSessionId:'s1',sessions:{s1:{...base,id:'s1',isDraft:false,title:'Fix the relay',cwd:'/projects/coworker',projectCwd:'/projects/coworker',provider:'claude',messages:[],permissionRequests:[],status:'completed',updatedAt:now,createdAt:now}}});
 useAppStore.getState().setTheme('light');
}};
createRoot(document.getElementById('root')).render(<AppearancePreferences><App/></AppearancePreferences>);
`;

const main = String.raw`
const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
app.setPath('userData',path.join(__dirname,'profile'));fs.mkdirSync(app.getPath('userData'),{recursive:true});
const root=process.env.QA_ROOT;const delay=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 ipcMain.on('get-ui-resume-state-sync',e=>{e.returnValue=null});ipcMain.on('renderer-state:get-all-sync',e=>{e.returnValue={'aegis-onboarding-complete':'1'}});ipcMain.on('save-ui-resume-state-sync',e=>{e.returnValue=true});
 ipcMain.on('renderer-state:set',()=>{});ipcMain.handle('set-theme',()=>{});
 // Appearance asks this synchronously. A synchronous call nobody answers leaves the page
 // blocked until the main process happens to collect the event, which can be never.
 ipcMain.on('get-window-glass-sync',e=>{e.returnValue={supported:false,active:false}});
 ipcMain.handle('get-session-organization',()=>({sessions:{},sections:[],projectSources:{}}));
 ipcMain.handle('list-sidebar-pull-requests',()=>({}));
 ipcMain.handle('get-agent-runtime-directory',()=>({entries:[],readyCount:1,checkedAt:Date.now()}));
 ipcMain.handle('get-user-profile',()=>({displayName:'Chengsheng',handle:'chengsheng'}));
 ipcMain.handle('get-environment-editor-launchers',()=>[]);ipcMain.handle('get-terminal-shell-options',()=>[{value:'system',label:'System default'}]);
 // What the General page reads, so its screenshots show the page rather than load errors.
 const prefs=require(path.join(root,'dist-electron/electron/libs/app-preferences.js'));
 ipcMain.handle('get-app-preferences',()=>prefs.getAppPreferences());ipcMain.handle('get-app-version',()=>'0.0.0');
 ipcMain.handle('get-notification-settings',()=>({enabled:true,onlyWhenUnfocused:true,inputRequired:true,approvalRequired:true}));
 const prs=['Update the navigation','Fix the file tree'].map((title,i)=>({id:'test/repo#'+(i+1),repo:'test/repo',number:i+1,title,author:'reviewer',isDraft:false,state:'OPEN',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),role:i?'reviewing':'authored',url:'https://github.com/test/repo/pull/'+(i+1),headRefName:'fix/navigation',baseRefName:'main',additions:2,deletions:4}));
 ipcMain.handle('pull-requests-list',()=>({prs,fetchedAt:Date.now(),cached:false}));
 ipcMain.handle('pull-requests-detail',(_,q)=>({...prs[q.number-1],body:'Keep the selected file visible when switching between the summary and the diff.',comments:[{author:'reviewer',kind:'comment',createdAt:prs[0].createdAt,body:'Verified the sidebar keeps the selected file after switching tabs.'}],commentCount:1,reviewers:[],checks:{state:'success',summary:'Checks successful',items:[{name:'build-and-deploy',state:'passed'},{name:'astro-verify',state:'passed'}]}}));
 ipcMain.handle('pull-requests-commits',()=>({commits:['Start the file tree','Keep the selected file visible'].map((messageHeadline,i)=>({oid:'abcd123'+i,author:'reviewer',authoredDate:prs[0].createdAt,messageHeadline}))}));
 ipcMain.handle('pull-requests-diff',()=>({diff:'diff --git a/sidebar.ts b/sidebar.ts\n--- a/sidebar.ts\n+++ b/sidebar.ts\n@@ -1 +1 @@\n-old\n+new\n'}));

 const win=new BrowserWindow({width:1280,height:820,show:true,titleBarStyle:'hidden',trafficLightPosition:{x:15,y:15},webPreferences:{backgroundThrottling:false,preload:path.join(root,'dist-electron/electron/preload.cjs')}});
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const until=async(code,label)=>{for(let i=0;i<120;i++){if(await js(code))return;await delay(75)}throw new Error('Timed out: '+label)};
 const click=async sel=>{await js('document.querySelector('+JSON.stringify(sel)+').click()');await delay(200)};
 const key=async(keyCode,modifiers=[])=>{win.webContents.sendInputEvent({type:'keyDown',keyCode,modifiers});win.webContents.sendInputEvent({type:'keyUp',keyCode,modifiers});await delay(200)};
 const capture=async(tries=5)=>{try{return await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})}catch(error){if(tries<=1)throw error;await delay(300);return capture(tries-1)}};
 const shot=async name=>{await delay(200);fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await capture()).toPNG())};
 const state=()=>js('(()=>{const s=qa.app.getState();return {settings:s.showSettings,workspace:s.activeWorkspace}})()');
 const openSettings=async()=>{await js('qa.app.getState().setShowSettings(true)');await until('!!document.querySelector("[data-settings-nav]")','Settings nav')};
 const settingsNav=label=>'[...document.querySelectorAll("[data-settings-nav] nav button")].find(b=>b.textContent==='+JSON.stringify(label)+')';
 const typeSearch=async value=>{await js('(()=>{const el=document.querySelector("[aria-label=\\"Search settings\\"]");el.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,'+JSON.stringify(value)+');el.dispatchEvent(new Event("input",{bubbles:true}))})()');await delay(200)};
 const back='button[aria-label="Back"]',forward='button[aria-label="Forward"]';
 try{
  await win.loadURL(process.env.QA_URL);
  try{win.webContents.debugger.attach('1.3')}catch{}
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  await until('!!window.qa','renderer');await delay(800);await js('qa.seed()');await delay(400);
  await until('!!document.querySelector("nav[aria-label=Sections]")','rail');

  // History with somewhere to go forward: My Tasks → Pull Requests, then back to My Tasks.
  await js('[...document.querySelectorAll(".aegis-sidebar button")].find(b=>b.getAttribute("aria-label")==="My Tasks").click()');await until('qa.app.getState().activeWorkspace==="tasks"','My Tasks');
  // Active's tasks scroll in the drawer at the bottom of the Home panel, apart from the Bots above it.
  const taskList='document.querySelector("[data-active-scroll-region]")';
  await js('(()=>{const base=qa.app.getState().sessions.s1, sessions={s1:base};for(let i=0;i<35;i++){const id="task-"+i;sessions[id]={...base,id,title:"Task "+i,runtimeNotice:"completed"}}qa.app.setState({sessions})})()');
  // Active lists its first five; Show more brings out the rest, enough to scroll its list.
  await until('!!document.querySelector("[data-active-more]")','Active Show more');
  await js('document.querySelector("[data-active-more]").click()');
  await until(taskList+'.scrollHeight>'+taskList+'.clientHeight+120','scrollable Home tasks');
  await js(taskList+'.scrollTop=120');
  const homeWidth=await js(taskList+'.getBoundingClientRect().width');
  await click('nav[aria-label="Sections"] button[aria-label="Pull Requests"]');await until('qa.app.getState().activeWorkspace==="prs"','Pull Requests');
  const review='section[aria-label="Code Review"]';
  const reviewList='document.querySelector('+JSON.stringify(review)+')';
  await until(reviewList+'?.querySelectorAll("input").length===1','Code Review list mounted');
  assert.equal(await js(taskList+'.getClientRects().length'),0,'task list hidden during review');
  assert.equal(await js('Math.round('+reviewList+'.getBoundingClientRect().left-document.querySelector("nav[aria-label=Sections]").getBoundingClientRect().right)'),0,'PR list directly beside rail');
  await until(reviewList+'.innerText.includes("Fix the file tree")','PR list populated');
  await js('[...'+reviewList+'.querySelectorAll("button")].find(b=>b.textContent.includes("Fix the file tree")).click()');
  await until('document.querySelector("h1")?.textContent==="Fix the file tree"','second PR detail');
  await until('document.body.innerText.includes("build-and-deploy")','summary checks loaded');
  await until('document.body.innerText.includes("View 2 commits")','activity loaded');
  const activityOption=label=>'[...document.querySelectorAll("[role=menuitemradio]")].find(b=>b.textContent==='+JSON.stringify(label)+')';
  const chooseActivity=async label=>{await click('[aria-label="Filter activity"]');await until('!!'+activityOption(label),'activity option '+label);await js(activityOption(label)+'.click()');await until('!document.querySelector("[role=menuitemradio]")','activity menu closed')};
  await chooseActivity('Commits');
  await until('document.body.innerText.includes("Start the file tree") && !document.querySelector("article")','commit history');
  await chooseActivity('Comments');
  await until('!!document.querySelector("article") && !document.body.innerText.includes("Start the file tree")','comments filter');
  await chooseActivity('All activity');
  const groupHeading=reviewList+'.querySelector("h3 button")';
  await js(groupHeading+'.click()');
  await until('!'+reviewList+'.innerText.includes("Update the navigation")','collapsed authored group');
  await js(groupHeading+'.click()');
  await until(reviewList+'.innerText.includes("Update the navigation")','expanded authored group');
  await shot('code-review-summary');
  await click('[aria-label="Pull request list options"]');
  await until('!!document.querySelector("[role=menuitemradio]")','list options open');
  await shot('code-review-options');
  win.setSize(1780,980);
  await until(reviewList+'.getBoundingClientRect().width>400','review list grows at reference width');
  await shot('code-review-reference-wide');
  win.setSize(1280,820);
  await until(reviewList+'.getBoundingClientRect().width<350','review list adapts to smaller window');
  const authoredSection='[...document.querySelectorAll("[role=menuitemcheckbox]")].find(b=>b.textContent==="Authored by me")';
  await js(authoredSection+'.click()');
  await until('!'+reviewList+'.innerText.includes("Update the navigation") && '+reviewList+'.innerText.includes("Fix the file tree")','review section independent');
  await js(authoredSection+'.click()');
  await until(reviewList+'.innerText.includes("Update the navigation")','authored section restored');
  await js('[...document.querySelectorAll("[role=menuitemradio]")].find(b=>b.textContent==="Compact").click()');
  await until('!'+reviewList+'.innerText.includes("reviewer")','compact rows hide author metadata');
  await js('[...document.querySelectorAll("[role=tab]")].find(b=>b.textContent.startsWith("Changes")).click()');
  await until('document.body.innerText.includes("sidebar.ts")','file diff rendered');
  assert.ok(await js(reviewList+'.getBoundingClientRect().width')>=300,'list stays visible beside diff');
  await shot('code-review');
  await click('[aria-label="Collapse sidebar"]');
  await until(reviewList+'.getClientRects().length===0','review list collapses');
  assert.equal(await js('qa.app.getState().sidebarCollapsed'),false,'Review toggle preserves Home preference');
  await click('[aria-label="Expand sidebar"]');
  await until(reviewList+'.getBoundingClientRect().width>0','review list reopens');
  await click(back);await until('qa.app.getState().activeWorkspace==="tasks"','back to My Tasks');
  assert.equal(await js(taskList+'.scrollTop'),120,'Home restores its task scroll position');
  assert.equal(await js(taskList+'.getBoundingClientRect().width'),homeWidth,'Home restores its panel width');
  assert.equal(await js('document.querySelector('+JSON.stringify(forward)+').disabled'),false,'Forward is available before Settings');

  const mainList='document.querySelector("[data-task-list]")';
  const titleShadow=()=>js('getComputedStyle(document.querySelector("[data-main-titlebar]")).boxShadow');
  await until('((list)=>list && list.scrollHeight>list.clientHeight+120)('+mainList+')','scrollable My Tasks list');
  assert.equal(await js(mainList+'.scrollTop'),0,'the main task list starts at the top');
  assert.equal(await titleShadow(),'none','My Tasks has no title-bar hairline at the top');
  await js(mainList+'.scrollTop=120');
  await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))');
  assert.equal(await js(mainList+'.scrollTop'),120,'the main task list scrolled');
  assert.equal(await titleShadow(),'none','My Tasks stays seamless after scrolling');

  // Settings: the rail stays with nothing current; the sidebar panel holds the nav; the page is the main column,
  // on the window's one surface: flush with the sidebar and with the window's right and bottom edges.
  await openSettings();
  const shell=await js('(()=>{const panel=document.querySelector(".aegis-sidebar-panel").getBoundingClientRect(),sheet=document.querySelector(".aegis-sheet").getBoundingClientRect();return {rail:!!document.querySelector("nav[aria-label=Sections]"),current:document.querySelector("nav[aria-label=Sections] [aria-current=page]")?.getAttribute("aria-label")??null,active:!!document.querySelector("[data-active-heading]"),inSheet:!!document.querySelector(".aegis-sheet .aegis-settings main h1"),joined:Math.round(sheet.left-panel.right),right:Math.round(innerWidth-sheet.right),bottom:Math.round(innerHeight-sheet.bottom),sidebarBottom:Math.round(innerHeight-panel.bottom)}})()');
  assert.deepEqual(shell,{rail:true,current:null,active:false,inSheet:true,joined:0,right:0,bottom:0,sidebarBottom:0});
  assert.equal(await js('getComputedStyle(document.querySelector("[data-main-titlebar]")).boxShadow'),'none','Settings empty title bar has no hairline');
  assert.equal(await js('Math.round(document.querySelector("[data-main-titlebar]").getBoundingClientRect().height)'),40,'Settings keeps the 40px drag title bar');
  await shot('settings-general');

  // Forward is off in Settings: nothing moves behind the page. Back leaves for the view you came from.
  assert.equal(await js('document.querySelector('+JSON.stringify(forward)+').disabled'),true,'Forward is off in Settings');
  assert.equal(await js('document.querySelector('+JSON.stringify(back)+').disabled'),false,'Back is on in Settings');
  await js('document.querySelector('+JSON.stringify(forward)+').click()');await delay(200);
  assert.deepEqual(await state(),{settings:true,workspace:'tasks'},'Forward changes nothing behind Settings');
  await click(back);
  assert.deepEqual(await state(),{settings:false,workspace:'tasks'},'Back returns to where Settings opened');
  assert.equal(await js('document.querySelector('+JSON.stringify(forward)+').disabled'),false,'Forward history is intact after Settings');

  // The Back shortcut leaves too, but not while typing in the search.
  await openSettings();
  await typeSearch('');await key('[',['meta']);
  assert.equal((await state()).settings,true,'Back shortcut in the search box stays in Settings');
  await js('document.activeElement.blur()');await key('[',['meta']);
  assert.equal((await state()).settings,false,'Back shortcut leaves Settings');

  // A search lasts one visit: leaving clears it, so reopening starts on the page list.
  await openSettings();await typeSearch('term');
  await until('!!document.querySelector("[aria-label=\\"Settings search results\\"]")','search results');
  await click('nav[aria-label="Sections"] button[aria-label="Pull Requests"]');
  assert.deepEqual(await state(),{settings:false,workspace:'prs'},'the rail leaves Settings');
  await openSettings();
  assert.equal(await js('document.querySelector("[aria-label=\\"Search settings\\"]").value'),'','search is cleared');
  assert.equal(await js('!!document.querySelector("[data-settings-nav] nav[aria-label=Settings]")'),true,'the page list shows');

  // So does a revealed result: reopening the page does not jump to it again.
  await typeSearch('terminal');await until('!!document.querySelector("[aria-label=\\"Settings search results\\"] button")','terminal result');
  await js('document.querySelector("[aria-label=\\"Settings search results\\"] button").click()');
  await until('document.activeElement?.dataset?.settingsLabel==="Terminal shell"','revealed row');
  await click(back);
  await openSettings();await delay(300);
  assert.equal(await js('document.activeElement?.dataset?.settingsLabel??null'),null,'the old result is not revealed again');
  assert.equal(await js('!!document.querySelector("[data-search-match]")'),false);

  // Codex keeps the sidebar open in Settings: no toggle, just Back and Forward. A collapsed sidebar opens for Settings and collapses again after.
  const titlebar='[...document.querySelectorAll("[data-titlebar-controls] button")].map(b=>b.getAttribute("aria-label"))';
  assert.deepEqual(await js(titlebar),['Back','Forward'],'Settings shows only Back and Forward');
  await click(back);
  assert.deepEqual(await js(titlebar),['Collapse sidebar','Back','Forward'],'the toggle is back outside Settings');
  await click('nav[aria-label="Sections"] button[aria-label="Home"]');
  await js('qa.app.getState().setSidebarCollapsed(true)');await delay(450);
  assert.equal(await js('document.querySelector(".aegis-sidebar-panel").getAttribute("aria-hidden")'),'true');
  await openSettings();await delay(450);
  const opened=await js('(()=>{const panel=document.querySelector(".aegis-sidebar-panel"),box=panel.getBoundingClientRect(),sheet=document.querySelector(".aegis-sheet").getBoundingClientRect();return {navShown:panel.getAttribute("aria-hidden")==="false"&&box.width>200,joined:Math.round(sheet.left-box.right),controls:'+titlebar+',inMain:!!document.querySelector("[data-main-titlebar] [data-titlebar-controls]")}})()');
  assert.deepEqual(opened,{navShown:true,joined:0,controls:['Back','Forward'],inMain:false},'a collapsed sidebar opens for Settings');
  await shot('settings-from-collapsed');
  await click(back);await delay(450);
  assert.equal(await js('document.querySelector(".aegis-sidebar-panel").getAttribute("aria-hidden")'),'true','the sidebar collapses again after Settings');
  assert.equal(await js('qa.app.getState().sidebarCollapsed'),true);
  await click('nav[aria-label="Sections"] button[aria-label="Pull Requests"]');
  await until('!!'+reviewList,'Review opens with its own list when Home is collapsed');
  await click('nav[aria-label="Sections"] button[aria-label="Home"]');
  assert.equal(await js('qa.app.getState().sidebarCollapsed'),true,'Home restores its collapsed state');

  await js('qa.app.getState().setSidebarCollapsed(false)');await delay(450);
  await openSettings();

  // A macOS native select can stay :focus-visible after a pointer selection.
  // Start with Tab, then simulate the renderer events without opening an OS menu on CI.
  await js(settingsNav('Publishing')+'.click()');
  await until('document.querySelectorAll(".pub-fields select").length===2','Publishing template pickers');
  for(const [platform,value] of [['WeChat Official Account','book'],['RedNote','ink']]){
   const selector=JSON.stringify('select[aria-label="'+platform+' template"]');
   const picker='document.querySelector('+selector+')';
   const onPicker=fn=>'('+fn+')('+picker+','+JSON.stringify(value)+')';
   const keyboard=onPicker(select=>{
    const style=getComputedStyle(select);
    const label=select.closest('.pub-fields').querySelector('span');
    return select.matches(':focus-visible') && style.outlineStyle==='solid' && style.outlineColor===getComputedStyle(label).color;
   });
   await js(onPicker(select=>select.closest('.pub-row').querySelector('.pub-icon').focus()));
   await key('Tab');
   assert(await js(keyboard),platform+' shows a neutral keyboard focus ring');
   await js(onPicker((select,id)=>{
    select.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'mouse'}));
    select.value=id;
    select.dispatchEvent(new Event('change',{bubbles:true}));
   }));
   await until(onPicker((select,id)=>select.value===id && select.matches(':focus-visible') && getComputedStyle(select).outlineStyle==='none'),
    platform+' keeps focus without a pointer ring');
   await key('Tab');
   await key('Tab',['shift']);
   assert(await js(keyboard),platform+' restores the neutral ring on keyboard return');
  }

  // The window's minimum width: every page fits beside the expanded nav.
  win.setContentSize(560,800);await delay(300);
  for(const label of ['General','Appearance','Keyboard shortcuts','Providers','MCP Servers']){
   await js(settingsNav(label)+'.click()');await delay(250);
   assert.equal(await js('(()=>{const m=document.querySelector(".aegis-settings main");return m.scrollWidth>m.clientWidth})()'),false,label+' fits at 560px');
   assert.equal(await js('document.documentElement.scrollWidth>innerWidth'),false,label+' does not widen the window');
  }
  await js(settingsNav('General')+'.click()');await shot('settings-min-width');
  console.log(JSON.stringify({ok:true}));app.exit(0);
 }catch(e){console.error(e);await shot('failure').catch(()=>{});console.log(JSON.stringify({errors:errors.slice(0,10)}));app.exit(1)}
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
  const code = await new Promise((resolve, reject) => {
    const env = { ...process.env, QA_ROOT: root, QA_URL: url, QA_CAPTURE: capture, DEV_SERVER_URL: server.resolvedUrls.local[0] };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(path.join(root, 'node_modules/.bin/electron'), [path.join(tmp, 'main.cjs')], { cwd: root, env, stdio: 'inherit' });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Settings shell QA timed out')); }, 120000);
    child.on('error', reject);
    child.on('exit', (exitCode) => { clearTimeout(timer); resolve(exitCode); });
  });
  if (code !== 0) process.exitCode = 1;
} finally {
  await server?.close();
  await rm(tmp, { recursive: true, force: true });
}
