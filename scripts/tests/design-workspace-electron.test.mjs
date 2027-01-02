// The Design section in the full app: the rail switches to it and the task
// sidebar folds away, a home lists designs by project, the canvas fills the main area with its toolbar in
// the title bar, and the design's conversation floats as a dock that shows the
// chat when a message is sent, minimizes to a round button and snaps to the corner it is dragged to. A new
// design follows its draft chat when the chat starts and opens the canvas the
// agent creates; "Open as a chat" shows the design beside its chat instead.
import electron from 'electron';
import { waitForDesignExit } from './design-process.mjs';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';

const root = process.cwd();
await mkdir(path.join(root, '.aegis-design-qa'), { recursive: true });
const tmp = await mkdtemp(path.join(root, '.aegis-design-qa/workspace-'));
const capture = path.join(root, 'output/playwright/design-workspace');

const harness = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {AppearancePreferences} from '/src/ui/components/AppearancePreferences';
import {usePageStore} from '/src/ui/store/usePageStore';
import {App} from '/src/ui/App';
import {useAppStore} from '/src/ui/store/useAppStore';
import {useDesignStore,openDesign} from '/src/ui/store/useDesignStore';
import '/src/ui/index.css';
window.addEventListener('blur',e=>e.stopImmediatePropagation(),true);
window.qa={pages:usePageStore,app:useAppStore,design:useDesignStore,openDesign,seed(){
 const a=useAppStore.getState();const draft=a.createDraftSession('/projects/coworker');const base=useAppStore.getState().sessions[draft];
 const now=Date.now();
 const rows=[['s1','Atlas landing page','workflow-test'],['s2','Check Git Status Result','coworker']];
 useAppStore.setState({connected:true,sessionsLoaded:true,activeSessionId:'s2',sessions:Object.fromEntries(rows.map(([id,title,project],i)=>[id,{...base,id,isDraft:false,title,cwd:'/projects/'+project,projectCwd:'/projects/'+project,provider:'claude',messages:[],permissionRequests:[],status:'idle',envMode:'local',worktreePath:null,hydrated:true,updatedAt:now-i*60000,createdAt:now-i*60000-1000}]))});
}};
createRoot(document.getElementById('root')).render(<AppearancePreferences><App/></AppearancePreferences>);
`;

const main = String.raw`
const {app,BrowserWindow,ipcMain,nativeTheme}=require('electron');
const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
app.setPath('userData',path.join(__dirname,'profile'));fs.mkdirSync(app.getPath('userData'),{recursive:true});
const root=process.env.QA_ROOT;const delay=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 ipcMain.on('get-ui-resume-state-sync',e=>{e.returnValue=null});ipcMain.on('renderer-state:get-all-sync',e=>{e.returnValue={'aegis-onboarding-complete':'1'}});ipcMain.on('save-ui-resume-state-sync',e=>{e.returnValue=true});
 ipcMain.on('renderer-state:set',()=>{});ipcMain.handle('set-theme',()=>{});
 ipcMain.handle('get-session-organization',()=>({sessions:{},sections:[],projectSources:{}}));
 ipcMain.handle('list-sidebar-pull-requests',()=>({}));
 ipcMain.handle('get-agent-runtime-directory',()=>({entries:[],readyCount:1,checkedAt:Date.now()}));
 ipcMain.handle('get-user-profile',()=>({displayName:'Chengsheng',handle:'chengsheng'}));
 const {registerDesignIpc}=require(path.join(root,'dist-electron/electron/design/ipc.js'));
 const {createNativeDesignTools,setDesignPromptSource}=require(path.join(root,'dist-electron/electron/design/tools.js'));
 const {getDesignComposerPrefs}=require(path.join(root,'dist-electron/electron/design/focus.js'));
 registerDesignIpc();
 ipcMain.handle('pages-list',()=>[{id:'pg_abcdef123456',title:'Design brief',parentId:null,revision:1,createdAt:Date.now(),updatedAt:Date.now()}]);
 ipcMain.handle('pages-previews',()=>[]);
 // Quick edits answer from a stand-in model: a rewrite, or a handoff on request.
 const {setQuickEditModel}=require(path.join(root,'dist-electron/electron/design/quick-edit.js'));
 setQuickEditModel(async({prompt})=>/second board/.test(prompt)?'HANDOFF: needs a new board':prompt.replace(/[\s\S]*?(<h1[^>]*>)/,'$1').replace(/<\/h1>[\s\S]*/,'</h1>').replace('style="','style="letter-spacing: -1px; '));
 setDesignPromptSource((sessionId)=>sessionId==='s1'?{prompt:'Design a landing page for Atlas',id:'s1:1'}:undefined);
 const repoRead=()=>require(path.join(root,'dist-electron/electron/design/service.js')).getDesignRepository().read('s1',atlasId());
 let atlasRef=null;const atlasId=()=>atlasRef;
 const call=async(sessionId,name,args)=>{const r=await createNativeDesignTools(sessionId).find(t=>t.name===name).execute(args,{});assert(!r.isError,r.content);return JSON.parse(r.content)};
 const page=(title,bg)=>'<main style="padding:48px;background:'+bg+';font-family:Georgia;min-height:100%"><p style="font:11px system-ui;letter-spacing:2px">NOTES · REIMAGINED</p><h1 style="font-size:56px;font-weight:400;margin:20px 0">'+title+'</h1><p style="font:15px system-ui;color:#555">Write freely. Atlas links what you write to what you already know.</p></main>';
 const atlas=await call('s1','design_create',{title:'Atlas website',operationId:'c1'});
 atlasRef=atlas.id;
 await call('s1','design_update',{documentId:atlas.id,operationId:'u1',operations:[{type:'add',name:'Home',width:1440,height:900,html:page('Notes that think along with you.','#f6f2ea')},{type:'add',name:'Pricing',width:1440,height:900,html:page('Simple, calm pricing','#f3f4f7')}]});
 const win=new BrowserWindow({width:1440,height:900,show:true,titleBarStyle:'hidden',trafficLightPosition:{x:15,y:15},webPreferences:{backgroundThrottling:false,preload:path.join(root,'dist-electron/electron/preload.cjs')}});
 win.setAlwaysOnTop(true,'floating');app.focus({steal:true});
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const until=async(code,label)=>{for(let i=0;i<120;i++){if(await js(code))return;await delay(75)}throw new Error('Timed out: '+label+'\n'+errors.join('\n'))};
 const click=async sel=>{await js('document.querySelector('+JSON.stringify(sel)+').click()');await delay(150)};
 const shot=async name=>{fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG())};
 try{
  await win.loadURL(process.env.QA_URL);
  // Another app may be in front while this runs: keep the page focused so real keys arrive.
  try{win.webContents.debugger.attach('1.3')}catch{}
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  await until('!!window.qa','renderer');await delay(800);await js('qa.seed()');await delay(400);
  await js('localStorage.removeItem("aegis.design.dock")');
  // A pane left fullscreen in Home must not hide the Design section.
  await js('qa.app.getState().setRightPanelFullscreen("browser")');

  // Rail → Design: a home of design cards by project; a card opens its canvas, toolbar in the title bar, composer dock.
  const card=(id)=>'[data-design-home] [data-design-document-card="'+id+'"]';
  const goHome=async()=>{await click('[data-design-titlebar] [aria-label="All designs"]');await until('!!document.querySelector("[data-design-home]")','back to the designs home')};
  // The Design section is its own space: the task sidebar folds away, the rail stays, and the saved state is not touched.
  const sidebarWidth='Math.round(document.querySelector(".aegis-sidebar-panel").parentElement.getBoundingClientRect().width)';
  const toggleSidebar=()=>js('[...document.querySelectorAll("[data-titlebar-controls] button")].find(b=>b.textContent.includes("Toggle sidebar")).click()');
  assert.ok(await js(sidebarWidth)>200,'Home shows the sidebar');
  // All Pages with its own expanded sidebar → Design. Check the very first
  // frame, before waiting for the lazy module or any animation to settle.
  const railFrame=label=>js('new Promise(resolve=>{document.querySelector(\'nav[aria-label="Sections"] button[aria-label="'+label+'"]\').click();requestAnimationFrame(()=>resolve('+sidebarWidth+'))})');
  await js('qa.pages.getState().setSidebarOpen(true)');
  await railFrame('Pages');
  await until('!!document.querySelector("[data-pages-all-row]")','All Pages list');
  assert.ok(await js(sidebarWidth)>200);
  assert.equal(await railFrame('Design'),0,'no frame showing the task list as Pages closes');
  await until('!!document.querySelector("[data-design-home]")','designs home');
  await until(sidebarWidth+'===0','the sidebar folds away in the Design section');
  assert.equal(await js('qa.app.getState().sidebarCollapsed'),false,'the saved sidebar state is left alone');
  assert.equal(await js('!!document.querySelector("nav[aria-label=\'Sections\'] button[aria-label=\'Design\']")'),true,'the rail stays');
  await until('!!document.querySelector(\''+card(atlas.id)+'\')','Atlas card');
  assert.equal(await js('document.querySelector("[data-main-titlebar] h1[data-titlebar-seamless]")?.textContent'),'Design');
  assert.equal(await js('document.querySelector("[data-design-home] .design-library-heading").textContent.trim()'),'New design');
  assert.match(await js('document.querySelector("[data-design-home]").textContent'),/workflow-test[\s\S]*Atlas website[\s\S]*Edited/);
  await until('document.querySelectorAll(\''+card(atlas.id)+' .design-cover-board\').length===2','the card shows the canvas');
  assert.equal(await js('!!document.querySelector("[data-design-library]")'),false,'no separate design list in the sidebar');
  await shot('design-home');
  await js('qa.cover=document.querySelector("[data-design-home] iframe");qa.frame=qa.cover.contentWindow;true');
  for(let i=0;i<3;i++){
    assert.ok(await railFrame('Pages')>200,'Pages opens at its saved width');
    assert.equal(await js('qa.cover.getClientRects().length'),0,'hidden covers have no hit area');
    assert.equal(await railFrame('Design'),0,'no intermediate grid width');
    assert.ok(await js('qa.cover===document.querySelector("[data-design-home] iframe") && qa.cover.contentWindow===qa.frame && qa.cover.getBoundingClientRect().width>0'),'same live cover on return');
  }
  // Resizing the library after return must still resize its retained previews.
  await js('qa.width=qa.cover.getBoundingClientRect().width;qa.cover.closest(".design-cover").style.width="160px";true');
  await until('qa.cover.getBoundingClientRect().width<qa.width','resizing after returning still scales the preview');
  await js('qa.cover.closest(".design-cover").style.width="";delete qa.cover;delete qa.frame;delete qa.width');
  await click(card(atlas.id));
  await until('document.querySelectorAll("[data-design-section] .design-board").length===2','canvas with two boards');
  await until('!!document.querySelector("[data-design-titlebar] .design-toolbar .design-title")','toolbar in the title bar');
  // There it has no ground of its own, so the row reads as one surface with the window controls.
  assert.equal(await js('getComputedStyle(document.querySelector("[data-design-titlebar] .design-toolbar")).backgroundColor'),'rgba(0, 0, 0, 0)','the title-bar toolbar is clear');
  assert.equal(await js('!!document.querySelector("[data-design-titlebar] [aria-label=\'All designs\']")'),true,'back to the home from the title bar');
  // A view nobody moved stays fitted to the room the canvas has, with the sidebar opened over it or not.
  const offCenter='(()=>{const v=document.querySelector("[data-design-section] .design-viewport").getBoundingClientRect();const b=[...document.querySelectorAll("[data-design-section] .design-board")].map(e=>e.getBoundingClientRect());return Math.abs((Math.min(...b.map(r=>r.left))+Math.max(...b.map(r=>r.right)))/2-(v.left+v.right)/2)})()';
  assert.equal(await js(sidebarWidth),0,'the canvas has no task sidebar either');
  await until(offCenter+'<2','the first view is centered');
  await toggleSidebar();await until(sidebarWidth+'>200','the toggle opens it in the section');
  assert.equal(await js('qa.app.getState().sidebarCollapsed'),false);
  await until(offCenter+'<2','still centered in the narrower canvas');
  await delay(350);await shot('design-section-sidebar');
  await toggleSidebar();await until(sidebarWidth+'===0','and closes it again');
  assert.equal(await js('qa.app.getState().sidebarCollapsed'),false);
  // Opened for one visit: it stays through the section, Home has it as saved, and the next visit starts folded.
  await toggleSidebar();await until(sidebarWidth+'>200','open on the canvas');
  await goHome();await delay(400);assert.ok(await js(sidebarWidth)>200,'it stays open across the section');
  await click('nav[aria-label="Sections"] button[aria-label="Home"]');await delay(400);assert.ok(await js(sidebarWidth)>200,'Home has the sidebar');
  // Automations is a full page too: the sidebar folds away for it, the window controls move onto the page, and Home has the sidebar back.
  await click('nav[aria-label="Sections"] button[aria-label="Automations"]');
  await until('[...document.querySelectorAll("h1")].some(h=>h.textContent.trim()==="Automations")','the Automations page');
  await until(sidebarWidth+'===0','the sidebar folds away on the Automations page');
  assert.equal(await js('qa.app.getState().sidebarCollapsed'),false,'the saved sidebar state is left alone');
  assert.equal(await js('!!document.querySelector("nav[aria-label=\'Sections\'] button[aria-label=\'Automations\']")'),true,'the rail stays');
  await delay(350);await shot('automations-page');
  await toggleSidebar();await until(sidebarWidth+'>200','the toggle opens it for this visit');
  await click('nav[aria-label="Sections"] button[aria-label="Home"]');await delay(400);assert.ok(await js(sidebarWidth)>200,'Home has the sidebar');
  await click('nav[aria-label="Sections"] button[aria-label="Automations"]');
  await until(sidebarWidth+'===0','the next visit to Automations starts folded');
  await click('nav[aria-label="Sections"] button[aria-label="Home"]');await delay(400);assert.ok(await js(sidebarWidth)>200,'Home has the sidebar again');
  await click('nav[aria-label="Sections"] button[aria-label="Design"]');
  await until('!!document.querySelector("[data-design-home]")','the designs home again');
  await until(sidebarWidth+'===0','the next visit starts folded');
  await click(card(atlas.id));
  await until('document.querySelectorAll("[data-design-section] .design-board").length===2','the canvas again');
  // The title is one control: a click opens the design menu, a double click renames in place.
  const titleAt=JSON.parse(await js('JSON.stringify((r=>({x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}))(document.querySelector("[data-design-titlebar] .design-title-button").getBoundingClientRect()))'));
  const mouse=(clickCount)=>{for(const type of ['mouseDown','mouseUp'])win.webContents.sendInputEvent({type,x:titleAt.x,y:titleAt.y,button:'left',clickCount})};
  mouse(1);await until('!!document.querySelector(".design-export-actions [role=menuitem]")','one click opens the design menu');
  assert.match(await js('document.querySelector(".design-export-actions").textContent'),/^New artboard/,'rename is not a menu item');
  assert.equal(await js('document.querySelector("[data-design-titlebar] .design-title-button").title'),'Double-click to rename');
  mouse(1);await until('!document.querySelector(".design-export-actions")','a second click closes it');
  mouse(1);mouse(2);await until('document.activeElement?.matches("[data-design-titlebar] input.design-title")','double click renames in place');
  await delay(350);assert.equal(await js('!!document.querySelector(".design-export-actions")'),false,'a double click never opens the menu');
  const key=(keyCode)=>{win.webContents.sendInputEvent({type:'keyDown',keyCode});win.webContents.sendInputEvent({type:'keyUp',keyCode})};
  // Waits for the text to land, and presses Return again only if nothing happened (keys can drop on a busy runner).
  const renameTo=async(title)=>{
    await js('document.execCommand("selectAll")');win.webContents.insertText(title);
    await until('document.activeElement?.value==='+JSON.stringify(title),'typed '+title);
    for(let i=0;i<3&&await js('!!document.querySelector("[data-design-titlebar] input.design-title")');i++){key('Return');await delay(600)}
  };
  await renameTo('Atlas site');await until('document.querySelector("[data-design-titlebar] .design-title-text")?.textContent==="Atlas site"','renamed');
  assert.equal(repoRead().title,'Atlas site');
  mouse(1);mouse(2);await until('document.activeElement?.matches("[data-design-titlebar] input.design-title")','rename again');
  win.webContents.insertText('Not kept');await delay(100);key('Escape');await until('!!document.querySelector("[data-design-titlebar] .design-title-button")','Escape keeps the title');
  assert.equal(repoRead().title,'Atlas site');
  // Keyboard path: F2 on the focused title renames, and does not open the menu.
  await js('document.querySelector("[data-design-titlebar] .design-title-button").focus()');key('F2');
  await until('document.activeElement?.matches("[data-design-titlebar] input.design-title")','F2 renames');
  assert.equal(await js('!!document.querySelector(".design-export-actions")'),false,'F2 never opens the menu');
  await renameTo('Atlas website');await until('document.querySelector("[data-design-titlebar] .design-title-text")?.textContent==="Atlas website"','renamed back');
  await until('!!document.querySelector("[data-design-dock=composer] [data-design-dock-composer]")','composer dock');
  assert.equal(await js('document.querySelector("[data-design-dock]").dataset.designDockCorner'),'br');
  await js('[...document.querySelectorAll(".design-toolbar button")].find(b=>b.textContent.trim()==="Fit")?.click()');await delay(300);
  await shot('design-section');

  // Keyboard through the layer tree: Tab across siblings, Shift+Enter up, Escape out one level at a time.
  // Probing every srcdoc frame also tries the script-free thumbnails, which log a blocked-script notice.
  const homeFrame=async()=>{for(const f of win.webContents.mainFrame.framesInSubtree.filter(f=>f.url==='about:srcdoc'))if(await f.executeJavaScript('document.body.textContent.includes("Notes that think")').catch(()=>false))return f};
  await (await homeFrame()).executeJavaScript('document.querySelector("h1").click()');
  await until('(Object.values(qa.design.getState().selections).find(Boolean)?.label??"").split(" · ")[0]==="h1"','h1 selected');
  const press=(key,shift=false)=>js('document.querySelector("[data-design-section] .design-viewport").dispatchEvent(new KeyboardEvent("keydown",{key:'+JSON.stringify(key)+',shiftKey:'+shift+',bubbles:true,cancelable:true}))');
  await press('Tab');
  await until('(Object.values(qa.design.getState().selections).find(Boolean)?.label??"").split(" · ")[0]==="p"','Tab: next sibling');
  await press('Tab',true);
  await until('(Object.values(qa.design.getState().selections).find(Boolean)?.label??"").split(" · ")[0]==="h1"','Shift+Tab: previous sibling');
  await press('Enter',true);
  await until('(Object.values(qa.design.getState().selections).find(Boolean)?.label??"").split(" · ")[0]==="main"','Shift+Enter: parent');
  await press('Escape');
  await until('(Object.values(qa.design.getState().selections).find(Boolean)?.label??"").split(" · ")[0]==="Home"','Escape: out to the board');
  // Preview a board and come back: the canvas view is where it was.
  const view=()=>js('(()=>{const v=document.querySelector("[data-design-section] .design-viewport");const w=v.querySelector(".design-world");return v.dataset.viewZoom+"|"+w.style.transform})()');
  const viewBefore=await view();
  await press('Enter');
  await until('!!document.querySelector(".design-board-preview-overlay")','board preview');
  await press('Escape');
  await until('!document.querySelector(".design-board-preview-overlay")','preview closed');
  assert.equal(await view(),viewBefore,'the canvas view is kept across a preview');
  await press('Escape');
  await until('!Object.values(qa.design.getState().selections).find(Boolean)','Escape: nothing selected');

  // Styles: pick a style guide for the agent; the main process has it for the next turn.
  await click('[data-design-style-button]');
  await until('!!document.querySelector("[data-design-styles] [data-style-id=quiet-slate]")','style picker');
  await shot('design-styles');
  // Every style shows a screen of its own, for the web or for a phone. Looking around picks nothing: only "Use" does.
  const detail=(key)=>js('document.querySelector("[data-design-styles] [data-style-detail]")?.dataset.'+key);
  const frames='[...document.querySelectorAll("[data-design-styles] [data-style-id] iframe")]';
  await until('!!document.querySelector("[data-design-styles] [data-style-detail=warm-paper] iframe")','the first style is previewed');
  assert.equal(await detail('styleDetailPlatform'),'web');
  // The preview is the example alone: whole, centered in its room, with nothing written beside it.
  const stageFit='(()=>{const d=document.querySelector("[data-design-styles] [data-style-detail]");const s=d.querySelector("[data-style-stage]").getBoundingClientRect();const p=d.querySelector("[data-style-stage] > span").getBoundingClientRect();return JSON.stringify({text:d.innerText.trim(),inside:p.left>=s.left&&p.right<=s.right&&p.top>=s.top&&p.bottom<=s.bottom,offX:Math.abs((p.left+p.right)-(s.left+s.right))/2,offY:Math.abs((p.top+p.bottom)-(s.top+s.bottom))/2,slack:Math.min(s.width-p.width,s.height-p.height),ratio:p.width/p.height})})()';
  const webFit=JSON.parse(await js(stageFit));
  assert.equal(webFit.text,'','no description beside the preview');
  assert(webFit.inside&&webFit.offX<=1&&webFit.offY<=1&&webFit.slack<=3,'the web example fills its room, centered and uncut '+JSON.stringify(webFit));
  assert(Math.abs(webFit.ratio-1200/760)<0.01,'in its own proportions');
  assert.deepEqual(await js(frames+'.map(f=>f.style.width+" "+f.style.height)'),Array(3).fill('1200px 760px'),'featured styles draw their web screens');
  await click('[data-design-styles] [data-style-platform=mobile]');
  await until('document.querySelector("[data-design-styles] [data-style-detail]").dataset.styleDetailPlatform==="mobile"','phone examples');
  assert.deepEqual(await js(frames+'.map(f=>f.style.width+" "+f.style.height)'),Array(3).fill('390px 844px'),'and their phone screens');
  await js('[...document.querySelectorAll("[data-design-styles] [role=tab]")].find(b=>b.textContent==="Styles").click()');
  await until(frames+'.length===10','ten styles, each with its example');
  assert.equal(await js('new Set('+frames+'.map(f=>f.srcdoc)).size'),10,'no two styles share a screen');
  await click('[data-design-styles] [data-style-id=swiss-grid]');
  await until('document.querySelector("[data-design-styles] [data-style-detail]").dataset.styleDetail==="swiss-grid"','another style previewed');
  await delay(300);
  const phoneFit=JSON.parse(await js(stageFit));
  assert.equal(phoneFit.text,'','no description beside the phone either');
  assert(phoneFit.inside&&phoneFit.offX<=1&&phoneFit.offY<=1&&phoneFit.slack<=3&&Math.abs(phoneFit.ratio-390/844)<0.01,'the phone example fills its room, centered and uncut '+JSON.stringify(phoneFit));
  await shot('design-styles-mobile');
  await click('[data-design-styles] [data-style-platform=web]');
  await until('document.querySelector("[data-design-styles] [data-style-detail]").dataset.styleDetailPlatform==="web"','back to web');
  assert.equal(await js('[...document.querySelectorAll("[data-design-styles] button")].some(b=>b.textContent.trim()==="Use Swiss Grid")'),true);
  assert.equal(getDesignComposerPrefs('s1').styleId,undefined,'previewing a style does not pick it');
  assert.equal(await js('document.querySelector("[data-design-style-button]").textContent.includes("Swiss Grid")'),false);
  await click('[data-design-styles] [data-style-id=quiet-slate]');
  await js('[...document.querySelectorAll("[data-design-styles] button")].find(b=>b.textContent.trim()==="Use Quiet Slate").click()');
  await until('!document.querySelector("[data-design-styles]")&&document.querySelector("[data-design-style-button]").textContent.includes("Quiet Slate")','style picked');
  await click('[data-design-variants]');
  await until('document.querySelector("[data-design-variants]").textContent.includes("2×")','two variations');
  for(let i=0;i<40&&getDesignComposerPrefs('s1').variants!==2;i++)await delay(50);
  assert.deepEqual(getDesignComposerPrefs('s1'),{styleId:'quiet-slate',variants:2},'the next turn carries the picks');
  // Templates from the project's design system: picked here, new boards start from one.
  const qaProject=path.join(__dirname,'project');fs.mkdirSync(path.join(qaProject,'design-system','templates'),{recursive:true});
  fs.writeFileSync(path.join(qaProject,'design-system','templates','landing.html'),'<main style="padding:60px;font-family:Georgia;background:#f6f2ea"><h1 style="font-size:64px">A calm landing page</h1><p>Hero, three features, pricing.</p></main>');
  fs.writeFileSync(path.join(qaProject,'design-system','templates','landing.md'),'A product landing page: hero, features and pricing.');
  await js('qa.app.setState(s=>({sessions:{...s.sessions,s1:{...s.sessions.s1,cwd:'+JSON.stringify(qaProject)+',projectCwd:'+JSON.stringify(qaProject)+'}}}))');
  await click('[data-design-style-button]');
  await until('!!document.querySelector("[data-design-styles]")','style picker again');
  await js('[...document.querySelectorAll("[data-design-styles] [role=tab]")].find(b=>b.textContent==="Templates").click()');
  await until('!!document.querySelector("[data-design-styles] [data-template-id=landing]")','project template listed');
  await click('[data-design-styles] [data-template-id=landing]');
  await delay(300);await shot('design-templates');
  await js('[...document.querySelectorAll("[data-design-styles] button")].find(b=>b.textContent.trim()==="Start from Landing").click()');
  await until('!document.querySelector("[data-design-styles]")&&document.querySelector("[data-design-style-button]").textContent.includes("Landing")','template picked');
  for(let i=0;i<40&&getDesignComposerPrefs('s1').templateId!=='landing';i++)await delay(50);
  assert.equal(getDesignComposerPrefs('s1').templateId,'landing');

  // History, from the design menu under the title.
  await js('document.querySelector("[data-design-titlebar] .design-title-button").click()');
  await until('!!document.querySelector(".design-export-actions")','design menu');
  await js('[...document.querySelectorAll(".design-export-actions button")].find(b=>b.textContent.trim()==="History").click()');
  await until('!!document.querySelector(".design-history")','history opens from the design menu');
  // One request, one version: the create and the boards it drew fold together.
  // (The renames above are hand edits: a version of their own.)
  const requestVersion='[...document.querySelectorAll(".design-version-group")].find(g=>g.textContent.includes("Design a landing page for Atlas"))';
  await until('!!'+requestVersion,'one version for one request');
  assert.match(await js(requestVersion+'.textContent'),/“Design a landing page for Atlas”[\s\S]*2 saves/);
  assert.equal(await js('document.querySelectorAll(".design-version-group").length'),2,'the request and the hand edits');
  await js(requestVersion+'.querySelector(".design-version-saves").click()');
  await until('document.querySelectorAll(".design-version-step").length===2','its saves');
  await shot('design-history');
  await click('[aria-label="Close history"]');

  // An approval opens the dock's chat until it is answered, then the dock returns as it was.
  const prefBefore=await js('localStorage.getItem("aegis.design.dock")');
  await js('qa.app.setState(s=>({sessions:{...s.sessions,s1:{...s.sessions.s1,status:"running",permissionRequests:[{sessionId:"s1",toolUseId:"perm-1",toolName:"Bash",input:{command:"ls"}}]}}}))');
  await until('document.querySelector("[data-design-dock]")?.dataset.designDockAttention==="approval"&&!!document.querySelector("[data-design-dock-chat]")','an approval opens the chat');
  await until('document.querySelector("[data-design-dock-chat]").textContent.includes("Waiting")','the approval card shows');
  assert.match(await js('document.querySelector("[data-design-dock-status]").textContent'),/Waiting for your approval/);
  await shot('design-dock-approval');
  await js('qa.app.setState(s=>({sessions:{...s.sessions,s1:{...s.sessions.s1,status:"idle",permissionRequests:[]}}}))');
  await until('document.querySelector("[data-design-dock]")?.dataset.designDock==="composer"&&!document.querySelector("[data-design-dock-attention]")','back to the composer');
  assert.equal(await js('localStorage.getItem("aegis.design.dock")'),prefBefore,'the dock preference is untouched');

  // Value sources and tokens: a stylesheet value shows as such; a token pick writes var(); reset restores the rule.
  await call('s1','design_update',{documentId:atlas.id,operationId:'tok-1',operations:[{type:'add',name:'Tokens',width:600,height:300,html:'<style>:root{--accent:#4f5bd5;--ink:#23263a}.card{color:#222222;padding:24px}</style><div class="card" data-aegis-layer-name="Card">Card text</div><div data-aegis-layer-name="Row" style="position:relative;height:60px"><span style="position:absolute;left:0;top:0">Alpha</span><span style="position:absolute;left:140px;top:2px">Beta</span><span style="position:absolute;left:280px;top:0">Gamma</span></div>'}]});
  const tokensFrame=async()=>{for(const f of win.webContents.mainFrame.framesInSubtree.filter(f=>f.url==='about:srcdoc'))if(await f.executeJavaScript('document.body.textContent.includes("Card text")').catch(()=>false))return f};
  await until('document.querySelectorAll("[data-design-section] .design-board").length===3','token board');
  for(let i=0;i<40&&!(await tokensFrame());i++)await delay(75);
  await (await tokensFrame()).executeJavaScript('document.querySelector(".card").click()');
  await until('(Object.values(qa.design.getState().selections).find(Boolean)?.label??"").split(" · ")[0]==="Card"','card selected');
  // Properties are closed by default.
  if(await js('!!document.querySelector("[data-design-section] [aria-label=\'Show inspector\']")'))await click('[data-design-section] [aria-label="Show inspector"]');
  await until('document.querySelector(".design-inspector [aria-label=\'Layer color\']")?.closest(".iv-in")?.dataset.source==="rule"','color comes from the stylesheet');
  await js('document.querySelector(".design-inspector [aria-label=\'Use --accent\']").click()');
  const tokenHtml=()=>repoRead().boards.find(b=>b.name==='Tokens').html;
  for(let i=0;i<60&&!/color: var\(--accent\)/.test(tokenHtml());i++)await delay(75);
  assert.match(tokenHtml(),/color: var\(--accent\)/,'a token pick writes the reference');
  await until('document.querySelector(".design-inspector [aria-label=\'Layer color\']")?.closest(".iv-in")?.dataset.source==="local"&&!!document.querySelector(".design-inspector [aria-label=\'Reset Color\']")','now set on the layer, with a reset');
  await until('document.querySelector(".design-inspector [aria-label=\'Use --accent\']")?.getAttribute("aria-pressed")==="true"','the bound token shows');
  await shot('design-tokens');
  // The override reaches disk before the inspector finishes saving. A click
  // on a disabled Reset is a no-op. Check and click in the same renderer turn.
  await until('(()=>{const b=document.querySelector(".design-inspector [aria-label=\'Reset Color\']:enabled");if(!b)return false;b.click();return true})()','reset is editable');
  for(let i=0;i<60&&/color: var\(--accent\)/.test(tokenHtml());i++)await delay(75);
  assert.doesNotMatch(tokenHtml(),/color: var\(--accent\)/,'reset removes the override');
  await until('document.querySelector(".design-inspector [aria-label=\'Layer color\']:enabled")?.closest(".iv-in")?.dataset.source==="rule"','reset restores the stylesheet');
  // Auto layout: Shift+A on a container reads its children's arrangement; on a leaf it wraps it.
  const shiftA=()=>js('document.querySelector("[data-design-section] .design-viewport").dispatchEvent(new KeyboardEvent("keydown",{key:"A",code:"KeyA",shiftKey:true,bubbles:true,cancelable:true}))');
  await (await tokensFrame()).executeJavaScript('[...document.querySelectorAll("[data-aegis-layer-name=Row]")][0].dispatchEvent(new MouseEvent("click",{bubbles:true}))');
  await until('(Object.values(qa.design.getState().selections).find(Boolean)?.label??"").split(" · ")[0]==="Row"','row selected');
  await until('[...document.querySelectorAll(".design-inspector .iv-sec h4")].some(h=>h.textContent==="Auto layout")','auto layout offered');
  await shiftA();
  for(let i=0;i<60&&!/data-aegis-layer-name="Row" style="[^"]*display: flex !important; flex-direction: row !important/.test(tokenHtml());i++)await delay(75);
  assert.match(tokenHtml(),/data-aegis-layer-name="Row" style="[^"]*display: flex !important; flex-direction: row !important; gap: 12px !important"/,'laid out as a row');
  assert.doesNotMatch(tokenHtml(),/<span[^>]*position: ?absolute/,'children follow the layout');
  await until('[...document.querySelectorAll(".design-inspector .iv-sec h4")].some(h=>h.textContent==="Layout")&&![...document.querySelectorAll(".design-inspector .iv-sec h4")].some(h=>h.textContent==="Auto layout")','now laid out (Layout, no longer offered)');
  await (await tokensFrame()).executeJavaScript('document.querySelector(".card").click()');
  await until('(Object.values(qa.design.getState().selections).find(Boolean)?.label??"").split(" · ")[0]==="Card"','card selected again');
  await shiftA();
  for(let i=0;i<60&&!/data-aegis-layer-name="Auto layout"[^>]*><div class="card"/.test(tokenHtml());i++)await delay(75);
  assert.match(tokenHtml(),/data-aegis-layer-name="Auto layout" style="display: flex !important; flex-direction: column !important; gap: 12px !important"><div class="card"/,'a leaf is wrapped');
  await until('(Object.values(qa.design.getState().selections).find(Boolean)?.label??"").split(" · ")[0]==="Auto layout"','the wrapper is selected');
  await js('document.querySelector("[data-design-section] .design-viewport").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
  await js('document.querySelector("[data-design-section] .design-viewport").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');

  // The dock is built like the one over a page: Minimize first, the agent's logo and the chat, then the environment and Design's own buttons; no grip, no agent name.
  // The dock and Home share a task id, but the dock header counts only its own tasks.
  const setTasks=async(sessionId,ids)=>js('qa.app.getState().handleServerEvent('+JSON.stringify({
    type:'stream.message',payload:{sessionId,message:{type:'system',subtype:'background_tasks',session_id:sessionId,
      uuid:'snapshot-'+sessionId+'-'+ids.length,tasks:ids.map(taskId=>({taskId,taskType:'local_bash',description:sessionId+' '+taskId}))}}
  })+')');
  await setTasks('s2',['shared','home']);
  await setTasks('s1',['shared']);
  const environment='[data-design-dock-handle] > button[aria-label="Open environment panel"]';
  await until('document.querySelector('+JSON.stringify(environment)+')?.title==="Environment · 1 running"','only the design task is counted');
  assert.equal(await js('document.querySelector("[data-design-dock-agent]").getAttribute("aria-label")'),'Claude Code');
  assert.equal(await js('!!document.querySelector("[data-design-dock] [aria-label=Move]")'),false,'the header is the handle');
  assert.deepEqual(JSON.parse(await js('JSON.stringify([...document.querySelectorAll("[data-design-dock-handle] > button[aria-label]")].map(b=>b.getAttribute("aria-label")))')),['Minimize','Open environment panel','Show chat','Open as a chat']);
  await setTasks('s1',[]);
  await until('document.querySelector('+JSON.stringify(environment)+')?.title==="Environment"','the Home tasks do not leak into the dock');
  await setTasks('s2',[]);
  assert.equal(await js('document.querySelector("[data-design-dock-status]").textContent.trim()'),'','idle: no status');
  // A follow-up typed in the composer alone opens the conversation when it is sent: by Enter…
  const dockMode='(document.querySelector("[data-design-dock]")?.dataset.designDock??null)';
  const dockPref=async()=>JSON.parse(await js('localStorage.getItem("aegis.design.dock")||"{}"'));
  const input=(method,params)=>win.webContents.debugger.sendCommand(method,params);
  const typeInDock=async text=>{await js('document.querySelector("[data-design-dock-composer] [contenteditable],[data-design-dock-composer] textarea").focus()');await input('Input.insertText',{text});await delay(200)};
  await typeInDock('Make the headline shorter');
  assert.equal(await js(dockMode),'composer','typing opens nothing');
  await input('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,text:'\r'});
  await input('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
  await until('!!document.querySelector("[data-design-dock=chat] [data-design-dock-chat]")','a message sent by Enter opens the chat');
  assert.equal((await dockPref()).mode,'chat','the dock remembers its state');
  assert.equal(await js('!!document.querySelector("[data-design-dock-chat] [data-design-style-button]")'),true,'the design controls stay in the composer of the chat');
  await shot('design-dock-chat');
  // A style's name never makes the composer taller: the row stays one row and the name is cut, in full on hover.
  const composerRow='(()=>{const d=document.querySelector("[data-design-dock-chat]");const bar=d.querySelector("[data-design-style-button]").closest(".aegis-composer-toolbar");const s=(bar.closest(".aegis-composer-surface")||bar.parentElement).getBoundingClientRect();const n=d.querySelector("[data-design-style-name]");const send=[...bar.querySelectorAll(".aegis-composer-trailing-controls > *")].at(-1).getBoundingClientRect();const tops=[...d.querySelectorAll(".aegis-composer-leading-controls > *, .aegis-composer-trailing-controls > *")].map(e=>e.getBoundingClientRect()).filter(r=>r.width>0);return JSON.stringify({height:Math.round(s.height),send:[Math.round(s.right-send.right),Math.round(s.bottom-send.bottom)],rows:new Set(tops.map(r=>Math.round((r.top+r.height/2)/12))).size,cut:n.scrollWidth>n.clientWidth+1,inside:tops.every(r=>r.left>=s.left&&r.right<=s.right),title:d.querySelector("[data-design-style-button]").title})})()';
  const choiceBefore=await js('JSON.stringify(qa.design.getState().composer.s1)');
  await js('qa.design.getState().setComposerChoice("s1",{variants:1})');await delay(200);
  const rowBare=JSON.parse(await js(composerRow));
  await js('qa.design.getState().setComposerChoice("s1",{variants:2,styleId:"warm-paper",styleName:"Warm Paper",templateId:"t1",templateName:"Marketing landing page"})');await delay(200);
  const rowNamed=JSON.parse(await js(composerRow));
  assert.equal(rowNamed.rows,1,'one row with a long style name '+JSON.stringify(rowNamed));
  assert.equal(rowNamed.height,rowBare.height,'the composer keeps its height');
  assert.deepEqual(rowNamed.send,rowBare.send,'Send stays where it was');
  assert(rowNamed.cut&&rowNamed.inside,'the name is cut, nothing leaves the composer');
  assert.equal(rowNamed.title,'Style: Warm Paper · Template: Marketing landing page');
  await js('qa.design.getState().setComposerChoice("s1",'+choiceBefore+')');await delay(200);
  // …hidden by hand it stays hidden while the reply streams…
  await click('[data-design-dock] [aria-label="Hide chat"]');
  await until(dockMode+'==="composer"','chat hidden');
  await js('qa.app.getState().handleServerEvent({type:"session.status",payload:{sessionId:"s1",status:"running"}})');
  await js('qa.app.getState().handleServerEvent({type:"stream.message",payload:{sessionId:"s1",message:{type:"assistant",uuid:"a-1",message:{id:"m-1",role:"assistant",content:[{type:"text",text:"Shortening the headline."}]}}}})');
  await delay(300);
  assert.equal(await js(dockMode),'composer','a streaming reply does not open the chat again');
  await js('qa.app.getState().handleServerEvent({type:"session.status",payload:{sessionId:"s1",status:"idle"}})');
  await delay(200);
  assert.equal(await js(dockMode),'composer','nor does the end of the turn');
  // …and the Send button opens it as Enter does.
  await typeInDock('Add a teaser under the hero');
  await click('[data-design-dock-composer] button[aria-label="Send"]');
  await until('!!document.querySelector("[data-design-dock=chat] [data-design-dock-chat]")','a message sent with the Send button opens the chat');
  // Minimize → a round button, as over a page; it keeps the corner.
  await click('[data-design-dock] [aria-label="Minimize"]');
  await until('!!document.querySelector("button[data-design-dock=button]")','minimized to a button');
  assert.deepEqual(await dockPref(),{mode:'button',corner:'br'},'the dock remembers its state');
  assert.deepEqual(JSON.parse(await js('(()=>{const r=document.querySelector("[data-design-dock=button]").getBoundingClientRect();return JSON.stringify([r.width,r.height])})()')),[40,40]);
  await shot('design-dock-button');

  // Drag the button to the top left: it snaps there, and a drag does not open it.
  const grip=JSON.parse(await js('(()=>{const r=document.querySelector("[data-design-dock=button]").getBoundingClientRect();return JSON.stringify({x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)})})()'));
  const stage=JSON.parse(await js('(()=>{const r=document.querySelector(".design-canvas-overlay").getBoundingClientRect();return JSON.stringify({x:Math.round(r.x),y:Math.round(r.y)})})()'));
  win.focus();win.webContents.sendInputEvent({type:'mouseMove',x:grip.x,y:grip.y});
  win.webContents.sendInputEvent({type:'mouseDown',x:grip.x,y:grip.y,button:'left',clickCount:1});
  for(let i=1;i<=12;i++){const x=Math.round(grip.x+(stage.x+120-grip.x)*i/12),y=Math.round(grip.y+(stage.y+90-grip.y)*i/12);win.webContents.sendInputEvent({type:'mouseMove',x,y,button:'left',modifiers:['leftButtonDown']});await delay(16);if(i===6){await until('document.querySelectorAll(".design-dock-snap").length===4','snap targets while dragging');await shot('design-dock-dragging')}}
  win.webContents.sendInputEvent({type:'mouseUp',x:stage.x+120,y:stage.y+90,button:'left',clickCount:1});
  await until('document.querySelector("[data-design-dock]").dataset.designDockCorner==="tl"','snapped to the top left');
  assert.equal(await js('document.querySelectorAll(".design-dock-snap").length'),0);
  await delay(200);
  assert.equal(await js(dockMode),'button','a drag is not a click');
  // The button opens the conversation; "Hide chat" leaves the composer alone again.
  await click('[data-design-dock=button]');
  await until('!!document.querySelector("[data-design-dock=chat]")','the button opens the chat');
  await click('[data-design-dock] [aria-label="Hide chat"]');
  await until(dockMode+'==="composer"','only the composer again');

  // The style a message goes with. The stand-in below answers a send the way the session handlers do: the turn runs with
  // the style the message brings (beginDesignTurn), and the message comes back carrying that record.
  const {beginDesignTurn}=require(path.join(root,'dist-electron/electron/design/styles.js'));
  const {sanitizeDesignStyleRef}=require(path.join(root,'dist-electron/shared/design-style-ref.js'));
  const serve=ev=>js('qa.app.getState().handleServerEvent('+JSON.stringify(ev)+')');
  const sends=[];
  const answer=(e,json)=>{let ev;try{ev=JSON.parse(json)}catch{return}if(ev.type!=='session.continue')return;const p=ev.payload;const designStyle=beginDesignTurn(p.sessionId,sanitizeDesignStyleRef(p.designStyle));sends.push({prompt:p.prompt,sent:p.designStyle??null,recorded:designStyle??null});
    void serve({type:'session.status',payload:{sessionId:p.sessionId,status:'running'}}).then(()=>serve({type:'stream.user_prompt',payload:{sessionId:p.sessionId,prompt:p.prompt,createdAt:Date.now(),...(designStyle?{designStyle}:{})}}))};
  ipcMain.on('client-event',answer);
  let replies=0;
  const finishTurn=async()=>{await serve({type:'stream.message',payload:{sessionId:'s1',message:{type:'assistant',uuid:'style-a-'+(++replies),message:{id:'style-m-'+replies,role:'assistant',content:[{type:'text',text:'Done.'}]}}}});await serve({type:'session.status',payload:{sessionId:'s1',status:'completed'}});await delay(250)};
  const chat='document.querySelector("[data-design-dock-chat]")';
  const typeInChat=async text=>{await js(chat+'.querySelector("[contenteditable],textarea").focus()');await input('Input.insertText',{text});await delay(150);await input('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,text:'\r'});await input('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13})};
  const say=async text=>{const n=sends.length;await typeInChat(text);await until(chat+'.innerText.includes('+JSON.stringify(text)+')','the message shows: '+text);assert.equal(sends.length,n+1,'sent: '+text);await delay(150)};
  // The user's bubbles from here on (the conversation may hold earlier ones), each with its style tag if it shows one.
  const styleTags=async()=>{const all=JSON.parse(await js('JSON.stringify([...'+chat+'.querySelectorAll(".justify-end.my-3")].map(b=>({tag:b.querySelector("[data-design-style-tag]")?.textContent.trim()??null,text:b.innerText.replace(/\\n+/g," | ")})))'));return all.slice(Math.max(0,all.findIndex(b=>b.text.includes('Warm the hero'))))};
  const tagsShown=async()=>(await styleTags()).map(b=>b.tag).filter(Boolean);
  const pickStyle=async id=>{await click('[data-design-dock] [data-design-style-button]');await until('!!document.querySelector("[data-design-styles] [data-style-id]")','picker');await js('[...document.querySelectorAll("[data-design-styles] [role=tab]")].find(b=>b.textContent.trim()==="Styles").click()');await until('!!document.querySelector("[data-design-styles] [data-style-id='+id+']")','style listed');await click('[data-design-styles] [data-style-id='+id+']');await js('[...document.querySelectorAll("[data-style-footer] button")].find(b=>/^Use /.test(b.textContent.trim())).click()');await until('!document.querySelector("[data-design-styles]")','picker closed');await delay(200)};
  const clearStyle=async()=>{await click('[data-design-dock] [data-design-style-button]');await until('!!document.querySelector("[data-design-styles] [data-style-id]")','picker');await js('[...document.querySelectorAll("[data-style-footer] button")].find(b=>b.textContent.trim()==="No style").click()');await until('!document.querySelector("[data-design-styles]")','picker closed');await delay(200)};
  const styleName=()=>js('document.querySelector("[data-design-dock] [data-design-style-name]").textContent');
  await click('[data-design-dock] [aria-label="Show chat"]');
  await until('!!'+chat,'the chat, to send from');
  // First message with a style: its bubble names it. The next one, sent without touching the style, does not repeat it.
  await pickStyle('warm-paper');
  await say('Warm the hero');
  assert.deepEqual(sends.at(-1).recorded,{id:'warm-paper',name:'Warm Paper'});
  assert.deepEqual(await tagsShown(),['Warm Paper']);
  assert.match((await styleTags()).at(-1).text,/^Warm Paper \| Warm the hero \| /,'the tag sits above the message, whose text is as typed');
  await finishTurn();
  await say('Add a testimonials section');
  assert.deepEqual(await tagsShown(),['Warm Paper'],'the same style is not repeated');
  // Sent while the agent works: it waits in the queue. The style is switched meanwhile; when its turn comes it still goes as Warm Paper.
  await typeInChat('Make the headline shorter');
  await delay(500);
  assert.equal(sends.length,2,'queued behind the running turn, not sent');
  assert.equal((await styleTags()).length,2,'and not in the conversation yet');
  await pickStyle('lavender-haze');
  assert.equal(getDesignComposerPrefs('s1').styleId,'lavender-haze');
  await finishTurn();
  for(let i=0;i<60&&sends.length<3;i++)await delay(50);
  assert.deepEqual(sends.at(-1),{prompt:'Make the headline shorter',sent:{id:'warm-paper',name:'Warm Paper'},recorded:{id:'warm-paper',name:'Warm Paper'}},'the queued message goes with the style it was sent with');
  for(let i=0;i<60&&(await styleTags()).length<3;i++)await delay(50);
  assert.match((await styleTags()).at(-1).text,/^Make the headline shorter \| /,'the queued message is in the conversation');
  assert.deepEqual(await tagsShown(),['Warm Paper'],'still Warm Paper: no new tag');
  assert.equal(await styleName(),'Lavender Haze','the composer keeps the newer pick');
  // The first message after the switch names the new style; earlier bubbles stay as they were.
  await finishTurn();
  await say('Try a calmer palette');
  assert.deepEqual(await tagsShown(),['Warm Paper','Lavender Haze']);
  await shot('design-style-tags');
  // Cleared: "No style" on the first message after it, once.
  await finishTurn();
  await clearStyle();
  assert.equal(await styleName(),'Styles');
  for(let i=0;i<40&&!getDesignComposerPrefs('s1').noStyle;i++)await delay(50);
  assert.equal(getDesignComposerPrefs('s1').noStyle,true,'clearing is saved as the choice');
  assert.equal(getDesignComposerPrefs('s1').styleId,undefined);
  await say('Tighten the spacing');
  assert.deepEqual(sends.at(-1).recorded,{id:null});
  await finishTurn();
  await say('And the footer');
  assert.deepEqual(await tagsShown(),['Warm Paper','Lavender Haze','No style']);
  assert.deepEqual((await styleTags()).map(b=>b.tag),['Warm Paper',null,null,'Lavender Haze','No style',null],'one tag where the style first applies and at each change');
  await shot('design-style-cleared');
  await finishTurn();
  // The window starts again with nothing in memory (a reload, a restart): the composer reads the saved choice. Cleared stays cleared…
  const forget=async()=>{await js('qa.design.setState({composer:{}})');await js('qa.design.getState().setSection(null)');await delay(200);await js('qa.design.getState().setSection({sessionId:"s1",documentId:'+JSON.stringify(atlas.id)+'})');await until('!!document.querySelector("[data-design-dock] [data-design-style-name]")','the dock again');await until('!!qa.design.getState().composer.s1','the saved choice is read')};
  await forget();
  assert.equal(await styleName(),'Styles','no style comes back on its own');
  assert.equal(await js('qa.design.getState().composer.s1.noStyle'),true);
  // …and a picked style is there again, as is what the agent will be told.
  await pickStyle('warm-paper');
  await forget();
  assert.equal(await styleName(),'Warm Paper');
  assert.deepEqual(JSON.parse(await js('JSON.stringify(qa.design.getState().composer.s1)')),{styleId:'warm-paper',styleName:'Warm Paper',variants:2});
  assert.deepEqual(getDesignComposerPrefs('s1'),{styleId:'warm-paper',variants:2});
  // Another conversation on this design never picked: it shows the design's own style, and keeps to itself.
  assert.deepEqual(JSON.parse(await js('window.electron.design.composerChoice({sessionId:"s2",documentId:'+JSON.stringify(atlas.id)+'}).then(JSON.stringify)')),{variants:1},'this design loads no system: nothing to inherit, and nothing of the other chat');
  ipcMain.removeListener('client-event',answer);
  await serve({type:'session.status',payload:{sessionId:'s1',status:'idle'}});
  await js('qa.design.getState().setComposerChoice("s1",'+choiceBefore+')');await delay(200);
  if(await js(dockMode)==='chat'){await click('[data-design-dock] [aria-label="Hide chat"]');await until(dockMode+'==="composer"','only the composer again')}

  // New design must have a way home before it has a document or a chat.
  await goHome();
  const newDesign = async () => {
    await click('[data-design-home] .design-library-new');
    await until('!!document.querySelector("[data-design-start]")','new design without a document');
    return js('qa.design.getState().section.sessionId');
  };
  for (const expanded of [false, true]) {
    if (expanded) { await toggleSidebar(); await until(sidebarWidth+'>200','expanded for New design'); }
    const unsent = await newDesign();
    await goHome();
    assert.equal(await js('qa.design.getState().section'),null);
    assert.equal(await js('qa.app.getState().sessions['+JSON.stringify(unsent)+'].isDraft'),true,'going home keeps the draft');
    assert.equal((await js(sidebarWidth))>200,expanded,'return keeps the sidebar state');
    await click('[data-titlebar-controls] [aria-label="Forward"]');
    await until('qa.design.getState().section?.sessionId==='+JSON.stringify(unsent),'Forward reopens the same draft');
    await click('[data-titlebar-controls] [aria-label="Back"]');
    await until('!!document.querySelector("[data-design-home]")','Back stays in Design');
    await newDesign();
    await click('nav[aria-label="Sections"] button[aria-label="Design"]');
    await until('!!document.querySelector("[data-design-home]")','active rail item returns to the library');
    await click(card(atlas.id));
    await until('!!document.querySelector("[data-design-section] .design-board")','existing canvas');
    await goHome();
    await js('qa.design.getState().refreshLibrary()');
    assert.equal(await js('qa.design.getState().section'),null,'refresh does not reopen the editor');
    if (expanded) { await toggleSidebar(); await until(sidebarWidth+'===0','fold again'); }
  }
  // A first message promotes the draft and opens the newly created design.
  await click('[data-design-home] .design-library-new');
  await until('!!document.querySelector("[data-design-start]")','start canvas');
  const draft=await js('qa.design.getState().section.sessionId');
  assert.equal(await js('qa.app.getState().sessions['+JSON.stringify(draft)+'].isDraft'),true);
  assert.equal(await js('qa.app.getState().activeWorkspace'),'design','the section stays');
  assert.equal(await js('qa.app.getState().activeSessionId'),'s2','Home keeps its own chat');
  assert.equal(await js('!!document.querySelector('+JSON.stringify(environment)+')'),false,'no environment for a draft');
  assert.equal(await js('[...document.querySelectorAll("[data-design-dock] button")].some(b=>b.getAttribute("aria-label")==="Show chat")'),false,'no chat to show for a draft');
  await shot('design-new');
  // The chat starts: the section follows the real session…
  await js('(()=>{const s=qa.app.getState();const d=s.sessions['+JSON.stringify(draft)+'];qa.app.setState({sessions:{...s.sessions,s9:{...d,id:"s9",isDraft:false,title:"Pricing page",status:"running"}},draftPromotion:{from:'+JSON.stringify(draft)+',to:"s9"}})})()');
  await until('qa.design.getState().section.sessionId==="s9"','section follows the started chat');
  await until('!!document.querySelector("[data-design-dock=chat] [data-design-dock-chat]")','the first message opens the chat');
  assert.equal(JSON.parse(await js('localStorage.getItem("aegis.design.dock")')).mode,'chat');
  // …and opens the canvas its agent creates.
  const created=await call('s9','design_create',{title:'Pricing page',operationId:'c9'});
  await call('s9','design_update',{documentId:created.id,operationId:'u9',operations:[{type:'add',name:'Pricing',width:1440,height:900,html:page('Simple, calm pricing','#eef1f6')}]});
  await until('qa.design.getState().section.documentId==='+JSON.stringify(created.id),'section opens the created design');
  await until('document.querySelectorAll("[data-design-section] .design-board").length===1','its canvas');
  // While the agent writes a board, the canvas draws it and the dock says so.
  await js('qa.app.setState(s=>({sessions:{...s.sessions,s9:{...s.sessions.s9,status:"running"}}}))');
  const draftHtml='<main style="padding:48px;background:#f6f2ea;font-family:Georgia"><h1 style="font-size:56px;font-weight:400">What people write in Atlas</h1></main>';
  // A save settles only its own operation. Stream the same arguments we write.
  const {designDraftFromArgs}=require(path.join(root,'dist-electron/electron/libs/widget-draft.js'));
  const stories=html=>({documentId:created.id,operationId:'u10',operations:[{type:'add',name:'Stories',width:1440,height:900,html}]});
  const pushDraft=(html,complete)=>{
    const message={type:'design_draft',toolUseId:'call-stories',...designDraftFromArgs(stories(html),null,complete)};
    return js('qa.app.getState().handleServerEvent({type:"stream.message",payload:{sessionId:"s9",message:'+JSON.stringify(message)+'}})');
  };
  await pushDraft(draftHtml.slice(0,90),false);
  await until('document.querySelectorAll("[data-design-section] .design-board").length===2&&!!document.querySelector("[data-board-writing=true]")','draft board on the canvas');
  await until('document.querySelector("[data-design-dock-status]")?.textContent.includes("Writing Stories")','dock says what is being written');
  await pushDraft(draftHtml,true);
  await delay(400);
  await shot('design-writing');
  // The real version lands: the draft gives way to the saved board.
  await call('s9','design_update',stories(draftHtml));
  await until('document.querySelectorAll("[data-design-section] .design-board").length===2&&!document.querySelector("[data-board-writing]")&&![...document.querySelectorAll("[data-board-id]")].some(b=>b.dataset.boardId.startsWith("draft:"))','saved board replaces the draft');
  await js('qa.app.setState(s=>({sessions:{...s.sessions,s9:{...s.sessions.s9,status:"idle"}}}))');
  await until('(qa.design.getState().library??[]).some(d=>d.id==='+JSON.stringify(created.id)+')','listed');

  // This chat touched another design too: a board link for it moves the section there and selects the board.
  const other=await call('s9','design_create',{title:'Checkout',operationId:'c11',separate:true});
  const otherWrite=await call('s9','design_update',{documentId:other.id,operationId:'u11',operations:[{type:'add',name:'Cart',width:1440,height:900,html:page('Your cart','#eef1f6')}]});
  const backToPricing='qa.design.getState().setSection({sessionId:"s9",documentId:'+JSON.stringify(created.id)+'})';
  await js(backToPricing);
  await until('document.querySelectorAll("[data-design-section] .design-board").length===2','back on the Pricing canvas');
  await js('qa.design.getState().requestFocus({sessionId:"s9",documentId:'+JSON.stringify(other.id)+',boardId:'+JSON.stringify(otherWrite.boards[0].id)+'})');
  await until('qa.design.getState().section.documentId==='+JSON.stringify(other.id),'the section moves to the other design');
  await until('!!document.querySelector(\'[data-design-section] [data-board-id="'+otherWrite.boards[0].id+'"].is-selected\')','the other design\'s board selected');
  await js(backToPricing);
  await until('document.querySelectorAll("[data-design-section] .design-board").length===2','Pricing canvas again');

  // A design has several chats: each keeps its conversation and works on the same canvas.
  const designRepo=()=>require(path.join(root,'dist-electron/electron/design/service.js')).getDesignRepository();
  await goHome();await click(card(atlas.id));
  await until('qa.design.getState().section?.documentId==='+JSON.stringify(atlas.id)+'&&qa.design.getState().section.sessionId==="s1"','Atlas opens with its latest chat');
  await until('document.querySelectorAll("[data-design-section] .design-board").length===3','Atlas canvas');
  await click('[data-design-chat-switcher]');
  await until('!!document.querySelector(".design-chat-menu [data-design-new-chat]")','the design\'s chats');
  assert.deepEqual(JSON.parse(await js('JSON.stringify([...document.querySelectorAll(".design-chat-menu [data-design-chat]")].map(b=>[b.dataset.designChat,b.getAttribute("aria-checked")]))')),[['s1','true']]);
  await shot('design-chats');
  await click('.design-chat-menu [data-design-new-chat]');
  await until('qa.design.getState().section.sessionId!=="s1"&&qa.design.getState().section.documentId==='+JSON.stringify(atlas.id),'a new chat on the same design');
  const newChat=await js('qa.design.getState().section.sessionId');
  assert.equal(await js('qa.app.getState().sessions['+JSON.stringify(newChat)+'].isDraft'),true);
  for(let i=0;i<40&&!designRepo().chats(atlas.id).includes(newChat);i++)await delay(50);
  assert(designRepo().chats(atlas.id).includes(newChat),'the new chat is one of the design\'s chats from the start');
  assert.match(await js('document.querySelector("[data-design-chat-switcher]").textContent'),/New chat/);
  assert.equal(await js('document.querySelectorAll("[data-design-section] .design-board").length'),3,'the canvas stays');
  // Its first message makes it a real chat (the design link moves along), and its agent draws on the same canvas.
  designRepo().moveSession(newChat,'s11');
  await js('(()=>{const s=qa.app.getState();const d=s.sessions['+JSON.stringify(newChat)+'];qa.app.setState({sessions:{...s.sessions,s11:{...d,id:"s11",isDraft:false,title:"Plan the diet app",status:"idle"}},draftPromotion:{from:'+JSON.stringify(newChat)+',to:"s11"}})})()');
  await until('qa.design.getState().section.sessionId==="s11"','the section follows the started chat');
  await call('s11','design_update',{documentId:atlas.id,operationId:'u11',operations:[{type:'add',name:'Diet',width:390,height:844,html:page('Eat well, slowly','#eef6ee')}]});
  await until('document.querySelectorAll("[data-design-section] .design-board").length===4','the new chat drew on the same canvas');
  assert.deepEqual(designRepo().chats(atlas.id),['s11','s1']);
  await until('(qa.design.getState().library??[]).find(d=>d.id==='+JSON.stringify(atlas.id)+')?.chats.length===2','the library knows its chats');
  // Back to the first chat: its conversation, and History says which chat made the new version.
  await click('[data-design-chat-switcher]');
  await until('document.querySelectorAll(".design-chat-menu [data-design-chat]").length===2','both chats listed');
  await click('.design-chat-menu [data-design-chat="s1"]');
  await until('qa.design.getState().section.sessionId==="s1"','back to the first chat');
  await js('document.querySelector("[data-design-titlebar] .design-title-button").click()');
  await until('!!document.querySelector(".design-export-actions")','design menu');
  await js('[...document.querySelectorAll(".design-export-actions button")].find(b=>b.textContent.trim()==="History").click()');
  await until('document.querySelector(".design-history [data-version-chat=s11]")?.textContent.includes("Plan the diet app")','History names the other chat');
  await shot('design-history-chats');
  await click('[aria-label="Close history"]');
  // Deleting a design (from its card on the home) asks first, then removes it; the chat that made it stays.
  await goHome();
  await js('document.querySelector("[data-design-delete=\\"'+created.id+'\\"]").click()');
  await until('[...document.querySelectorAll("[role=dialog] button, [role=alertdialog] button")].some(b=>b.textContent.trim()==="Delete design")','asks before deleting');
  await js('[...document.querySelectorAll("[role=dialog] button, [role=alertdialog] button")].find(b=>b.textContent.trim()==="Delete design").click()');
  await until('!document.querySelector(\''+card(created.id)+'\')','gone from the home');
  assert.throws(()=>designRepo().read('s9',created.id),/not found/i);
  assert.equal(await js('!!qa.app.getState().sessions.s9'),true,'its chat stays');
  assert(await js('!!document.querySelector(\''+card(atlas.id)+'\')'),'the other designs stay');
  await click(card(atlas.id));
  await until('document.querySelectorAll("[data-design-section] .design-board").length===4','Atlas again');

  // Dark theme: the canvas, dock and library follow the theme's tokens.
  nativeTheme.themeSource='dark';
  await until('document.documentElement.classList.contains("dark")','dark theme');
  await delay(300);
  const lum=(sel)=>js('(()=>{const c=getComputedStyle(document.querySelector('+JSON.stringify(sel)+')).backgroundColor.match(/[\\d.]+/g).map(Number);return (0.2126*c[0]+0.7152*c[1]+0.0722*c[2])/255})()');
  assert((await lum('[data-design-dock]'))<0.3,'the dock is dark');
  assert((await lum('[data-design-section] .design-viewport'))<0.3,'the canvas is dark');
  await shot('design-section-dark');
  nativeTheme.themeSource='light';
  await until('!document.documentElement.classList.contains("dark")','back to light');

  // Open as a chat: Home with the design beside its chat.
  await js('qa.app.getState().setRightPanelFullscreen(null)');
  await js('qa.openDesign({sessionId:"s1",documentId:'+JSON.stringify(atlas.id)+',where:"pane"})');
  await until('qa.app.getState().activeWorkspace==="chat"&&qa.app.getState().activeSessionId==="s1"','Home with the design chat');
  await until('qa.app.getState().activeRightUtilityTab==="design:'+atlas.id+'"','design tab beside it');
  await until('document.querySelectorAll(".design-panel .design-board").length===4','design tab canvas');
  await shot('design-pane');
  // Fullscreen from the pane's tab bar, for a design and for the Designs list.
  for(const tab of ['design:'+atlas.id,'design']){
    await js('qa.app.getState().setActiveRightUtilityTab('+JSON.stringify(tab)+')');await delay(200);
    await click('[aria-label="Enter fullscreen"]');
    await until('qa.app.getState().rightPanelFullscreen==="design"&&!!document.querySelector(\'[aria-label="Exit fullscreen"]\')',tab+' fullscreen');
    await delay(300);await shot('design-pane-fullscreen-'+(tab==='design'?'list':'canvas'));
    await click('[aria-label="Exit fullscreen"]');
    await until('qa.app.getState().rightPanelFullscreen===null',tab+' back from fullscreen');
  }

  // Two designs of one conversation open as tabs, nothing picked: the composer goes by the design in front.
  // A tab kept mounted behind another must not leave its own style on the conversation.
  {
    const focus=require(path.join(root,'dist-electron/electron/design/focus.js'));
    const repo=require(path.join(root,'dist-electron/electron/design/service.js')).getDesignRepository();
    focus.setDesignComposerPrefs('s1',{});
    repo.update('s1',{documentId:atlas.id,operationId:'tab-style-a',operations:[{type:'system',system:'warm-paper',expectedRevision:repo.read('s1',atlas.id).revision}]});
    const second=repo.create('s1','Second look','','tab-style-b',undefined,undefined,{system:'mint-fresh'});
    const front=async(id,style,label)=>{
      await js('qa.app.getState().setActiveRightUtilityTab('+JSON.stringify('design:'+id)+')');
      await until('qa.design.getState().composer.s1?.styleId==='+JSON.stringify(style)+'&&qa.design.getState().composer.s1?.inherited===true',label);
    };
    await front(atlas.id,'warm-paper','the first design in front: its own style');
    await front(second.id,'mint-fresh','the second design in front: its own style');
    await front(atlas.id,'warm-paper','back on the first design: its style again, not the one of the tab behind it');
    assert.equal(focus.getDesignComposerPrefs('s1').styleId,undefined,'none of this is saved as a pick');
  }

  console.log(JSON.stringify({ok:true,errors:errors.filter(e=>!/No handler registered|Failed to load resource|Blocked script execution in 'about:srcdoc'/.test(e)).slice(0,6)}));app.exit(0);
 }catch(e){console.error(e);await shot('failure').catch(()=>{});console.log(JSON.stringify({errors:errors.slice(0,10)}));app.exit(1)}
});
`;

let server;
try {
  await writeFile(path.join(tmp, 'index.html'), '<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="./harness.tsx"></script></body></html>');
  await writeFile(path.join(tmp, 'harness.tsx'), harness);
  await writeFile(path.join(tmp, 'main.cjs'), main);
  server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), cacheDir: path.join(tmp, 'vite-cache'), server: { hmr: false, host: '127.0.0.1', port: 0, strictPort: false } });
  await server.listen();
  const url = new URL(path.relative(root, tmp) + '/index.html', server.resolvedUrls.local[0]).href;
  const env = { ...process.env, QA_ROOT: root, QA_URL: url, QA_CAPTURE: capture, DEV_SERVER_URL: server.resolvedUrls.local[0] };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [path.join(tmp, 'main.cjs')], { env, stdio: 'inherit' });
  await waitForDesignExit(child, 150000, 'Design workspace QA');
} finally {
  await server?.close();
  await rm(tmp, { recursive: true, force: true, maxRetries: 5 });
}
