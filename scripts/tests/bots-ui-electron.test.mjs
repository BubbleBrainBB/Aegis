import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// Bots, rendered with the real components against fixtures: a bot has a row
// of its own above Active, two lines with its face and its role, and the work
// sessions it started that are still going hang under it, one line each;
// neither is listed in Active. The row reports all the bot's tasks: its head
// tilts while any runs (a still ring with motion reduced, no Working text),
// and Needs you takes the place of its role while any waits on you. Folded,
// the Bots heading lines up the faces of the bots with something going.
// Its card shows who it is, what it is for and its notes; what it runs on a
// schedule is on the Automations page, not here. A
// bot is made from nothing with the + beside Bots (a name, a role, what it is
// for, a look and the agent it runs on), or a conversation is made one. The main bot is the
// first of the bots, as their manager; a task it gave a bot hangs under that
// bot and says in its title whose it is, and so does a task an automation
// started, which names the automation as who gave it. What
// one bot asked another is one line in the asker's conversation, and a task
// of the bot that was asked.
// QA_CAPTURE=<dir> saves screenshots.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const qaRoot = path.join(root, 'dev-fixtures');
await mkdir(qaRoot, { recursive: true });
const tmp = await mkdtemp(path.join(qaRoot, 'bots-ui-'));
const harness = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {Tooltip} from '@base-ui-components/react/tooltip';
import {Toaster} from 'sonner';
import {SidebarActiveSection} from '/src/ui/components/sidebar/SidebarActiveTasks.tsx';
import {SidebarBots,SidebarMainBot} from '/src/ui/components/sidebar/SidebarBots.tsx';
import {EnvironmentBotSection, EnvironmentBotTaskSection} from '/src/ui/components/bots/EnvironmentBotSection.tsx';
import {SubSessionCard} from '/src/ui/components/follow-up/SubSessionCard.tsx';
import {MainBotTaskLine} from '/src/ui/components/main-bot/MainBotTaskLine.tsx';
import {BotDialogHost, openMakeBotDialog, openEditBotDialog} from '/src/ui/components/bots/BotDialog.tsx';
import {ConfirmDialogHost} from '/src/ui/components/ui/confirm-dialog.tsx';
import {BotTaskGiverLine} from '/src/ui/components/bots/BotTaskGiverLine.tsx';
import {SessionTitleActions} from '/src/ui/components/SessionTitleActions.tsx';
import {MessageCard} from '/src/ui/components/MessageCard.tsx';
import {useAppStore} from '/src/ui/store/useAppStore.ts';
import {useBotStore} from '/src/ui/store/useBotStore.ts';
import {useFollowUpStore} from '/src/ui/store/useFollowUpStore.ts';
import {followWindowFocus} from '/src/ui/utils/window-focus.ts';
import '/src/ui/index.css';
import '/src/ui/components/environment/environment-summary.css';
const a=useAppStore.getState();const draft=a.createDraftSession('/projects/coworker');const base=useAppStore.getState().sessions[draft];
const now=Date.now();const min=60000;
const rows=[
 ['release','Release',{status:'idle',provider:'codex'},3],
 ['watch','PR watch',{status:'idle',permissionRequests:[{toolUseId:'p1',toolName:'Bash',input:{command:'gh pr merge 1'}}]},20],
 ['docs','Docs',{status:'running'},1],
 ['work1','Fix the stream-perf check',{status:'running',provider:'codex'},2],
 ['work2','Bump to 0.1.0',{status:'completed'},50],
 ['given1','Draft the 0.1.0 notes',{status:'running',provider:'codex',number:131},5],
 ['given2','Check the changelog',{status:'completed',provider:'codex',number:120},300],
 ['ask1','Last green commit',{status:'running',number:132},1],
 ['task1','Permission card copy',{status:'running'},4],
 ['plain','Release v0.0.99',{status:'completed',runtimeNotice:'completed',provider:'codex'},9],
 ['auto1','Morning check',{status:'completed',provider:'codex',number:457,isChat:true,cwd:'/Users/me/Documents/Aegis/Bots/release',projectCwd:null},60],
];
useAppStore.setState({sessions:Object.fromEntries(rows.map(([id,title,extra,age])=>[id,{...base,id,isDraft:false,title,cwd:'/projects/coworker',projectCwd:'/projects/coworker',provider:'claude',messages:[],permissionRequests:[],envMode:'local',updatedAt:now-age*min,createdAt:now-age*min,...extra}]))});
const child=(id,parent,childId,title)=>({id,kind:'session',status:'started',place:'worktree',parentSessionId:parent,childSessionId:childId,title,reason:'',plan:'x',acceptanceCriteria:'',projectCwd:'/projects/coworker',provider:'codex',model:null,permissionMode:null,worktreeBranch:'aegis/x',baseRef:'main',toolUseId:null,detachedAt:null,botId:null,revision:1,createdAt:now,updatedAt:now,reports:[],lastError:null});
useFollowUpStore.setState({loaded:true,proposals:{f1:child('f1','release','work1','Fix the stream-perf check'),f2:child('f2','release','work2','Bump to 0.1.0'),f3:{...child('f3','release','ask1','Last green commit'),provider:'claude',botId:'b2',toolUseId:'toolu_ask'}}});
// As App does: the page marks itself by what its window says, over the real preload.
followWindowFocus();
window.qa={app:useAppStore,bots:useBotStore,openMake:()=>openMakeBotDialog({id:'plain',title:'Release v0.0.99'},'Codex'),openEdit:()=>openEditBotDialog(useBotStore.getState().bots[0])};
function Card(){const bot=useBotStore(s=>s.bots[0]);const session=useAppStore(s=>s.sessions.release);return bot?<EnvironmentBotSection bot={bot} session={session} open onNavigate={()=>{}}/>:null}
function Harness(){
 const release=useAppStore(s=>s.sessions.release);
 const given=useAppStore(s=>s.sessions.given1);
 return <Tooltip.Provider><div style={{display:'flex',height:'100vh',background:'var(--bg-primary)'}}>
 <aside className="aegis-sidebar" style={{width:250,flexShrink:0,padding:'8px 0',background:'var(--app-sidebar-panel)'}}>
  <SidebarMainBot/>
  <SidebarBots/>
  <SidebarActiveSection/>
 </aside>
 <main style={{flex:1,padding:'20px 28px',overflow:'auto'}}>
  <div data-qa="title" style={{display:'flex',height:40,alignItems:'center'}}><SessionTitleActions session={release} showMenu={false} tasksCrumb/></div>
  <div data-qa="task-title" style={{display:'flex',height:40,alignItems:'center'}}><SessionTitleActions session={given} showMenu={false} tasksCrumb/></div>
  <div data-qa="givers" style={{maxWidth:560}}><BotTaskGiverLine sessionId="auto1"/><BotTaskGiverLine sessionId="given1"/><BotTaskGiverLine sessionId="ask1"/><BotTaskGiverLine sessionId="task1"/></div>
  <div data-qa="created" style={{maxWidth:560}}><MessageCard message={{type:'user_prompt',prompt:'Bot created',workflowPrompt:'event',createdAt:now}} sessionId="release"/></div>
  <div data-qa="sent" style={{maxWidth:560}}><MainBotTaskLine toolName="message_task" input={{task:'#131',message:'One more pass, please.'}} resultText={JSON.stringify({sessionId:'given1',title:'Draft the 0.1.0 notes'})} failed={false} pending={false}/></div>
  <div data-qa="marked" style={{maxWidth:560}}><MainBotTaskLine toolName="set_task_status" input={{task:'#120',status:'completed'}} resultText={JSON.stringify({sessionId:'given2',title:'Check the changelog',status:'completed'})} failed={false} pending={false}/><MainBotTaskLine toolName="set_task_status" input={{task:'#131',status:'review'}} resultText={'"Draft the 0.1.0 notes" is still working. It can be marked ready for review once it has finished.'} failed pending={false}/></div>
  <div data-qa="ask" style={{maxWidth:560}}><SubSessionCard toolUseId="toolu_ask" input={{title:'Last green commit',bot:'PR watch'}} resultText={JSON.stringify({proposalId:'f3'})} failed={false}/></div>
  <div data-qa="task-card" className="overflow-hidden rounded-[20px] bg-[var(--popover-bg)] shadow-[var(--popover-shadow-lg)]" style={{width:300,marginTop:12,padding:'10px 0'}}><EnvironmentBotTaskSection sessionId="given1" onNavigate={()=>{}}/><EnvironmentBotTaskSection sessionId="ask1" onNavigate={()=>{}}/><EnvironmentBotTaskSection sessionId="auto1" onNavigate={()=>{}}/><EnvironmentBotTaskSection sessionId="task1" onNavigate={()=>{}}/></div>
 </main>
 <div data-qa="card" className="overflow-hidden rounded-[20px] bg-[var(--popover-bg)] shadow-[var(--popover-shadow-lg)]" style={{width:300,margin:12,alignSelf:'flex-start',padding:'10px 0'}}><Card/></div>
 <BotDialogHost/><ConfirmDialogHost/><Toaster/>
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
 ipcMain.handle('list-sidebar-pull-requests',()=>({}));
 ipcMain.handle('follow-up-list',()=>[]);
 ipcMain.handle('get-app-preferences',()=>({}));
 const at=Date.now();
 const bot=(id,sessionId,name,role,instructions,avatarShape,avatarColor)=>({id,sessionId,name,role,instructions,avatarShape,avatarColor,folder:'/Users/me/Documents/Aegis/Bots/'+name.toLowerCase().replace(/ /g,'-'),createdAt:at,updatedAt:at});
 const bots=[bot('b1','release','Release','Releases','Aegis releases: bump, CI, tag and notes.\\nAsk before tagging.','circle','orange'),bot('b2','watch','PR watch','Pull requests','Open pull requests.','squircle','blue'),bot('b3','docs','Docs','','','blob','green')];
 ipcMain.handle('bots-list',()=>bots);
 // Tasks the main bot gave Release: one still going, one long done.
 // And what Release asked PR watch, which is PR watch's task.
 ipcMain.handle('bots-tasks',()=>[{sessionId:'ask1',botId:'b2',givenBy:'bot',askedByBotId:'b1',createdAt:at-60000},{sessionId:'given1',botId:'b1',givenBy:'aegis',createdAt:at-5*60000},{sessionId:'given2',botId:'b1',givenBy:'aegis',createdAt:at-300*60000},{sessionId:'auto1',botId:'b1',givenBy:'automation',automationName:'Morning check',createdAt:at-60*60000}]);
 ipcMain.handle('main-bot-open',()=>{throw new Error('not in this harness')});
 ipcMain.handle('bot-notes',(_e,id)=>id==='b1'?[{name:'release',description:'How a release goes, what needs your yes',updatedAt:at-60000},{name:'person',description:'Short answers, ask before tagging',updatedAt:at-4*86400000}]:[]);
 const made=[];const updated=[];const created=[];const freshened=[];
 ipcMain.handle('bot-create',(_e,draft)=>{created.push(draft);if(draft.name==='Release')return {ok:false,error:'There is already a bot called "Release".'};const b=bot('b5','task1',draft.name,draft.role,draft.instructions,draft.avatarShape,draft.avatarColor);bots.push(b);return {ok:true,bot:b,started:true}});
 ipcMain.handle('bot-fresh-context',(_e,id)=>{freshened.push(id);return {ok:true}});
 ipcMain.handle('bot-make',(_e,sessionId,draft)=>{made.push([sessionId,draft]);if(draft.name==='Release')return {ok:false,error:'There is already a bot called "Release".'};const b=bot('b4',sessionId,draft.name,draft.role,draft.instructions,draft.avatarShape,draft.avatarColor);bots.push(b);return {ok:true,bot:b}});
 ipcMain.handle('bot-update',(_e,id,draft)=>{updated.push([id,draft]);Object.assign(bots[0],draft);return {ok:true,bot:bots[0]}});
 const win=new BrowserWindow({width:1180,height:780,show:true,webPreferences:{backgroundThrottling:false,preload:path.join(root,'dist-electron/electron/preload.cjs')}});
 // Whether the window is in front reaches the page as in the app: the main process's own watcher (window-focus)
 // puts it on the window shell state. The watcher listens to a stand-in the test moves, so that what the
 // screen's real front window is (other suites open windows too) cannot change the result.
 const {isWindowInFront,watchWindowFocus}=require(path.join(root,'dist-electron/electron/window-focus.js'));
 const host=Object.assign(new (require('node:events').EventEmitter)(),{isFocused:()=>true});
 const shellState=()=>({rounded:false,fullScreen:false,focused:isWindowInFront(host)});
 ipcMain.handle('get-window-shell-state',()=>shellState());
 watchWindowFocus(host,()=>win.webContents.send('window-shell-state',shellState()));
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const screenshot=async name=>{if(!process.env.QA_CAPTURE)return;fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage(undefined,{stayHidden:true})).toPNG())};
 const type=(selector,text)=>js('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');const proto=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:el.tagName==="SELECT"?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,"value").set.call(el,'+JSON.stringify(text)+');el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}))})()');
 try{
  await win.loadURL(process.env.QA_URL);
  await js('new Promise(r=>{const t=()=>document.querySelector("[data-sidebar-bots] [data-bot-row]")&&document.querySelector("[data-bot-notes] button")?r():setTimeout(t,50);t()})');await delay(400);
  await screenshot('bots');
  const inactive=()=>js('document.documentElement.hasAttribute("data-window-inactive")');
  // First, while the window is still the front one from its launch: in Electron itself, with the main process's
  // watcher on the real window (later the screen's front window is whatever you or another suite made it):
  // a view inside the window taking the keyboard, as the browser pane does, does not blur the window, and the heads
  // go on; another window coming to the front stills them, and coming back starts them again.
  // QA_APP_SWITCH=1 also hides the whole app and brings it back (macOS), as switching to another app does.
  // Other suites open windows of their own meanwhile: a step whose window did not stay in front is skipped, not failed.
  {
   const {WebContentsView}=require('electron');
   const front=async()=>{for(let i=0;i<8&&!win.isFocused();i++){app.focus({steal:true});win.show();win.focus();await delay(150)}return win.isFocused()};
   const ours=()=>win.isFocused()&&(process.platform!=='darwin'||app.isActive());
   if(!WebContentsView||!win.contentView) console.log('SKIP: focus of the real window (not run in Electron)');
   else if(!await front()) console.log('SKIP: focus of the real window (it could not be brought to the front)');
   else{
    const earlier={focus:win.listeners('focus'),blur:win.listeners('blur')};
    watchWindowFocus(win,()=>{if(!win.isDestroyed())win.webContents.send('window-shell-state',{rounded:false,fullScreen:false,focused:isWindowInFront(win)})});
    let blurs=0;const count=()=>{blurs+=1};win.on('blur',count);
    const heads=()=>js('[...document.querySelectorAll("[data-sidebar-bots] [data-bot-row] [data-bot-avatar]")].map(e=>getComputedStyle(e).animationName)');
    // A head that moves: its animation runs and its clock goes on. The clock moves with the page's frames,
    // and a page that is still loading can go a while without one: watch for it to move, and say what was read if it never does.
    const moving=async()=>{const read=()=>js('(()=>{const a=document.querySelector("[data-bot-row=b1] [data-bot-avatar]").getAnimations().find(x=>x.animationName==="bot-head-lean");return a?[a.playState,a.currentTime]:null})()');
     const first=await read();if(!first)return false;let then=first;
     for(let i=0;i<40;i++){await delay(50);then=await read();if(!then)return false;if(then[0]==='running'&&then[1]>first[1])return true}
     console.log('The head did not move in 2 s: '+JSON.stringify([first,then]));return false};
    const leaning=['bot-head-lean','bot-head-lean','bot-head-lean'],still=['none','none','none'];
    // The window's events and what the page makes of them arrive a moment after the fact.
    const settle=async check=>{for(let i=0;i<40;i++){if(await check())return true;await delay(50)}return false};
    const seen=async()=>[await inactive(),await heads(),await moving()];
    // In front, to begin with.
    await settle(async()=>!await inactive());
    let reading=await seen();
    if(!ours()) console.log('SKIP: the window in front (another app came to the front meanwhile)');
    else assert.deepEqual(reading,[false,leaning,true]);
    // The keyboard goes into a view of its own inside the window.
    const view=new WebContentsView();win.contentView.addChildView(view);view.setBounds({x:700,y:500,width:200,height:120});
    await view.webContents.loadURL('data:text/html,<input autofocus>');
    if(await front()){
     blurs=0;view.webContents.focus();await delay(500);
     const state=[view.webContents.isFocused(),win.isFocused(),blurs];reading=await seen();const pageFocus=await js('document.hasFocus()');
     if(!ours()||blurs>0&&!win.isFocused()&&process.platform==='darwin'&&!app.isActive()) console.log('SKIP: a view taking the keyboard (another app came to the front meanwhile)');
     else{
      assert.deepEqual(state,[true,true,0],'the view has the keyboard, the window is still the front one and was not blurred');
      assert.deepEqual(reading,[false,leaning,true],'the heads go on while the keyboard is in the view');
      console.log('CHECKED: a view inside the window took the keyboard; page hasFocus='+pageFocus+', window in front, heads moving');
      await screenshot('bots-view-has-keyboard');
     }
    }else console.log('SKIP: a view taking the keyboard (the window could not be brought to the front)');
    win.contentView.removeChildView(view);view.webContents.close();win.webContents.focus();await delay(150);
    // Another window comes to the front: this one is behind it, and its heads keep still.
    if(!await front()) console.log('SKIP: another window in front (this one could not be brought to the front first)');
    else{
     blurs=0;
     const other=new BrowserWindow({width:320,height:200,x:40,y:40,show:true});
     for(let i=0;i<8&&!other.isFocused();i++){other.show();other.focus();await delay(150)}
     if(!other.isFocused()) console.log('SKIP: another window in front (it could not be brought there)');
     else{
      assert.equal(win.isFocused(),false);
      assert.equal(await settle(()=>blurs>=1),true,'the window was blurred');
      assert.equal(await settle(inactive),true,'and the page was told');
      assert.deepEqual(await seen(),[true,still,false],'behind another window the heads keep still');
      assert.equal(await js('getComputedStyle(document.querySelector("[data-bot-tasks] [data-task-icon=running]")).animationName'),'spin');
      await screenshot('bots-window-behind');
      other.close();await delay(150);
      if(!await front()) console.log('SKIP: coming back to the front (the window could not be brought there)');
      else{
       await settle(async()=>!await inactive());reading=await seen();
       if(!ours()) console.log('SKIP: coming back to the front (another app came to the front meanwhile)');
       else{
        assert.deepEqual(reading,[false,leaning,true],'and they tilt again');
        console.log('CHECKED: another window in front stills the heads, coming back starts them');
       }
      }
     }
     if(!other.isDestroyed())other.close();
    }
    if(process.env.QA_APP_SWITCH==='1'&&process.platform==='darwin'){
     // The whole app leaves the front, as when you switch to another app, and comes back. Asked for, so not skipped.
     assert.equal(await front(),true);app.hide();
     assert.equal(await settle(()=>!win.isFocused()),true);
     assert.equal(await settle(inactive),true);
     assert.deepEqual([await inactive(),await heads()],[true,still],'with another app in front the heads keep still');
     app.show();
     assert.equal(await front(),true,'the app is back');
     assert.equal(await settle(async()=>!await inactive()),true);
     assert.deepEqual(await seen(),[false,leaning,true]);
     console.log('CHECKED: switching to another app stills the heads, switching back starts them');
     await screenshot('bots-app-back-in-front');
    }
    win.off('blur',count);
    for(const event of ['focus','blur'])for(const listener of win.listeners(event))if(!earlier[event].includes(listener))win.removeListener(event,listener);
    // From here on the page goes by the stand-in again, whatever the screen's front window is.
    win.webContents.send('window-shell-state',shellState());
    assert.equal(await settle(async()=>!await inactive()),true);
   }
  }
  // Bots: one row each, in the order they were made, with the face each was given.
  // A row reports the bot's conversation and all its tasks: Release has two tasks running, PR watch waits on
  // you in its own conversation while its task runs, Docs is at work in its conversation.
  const rows=await js('[...document.querySelectorAll("[data-sidebar-bots] [data-bot-row]")].map(e=>[e.dataset.sessionId,e.querySelector("[data-bot-avatar]").dataset.botAvatar,e.querySelector("span.truncate").textContent,(e.querySelector("[data-task-needs-you]")||{}).textContent||null,e.hasAttribute("data-bot-working"),!!e.querySelector("[data-task-age]")])');
  assert.deepEqual(rows,[
   ['release','circle:orange','Release',null,true,false],
   ['watch','squircle:blue','PR watch','Needs you',true,false],
   ['docs','blob:green','Docs',null,true,false],
  ]);
  assert.equal(await js('document.querySelector("[data-bots-heading]").textContent.trim()'),'Bots');
  // No Working text: a bot at work says so by its face. The row's name says it for screen readers, with the numbers.
  assert.doesNotMatch(await js('document.querySelector("[data-sidebar-bots]").textContent'),/Working/);
  assert.deepEqual(await js('[...document.querySelectorAll("[data-sidebar-bots] [data-bot-row]")].map(e=>e.getAttribute("aria-label"))'),
   ['Release, Releases, working on 2 tasks','PR watch, Pull requests, working on 1 task, 1 needs you','Docs, working on 1 task']);
  // Two lines, 44px, with a 24px face; the main bot's row is the same.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-sidebar-main-bot] [data-main-bot-row],[data-sidebar-bots] [data-bot-row]")].map(e=>[e.getBoundingClientRect().height,e.querySelector("[data-bot-face]").offsetWidth,e.querySelector("[data-bot-avatar]").offsetWidth])'),
   [[44,24,24],[44,24,24],[44,24,24],[44,24,24]]);
  // Its role stands under its name, a size smaller; Needs you takes its place while something waits; a bot given no role shows its name alone.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-sidebar-bots] [data-bot-row]")].map(e=>(e.querySelector("[data-bot-role]")||{}).textContent||null)'),['Releases',null,null]);
  assert.deepEqual(await js('(()=>{const name=document.querySelector("[data-bot-row=b1] span.truncate").getBoundingClientRect(),role=document.querySelector("[data-bot-row=b1] [data-bot-role]"),r=role.getBoundingClientRect();return [r.top>=name.bottom-1,r.left===name.left,getComputedStyle(role).fontSize]})()'),[true,true,'12px']);
  assert.equal(await js('(()=>{const row=document.querySelector("[data-bot-row=b2]");return row.querySelectorAll("[data-task-needs-you]").length+":"+getComputedStyle(row.querySelector("[data-task-needs-you]")).fontSize+":"+/[0-9]/.test(row.textContent)})()'),'1:12px:false','one Needs you, with no number');
  // The amber dot hangs on the face's frame, at its lower right.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-sidebar-bots] [data-bot-row]")].map(e=>!!e.querySelector("[data-bot-face-waiting]"))'),[false,true,false]);
  assert.deepEqual(await js('(()=>{const f=document.querySelector("[data-bot-row=b2] [data-bot-face]").getBoundingClientRect(),d=document.querySelector("[data-bot-row=b2] [data-bot-face-waiting]").getBoundingClientRect();return [d.width,d.right-f.right,d.bottom-f.bottom]})()'),[8,2,2]);
  // A working bot's head tilts every 3s, about its centre, each bot at its own point of the cycle; the eyes go with it.
  const tilt=()=>js('[...document.querySelectorAll("[data-sidebar-bots] [data-bot-row]")].map(e=>{const head=getComputedStyle(e.querySelector("[data-bot-avatar]")),eye=getComputedStyle(e.querySelector("[data-bot-avatar] i"));return [head.animationName,head.animationDuration,head.animationDelay,head.animationIterationCount,eye.animationName,eye.animationDelay]})');
  assert.equal(await inactive(),false,'the window is in front');
  assert.deepEqual(await tilt(),[
   ['bot-head-lean','3s','-1.854s','infinite','bot-head-eyes','-1.854s'],
   ['bot-head-lean','3s','-0.708s','infinite','bot-head-eyes','-0.708s'],
   ['bot-head-lean','3s','-2.562s','infinite','bot-head-eyes','-2.562s'],
  ]);
  assert.equal(await js('getComputedStyle(document.querySelector("[data-main-bot-row] [data-bot-avatar]")).animationName'),'none','an idle bot keeps still');
  // 2.3s into its cycle, the head leans 20 degrees and the eyes have slid 1.6px; the dot and the row stay where they were.
  assert.deepEqual(await js('(()=>{const row=document.querySelector("[data-bot-row=b2]"),head=row.querySelector("[data-bot-avatar]"),at=2300+parseFloat(getComputedStyle(head).animationDelay)*1000;for(const a of [...head.getAnimations(),...head.querySelector("i").getAnimations()]){a.pause();a.currentTime=at}const m=new DOMMatrix(getComputedStyle(head).transform),f=row.querySelector("[data-bot-face]").getBoundingClientRect(),d=row.querySelector("[data-bot-face-waiting]").getBoundingClientRect();const out=[Math.round(Math.atan2(m.b,m.a)*180/Math.PI),m.e,m.f,new DOMMatrix(getComputedStyle(head.querySelector("i")).transform).e,d.right-f.right,d.bottom-f.bottom,row.getBoundingClientRect().height];for(const a of [...head.getAnimations(),...head.querySelector("i").getAnimations()])a.play();return out})()'),[20,0,0,1.6,2,2,44]);
  await screenshot('bots-tilt');
  // The keyboard going elsewhere inside the window (the browser pane is a view of its own there) takes the focus
  // from this page, not from the window: the heads go on. The page's own focus is not what stills them.
  await js('document.hasFocus=()=>false;window.dispatchEvent(new Event("blur"));0');await delay(150);
  assert.equal(await js('document.hasFocus()'),false);
  assert.equal(await inactive(),false);
  assert.deepEqual((await tilt()).map(row=>[row[0],row[4]]),[['bot-head-lean','bot-head-eyes'],['bot-head-lean','bot-head-eyes'],['bot-head-lean','bot-head-eyes']],'the page lost the keyboard, the window did not: still tilting');
  // The window going behind another stills the heads; coming back starts them again. Task spinners are not touched.
  host.emit('blur');await delay(150);
  assert.equal(await inactive(),true);
  assert.deepEqual((await tilt()).map(row=>[row[0],row[4]]),[['none','none'],['none','none'],['none','none']]);
  assert.equal(await js('getComputedStyle(document.querySelector("[data-bot-tasks] [data-task-icon=running]")).animationName'),'spin');
  // ...whatever the page thinks of its own focus meanwhile.
  await js('document.hasFocus=()=>true;window.dispatchEvent(new Event("focus"));0');await delay(100);
  assert.deepEqual((await tilt()).map(row=>row[0]),['none','none','none']);
  host.emit('focus');await delay(150);
  assert.equal(await inactive(),false);
  assert.deepEqual((await tilt()).map(row=>[row[0],row[2]]),[['bot-head-lean','-1.854s'],['bot-head-lean','-0.708s'],['bot-head-lean','-2.562s']],'back in front, each head at its own point again');
  await js('delete document.hasFocus;0');
  // With motion reduced the heads keep still, and a ring on the frame stands for the tilt: at the lower right, or at the upper right when the amber dot is there.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-sidebar-bots] [data-bot-row] [data-bot-face-working]")].map(e=>getComputedStyle(e).display)'),['none','none','none'],'no ring while the heads move');
  await js('document.documentElement.setAttribute("data-reduce-motion","true");0');await delay(100);
  assert.deepEqual((await tilt()).map(row=>[row[0],row[4]]),[['none','none'],['none','none'],['none','none']]);
  assert.deepEqual(await js('[...document.querySelectorAll("[data-sidebar-bots] [data-bot-row]")].map(e=>{const f=e.querySelector("[data-bot-face]").getBoundingClientRect(),ring=e.querySelector("[data-bot-face-working]"),r=ring.getBoundingClientRect();return [getComputedStyle(ring).display,r.width,r.right-f.right,Math.round(r.top-f.top),Math.round(r.bottom-f.bottom)]})'),
   [['block',8,2,18,2],['block',8,2,-2,-18],['block',8,2,18,2]]);
  await screenshot('bots-reduced-motion');
  await js('document.documentElement.removeAttribute("data-reduce-motion");0');await delay(100);
  // The heading is where a bot is made.
  assert.equal(await js('document.querySelector("[data-bots-heading] [data-new-bot]").getAttribute("aria-label")'),'New bot');
  // The work a bot started that is still going hangs under it; work that is done does not.
  // So does a task it was given, while it is going: the one that changed last first.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-bot-family=b1] [data-session-id]")].map(e=>e.dataset.sessionId)'),['release','work1','given1']);
  // A bot with no more than five tasks has no Show more.
  assert.equal(await js('!!document.querySelector("[data-sidebar-bots] [data-bot-tasks-more]")'),false);
  // A task under a bot is one line, 28px: its icon, title and age, with no second line. One that runs still spins.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-bot-tasks] [data-session-id]")].map(e=>[e.dataset.sessionId,e.getBoundingClientRect().height,e.querySelector("svg[role=img]").getAttribute("aria-label"),!!e.querySelector("[data-task-age]"),!!e.querySelector("[data-task-needs-you]"),!!e.querySelector("[data-active-task-preview]")])'),[
   ['work1',28,'Running',true,false,false],
   ['given1',28,'Running',true,false,false],
   ['ask1',28,'Running',true,false,false],
  ]);
  assert.equal(await js('getComputedStyle(document.querySelector("[data-bot-tasks] [data-task-icon=running]")).animationName'),'spin');
  // In Active a task keeps its two lines.
  assert.equal(await js('(()=>{const row=document.querySelector("[data-active-tasks] [data-session-id=task1]");return row.getBoundingClientRect().height+":"+!!row.querySelector("[data-active-task-preview]")})()'),'68:true');
  // A task that comes to wait on you says so by its icon, named for screen readers, and keeps its age; Needs you goes on the bot's row, once.
  await js('(()=>{const s=qa.app.getState().sessions;qa.app.setState({sessions:{...s,given1:{...s.given1,status:"idle",permissionRequests:[{toolUseId:"p9",toolName:"Bash",input:{command:"git tag v0.1.0"}}]}}})})();0');await delay(150);
  assert.deepEqual(await js('(()=>{const row=document.querySelector("[data-bot-tasks=b1] [data-session-id=given1]");return [row.dataset.taskState,row.querySelector("svg[role=img]").getAttribute("aria-label"),row.querySelector("svg[role=img] circle").getAttribute("fill"),!!row.querySelector("[data-task-age]"),row.textContent.includes("Needs you")]})()'),['needs-input','Needs input','var(--warning)',true,false]);
  assert.deepEqual(await js('(()=>{const row=document.querySelector("[data-bot-row=b1]");return [row.getAttribute("aria-label"),(row.querySelector("[data-task-needs-you]")||{}).textContent||null,!!row.querySelector("[data-bot-role]"),!!row.querySelector("[data-bot-face-waiting]"),row.hasAttribute("data-bot-working")]})()'),
   ['Release, Releases, working on 1 task, 1 needs you','Needs you',false,true,true]);
  await screenshot('bots-running-and-waiting');
  // Folded, the bot goes on saying it: its tasks are away, its face and Needs you are not.
  await js('document.querySelector("[data-bot-tasks-toggle=b1]").click();0');await delay(120);
  assert.deepEqual(await js('(()=>{const row=document.querySelector("[data-bot-row=b1]");return [!!document.querySelector("[data-bot-tasks=b1]"),(row.querySelector("[data-task-needs-you]")||{}).textContent||null,getComputedStyle(row.querySelector("[data-bot-avatar]")).animationName,row.getBoundingClientRect().height]})()'),[false,'Needs you','bot-head-lean',44]);
  await js('document.querySelector("[data-bot-tasks-toggle=b1]").click();0');await delay(120);
  // The main bot says where its own conversation stands the same way. It asks you something mid-turn (the turn is
  // still running): Needs you and the amber dot, no tilt, on its row and on its face beside the folded heading.
  await js('(()=>{const s=qa.app.getState().sessions;qa.app.setState({mainBotSessionId:"aegis",sessions:{...s,aegis:{...s.docs,id:"aegis",title:"Aegis",status:"running",permissionRequests:[]}}})})();0');await delay(150);
  const mainRow=()=>js('(()=>{const row=document.querySelector("[data-main-bot-row]");return [row.getAttribute("aria-label"),row.textContent,row.hasAttribute("data-bot-working"),row.hasAttribute("data-bot-waiting"),getComputedStyle(row.querySelector("[data-bot-avatar]")).animationName,!!row.querySelector("[data-bot-face-waiting]"),row.getBoundingClientRect().height]})()');
  assert.deepEqual(await mainRow(),['Aegis, Manager, working','AegisManager',true,false,'bot-head-lean',false,44]);
  await js('qa.app.getState().handleServerEvent({type:"permission.request",payload:{sessionId:"aegis",toolUseId:"q1",toolName:"AskUserQuestion",input:{questions:[{question:"Which branch?"}]}}});0');await delay(150);
  assert.equal(await js('qa.app.getState().sessions.aegis.status'),'running');
  assert.deepEqual(await mainRow(),['Aegis, Manager, needs you','AegisNeeds you',false,true,'none',true,44]);
  assert.deepEqual(await js('(()=>{const row=document.querySelector("[data-main-bot-row]"),label=row.querySelector("[data-task-needs-you]"),f=row.querySelector("[data-bot-face]").getBoundingClientRect(),d=row.querySelector("[data-bot-face-waiting]").getBoundingClientRect();return [getComputedStyle(label).fontSize,!!row.querySelector("[data-bot-role]"),d.right-f.right,d.bottom-f.bottom]})()'),['12px',false,2,2]);
  assert.deepEqual(await js('[...document.querySelectorAll("[data-active-tasks] [data-session-id]")].map(e=>e.dataset.sessionId)'),['task1','plain'],'its conversation is no task in Active');
  await screenshot('bots-main-bot-needs-you');
  await js('document.querySelector("[data-bots-toggle]").click();0');await delay(150);
  assert.deepEqual(await js('[...document.querySelectorAll("[data-bots-heading] [data-bot-busy-face]")].map(e=>[e.dataset.botBusyFace,e.title,getComputedStyle(e.querySelector("[data-bot-avatar]")).animationName,!!e.querySelector("[data-bot-face-waiting]")])'),[
   ['b1','Release, Releases, working on 1 task, 1 needs you','bot-head-lean',true],
   ['b2','PR watch, Pull requests, working on 1 task, 1 needs you','bot-head-lean',true],
   ['b3','Docs, working on 1 task','bot-head-lean',false],
  ]);
  // The main bot is not of the folded list: its own row stays above the heading and goes on saying Needs you.
  assert.deepEqual(await js('(()=>{const row=document.querySelector("[data-main-bot-row]");return [!!document.querySelector("[data-bots-list]"),row.getAttribute("aria-label"),!!row.querySelector("[data-task-needs-you]"),row.getBoundingClientRect().height]})()'),[false,'Aegis, Manager, needs you',true,44]);
  await screenshot('bots-folded-main-bot-needs-you');
  await js('document.querySelector("[data-bots-toggle]").click();0');await delay(150);
  // You answer: the question goes and the row is back to working, role and all.
  await js('qa.app.getState().handleServerEvent({type:"permission.dismissed",payload:{sessionId:"aegis",toolUseId:"q1"}});0');await delay(150);
  assert.deepEqual(await mainRow(),['Aegis, Manager, working','AegisManager',true,false,'bot-head-lean',false,44]);
  // Four heads at work now (the main bot and three bots): no two at the same point of the cycle.
  assert.equal(await js('new Set([...document.querySelectorAll("[data-sidebar-main-bot] .bot-head-working,[data-bots-list] .bot-head-working")].map(e=>getComputedStyle(e).animationDelay)).size'),4);
  await js('(()=>{const {aegis,...rest}=qa.app.getState().sessions;qa.app.setState({mainBotSessionId:null,sessions:rest})})();0');await delay(150);
  assert.deepEqual((await mainRow()).slice(0,4),['Aegis, Manager','AegisManager',false,false]);
  // The whole section folded: the heading lines up the busy bots' faces, the ones something waits on first, each
  // going on as on its row. No words beside them; the button's name says it. The heading keeps its height.
  const headingHeight=await js('document.querySelector("[data-bots-heading]").getBoundingClientRect().height');
  await js('document.querySelector("[data-bots-toggle]").click();0');await delay(150);
  assert.equal(await js('!!document.querySelector("[data-bots-list]")'),false);
  assert.deepEqual(await js('[...document.querySelectorAll("[data-bots-heading] [data-bot-busy-face]")].map(e=>[e.dataset.botBusyFace,e.querySelector("[data-bot-face]").offsetWidth,getComputedStyle(e.querySelector("[data-bot-avatar]")).animationName,!!e.querySelector("[data-bot-face-waiting]")])'),[
   ['b1',20,'bot-head-lean',true],
   ['b2',20,'bot-head-lean',true],
   ['b3',20,'bot-head-lean',false],
  ]);
  assert.equal(await js('document.querySelector("[data-bots-heading]").textContent.trim()'),'Bots');
  assert.equal(await js('document.querySelector("[data-bots-toggle]").getAttribute("aria-label")'),'Expand Bots: Release, Releases, working on 1 task, 1 needs you; PR watch, Pull requests, working on 1 task, 1 needs you; Docs, working on 1 task');
  assert.equal(await js('document.querySelector("[data-bots-heading]").getBoundingClientRect().height'),headingHeight);
  assert.equal(await js('(()=>{const h=document.querySelector("[data-bots-heading]").getBoundingClientRect();return [...document.querySelectorAll("[data-bot-busy-face]")].every(e=>{const r=e.getBoundingClientRect();return r.left>=h.left&&r.right<=h.right})})()'),true);
  await screenshot('bots-folded');
  await js('document.querySelector("[data-bots-toggle]").click();0');await delay(150);
  assert.equal(await js('document.querySelector("[data-bots-toggle]").getAttribute("aria-label")'),'Collapse Bots');
  await js('(()=>{const s=qa.app.getState().sessions;qa.app.setState({sessions:{...s,given1:{...s.given1,status:"running",permissionRequests:[]}}})})();0');await delay(150);
  // What Release asked PR watch hangs under PR watch, who does it, not under Release, who asked.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-bot-family=b2] [data-session-id]")].map(e=>e.dataset.sessionId)'),['watch','ask1']);
  // In the asker's conversation it is one line: who was asked, what, and how it stands; it opens that task.
  assert.equal(await js('document.querySelector("[data-qa=ask] [data-bot-ask]").textContent'),'AskedPR watchLast green commitWorking');
  assert.equal(await js('document.querySelector("[data-qa=ask] [data-bot-ask] [data-bot-avatar]").dataset.botAvatar'),'squircle:blue');
  // What the main bot wrote to a task a bot does reads as one speaker to another: its face and name, "sent to", the bot's face and name. The task is in the tooltip, and the line opens it.
  assert.equal(await js('document.querySelector("[data-qa=sent] [data-main-bot-task-line=message]").textContent'),'Aegissent toRelease');
  assert.deepEqual(await js('[...document.querySelectorAll("[data-qa=sent] [data-bot-avatar]")].map(e=>e.dataset.botAvatar)'),['circle:black','circle:orange']);
  assert.equal(await js('document.querySelector("[data-qa=sent] [data-main-bot-message-to]").dataset.mainBotMessageTo'),'b1');
  assert.match(await js('document.querySelector("[data-qa=sent] button").title'),/^Draft the 0\\.1\\.0 notes #131 · /,'the tooltip names the task with its number');
  assert.equal(await js('document.querySelector("[data-qa=sent] button").getAttribute("aria-label")'),'Aegis sent to Release: Draft the 0.1.0 notes #131');
  assert.equal(await js('!!document.querySelector("[data-qa=sent] [data-main-bot-task-number]")'),false,'the bot is named on the line, so the number stays with the title in the tooltip');
  assert.equal(await js('document.querySelector("[data-qa=sent] [data-main-bot-task-mark]").dataset.mainBotTaskMark'),'working','how the task stands shows beside it');
  // The main bot marked a task for the person: one line that names the task, with its number, and how it now stands, and opens it. One it could not mark says why.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-qa=marked] [data-main-bot-task-line=status]")].map(e=>[e.textContent,(e.querySelector("[data-main-bot-task-status]")||{dataset:{}}).dataset.mainBotTaskStatus||null,e.firstElementChild.tagName,e.firstElementChild.title])'),[
   ['Marked Check the changelog #120Completed','completed','BUTTON',''],
   ['Could not mark Draft the 0.1.0 notes #131',null,'DIV','"Draft the 0.1.0 notes" is still working. It can be marked ready for review once it has finished.'],
  ]);
  // A task a bot does says in its card who does it and who gave it; any other task says nothing.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-qa=task-card] [data-bot-task-card]")].map(e=>[e.dataset.botTaskCard,e.querySelector("[data-bot-task-done-by]").textContent,e.querySelector("[data-bot-task-given-by]").textContent])'),[
   ['b1','Done byReleaseReleases','Given byAegis'],
   ['b2','Done byPR watchPull requests','Given byRelease'],
   ['b1','Done byReleaseReleases','Given byMorning check'],
  ]);
  // A task an automation started names the automation, with a clock where a face would be.
  assert.equal(await js('!!document.querySelector("[data-bot-task-card=b1] ~ [data-bot-task-card=b1] [data-bot-task-given-by] svg")'),true);
  assert.equal(await js('!!document.querySelector("[data-bot-task-card=b1] ~ [data-bot-task-card=b1] [data-bot-task-given-by] [data-bot-avatar]")'),false);
  // Above the first message of a task a bot was handed: who gave it. One a bot asked for, or anybody's task, has no such line.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-qa=givers] [data-bot-task-giver-line]")].map(e=>[e.dataset.botTaskGiverLine,e.textContent,!!e.querySelector("[data-bot-avatar]")])'),[
   ['automation','Morning checkgave Release this task',false],
   ['aegis','Aegisgave Release this task',true],
  ]);
  // The main bot manages the bots: its row stands above their heading, outside the list.
  assert.equal(await js('document.querySelector("[data-sidebar-main-bot] [data-main-bot-row]").textContent'),'AegisManager');
  assert.equal(await js('!!document.querySelector("[data-sidebar-bots] [data-main-bot-row]")'),false);
  assert.equal(await js('(()=>{const row=document.querySelector("[data-main-bot-row]").getBoundingClientRect(),heading=document.querySelector("[data-bots-heading]").getBoundingClientRect(),first=document.querySelector("[data-bot-row]").getBoundingClientRect();return row.bottom<=heading.top&&heading.bottom<=first.top})()'),true);
  assert.equal(await js('document.querySelector("[data-main-bot-row] [data-bot-avatar]").dataset.botAvatar'),'circle:black');
  // Neither a bot nor its work is a task in Active; other tasks are.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-active-tasks] [data-session-id]")].map(e=>e.dataset.sessionId)'),['task1','plain']);
  // An eye is drawn, twice, in white.
  assert.deepEqual(await js('(()=>{const eyes=[...document.querySelector("[data-bot-row=b1] [data-bot-avatar]").children];return [eyes.length,getComputedStyle(eyes[0]).backgroundColor]})()'),[2,'rgb(255, 255, 255)']);

  // Its title: the face leads, and it has no place in a task list.
  assert.equal(await js('!!document.querySelector("[data-qa=title] [data-bot-avatar]")'),true);
  assert.equal(await js('!!document.querySelector("[data-qa=title] [data-session-task-number]")'),false);
  assert.equal(await js('document.querySelector("[data-qa=title] [data-bot-title-role]").textContent'),'Releases');
  // A task a bot does is a task like any other, with its number, and says whose it is.
  assert.equal(await js('!!document.querySelector("[data-qa=task-title] [data-session-task-number]")'),true);
  assert.equal(await js('document.querySelector("[data-qa=task-title] [data-task-bot]").textContent'),'Release');
  assert.equal(await js('document.querySelector("[data-qa=task-title] [data-task-bot]").dataset.taskBot'),'b1');
  assert.equal(await js('!!document.querySelector("[data-qa=title] [data-task-bot]")'),false);
  // A bot's conversation has no line under its title bar, as a task has none: both mark the row.
  assert.equal(await js('!!document.querySelector("[data-qa=title] [data-session-tasks-crumb]")'),false);
  assert.equal(await js('!!document.querySelector("[data-qa=title] [data-titlebar-seamless]")'),true);
  assert.equal(await js('!!document.querySelector("[data-qa=task-title] [data-titlebar-seamless]")'),true);

  // Its card: who it is, what it is for, and its notes.
  assert.equal(await js('document.querySelector("[data-bot-card]").textContent'),'ReleaseReleases');
  assert.equal(await js('document.querySelector("[data-bot-duty] p").textContent'),'Aegis releases: bump, CI, tag and notes.\\nAsk before tagging.');
  // The agent it runs on is not repeated here: the composer names it.
  assert.equal(await js('!!document.querySelector("[data-bot-runs-on]")'),false);
  assert.doesNotMatch(await js('document.querySelector("[data-qa=card]").textContent'),/Runs on/);
  // What it runs on a schedule is not here: that is the Automations page.
  assert.equal(await js('!!document.querySelector("[data-bot-routines]")'),false);
  assert.doesNotMatch(await js('document.querySelector("[data-qa=card]").textContent'),/Routine/i);
  assert.match(await js('document.querySelector("[data-bot-notes]").textContent'),/^Notes· 2release.*How a release goes, what needs your yesperson/);
  // Its tasks are not listed here a second time: the sidebar hangs them under the bot.
  assert.equal(await js('!!document.querySelector("[data-qa=card] [data-bot-tasks]")'),false);
  // No folder is shown: a bot is a role, and where it works comes with the work.
  assert.equal(await js('!!document.querySelector("[data-qa=card] section[aria-label=Folder]")'),false);
  // Nothing here starts a fresh context: Aegis does that by itself when the bot's context fills up.
  assert.equal(await js('!!document.querySelector("[data-bot-fresh-context]")'),false);
  assert.doesNotMatch(await js('document.querySelector("[data-qa=card]").textContent'),/fresh context/i);

  // What a new bot was told to make it greet draws nothing: its greeting opens the conversation.
  assert.equal(await js('document.querySelector("[data-qa=created]").childElementCount'),0);
  assert.equal(await js('document.querySelector("[data-qa=created]").textContent'),'');
  // Make this a bot: the face follows the name until one is picked; a name that is taken says so and the dialog stays.
  await js('window.qa.openMake()');await delay(200);
  assert.equal(await js('document.querySelector("[data-bot-dialog=make] h2").textContent'),'Make this a bot');
  assert.match(await js('document.querySelector("[data-bot-facts]").textContent'),/Runs on Codex.*Your Codex settings are not changed\\./);
  assert.equal(await js('document.querySelector("[data-bot-dialog] button[type=submit]").disabled'),true,'no name yet');
  await type('[data-bot-dialog] input','Release');
  await screenshot('make-dialog');
  await js('document.querySelector("[data-bot-dialog] button[type=submit]").click()');await delay(250);
  assert.match(await js('document.querySelector("[data-bot-dialog] [role=alert]").textContent'),/already a bot called "Release"/);
  await type('[data-bot-dialog] input','Shipper');
  await js('document.querySelector("[data-bot-dialog] [role=radiogroup][aria-label=Shape] button[aria-label=egg]").click()');
  await js('document.querySelector("[data-bot-dialog] [role=radiogroup][aria-label=Color] button[aria-label=purple]").click()');await delay(100);
  assert.equal(await js('document.querySelector("[data-bot-look] [data-bot-avatar]").dataset.botAvatar'),'egg:purple');
  await js('document.querySelector("[data-bot-dialog] button[type=submit]").click()');await delay(400);
  assert.equal(await js('!!document.querySelector("[data-bot-dialog]")'),false,'made: the dialog closes');
  assert.deepEqual(made[1],['plain',{name:'Shipper',role:'',instructions:'',avatarShape:'egg',avatarColor:'purple'}]);
  // The conversation leaves Active for Bots.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-sidebar-bots] [data-bot-row]")].map(e=>e.dataset.sessionId)'),['release','watch','docs','plain']);
  assert.deepEqual(await js('[...document.querySelectorAll("[data-active-tasks] [data-session-id]")].map(e=>e.dataset.sessionId)'),['task1']);

  // Edit: its words and look as they are, no word about what making one does.
  await js('window.qa.openEdit()');await delay(200);
  assert.equal(await js('document.querySelector("[data-bot-dialog=edit] input").value'),'Release');
  assert.equal(await js('!!document.querySelector("[data-bot-facts]")'),false);
  await js('document.querySelector("[data-bot-dialog] [role=radiogroup][aria-label=Color] button[aria-label=black]").click()');
  await js('document.querySelector("[data-bot-dialog] button[type=submit]").click()');await delay(400);
  assert.deepEqual(updated[0],['b1',{name:'Release',role:'Releases',instructions:'Aegis releases: bump, CI, tag and notes.\\nAsk before tagging.',avatarShape:'circle',avatarColor:'black'}]);
  assert.equal(await js('document.querySelector("[data-bot-row=b1] [data-bot-avatar]").dataset.botAvatar'),'circle:black');

  // New bot, from the + beside Bots: who it is, what it is for, and the agent it runs on, which is its for good.
  await js('document.querySelector("[data-new-bot]").click()');await delay(200);
  assert.equal(await js('document.querySelector("[data-bot-dialog=create] h2").textContent'),'New bot');
  assert.equal(await js('!!document.querySelector("[data-bot-facts]")'),false);
  // Labels only: no sentence beside a field explains it.
  assert.equal(await js('document.querySelector("[data-bot-agent]").textContent'),'Runs onClaude Code');
  assert.deepEqual(await js('[...document.querySelectorAll("[data-bot-dialog] label > span")].map(e=>e.textContent)'),['Name','Role','What is it for?']);
  assert.equal(await js('document.querySelector("[data-bot-dialog] h2").parentElement.childElementCount'),1,'no description under the title');
  assert.equal(await js('document.querySelector("[data-bot-dialog] button[type=submit]").disabled'),true,'no name yet');
  await type('[data-bot-dialog] input','Release');
  await js('document.querySelector("[data-bot-dialog] button[type=submit]").click()');await delay(250);
  assert.match(await js('document.querySelector("[data-bot-dialog] [role=alert]").textContent'),/already a bot called "Release"/);
  await type('[data-bot-dialog] input','Ada');
  await type('[data-bot-role-input]','Developer');
  await type('[data-bot-instructions-input]','Fix bugs.\\nRun the tests first.');
  // Runs on, Model and Reasoning effort: one grouped block, each a menu whose pick carries a check only.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-bot-defaults] > button, [data-bot-defaults] > div")].map(e=>e.firstElementChild.textContent)'),['Runs on','Model','Reasoning effort']);
  assert.equal(await js('document.querySelector("[data-bot-default-model]").textContent'),'ModelDefault');
  await js('document.querySelector("[data-bot-agent]").click()');await delay(150);
  // Only the Runs on menu is open, so its Codex row is the one there.
  await js('document.querySelector("[data-bot-choice-menu] [data-bot-choice=codex]").click()');await delay(150);
  assert.equal(await js('document.querySelector("[data-bot-agent]").textContent'),'Runs onCodex');
  await screenshot('new-bot-dialog');
  await js('document.querySelector("[data-bot-dialog] button[type=submit]").click()');await delay(400);
  assert.equal(await js('!!document.querySelector("[data-bot-dialog]")'),false,'created: the dialog closes');
  const draft=created[1];
  assert.deepEqual([draft.name,draft.role,draft.instructions,draft.provider],['Ada','Developer','Fix bugs.\\nRun the tests first.','codex']);
  // Default for both: nothing set, the bot runs as before.
  assert.deepEqual([draft.defaultModel,draft.defaultEffort],[null,null]);
  // It is opened, and listed with the bots.
  assert.equal(await js('window.qa.app.getState().activeSessionId'),'task1');
  assert.deepEqual(await js('[...document.querySelectorAll("[data-sidebar-bots] [data-bot-row]")].map(e=>e.dataset.sessionId)'),['release','watch','docs','plain','task1']);
  assert.equal(await js('document.querySelector("[data-bot-row=b5] [data-bot-role]").textContent'),'Developer');

  // The automation that gave a task opens the Automations page.
  await js('[...document.querySelectorAll("[data-qa=task-card] [data-bot-task-given-by]")].find(e=>e.textContent==="Given byMorning check").click()');await delay(150);
  assert.equal(await js('window.qa.app.getState().activeWorkspace'),'automations');
  await screenshot('after');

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
  console.log('Bots UI Electron regression passed');
} finally { await server?.close(); await rm(tmp, { recursive: true, force: true }); }
