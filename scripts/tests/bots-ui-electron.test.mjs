import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// Bots, rendered with the real components against fixtures: a bot has a row
// of its own above Active, with its face and its role, and the work sessions
// it started that are still going hang under it; neither is listed in Active.
// Its card shows who it is and what it is for, the agent it runs on, its
// routines with how each stands, and its notes. What a routine found comes into its conversation as one line. A
// bot is made from nothing with the + beside Bots (a name, a role, what it is
// for, a look and the agent it runs on), or a conversation is made one, and a
// routine is added from a dialog that asks when and what. The main bot is the
// first of the bots, as their manager; a task it gave a bot hangs under that
// bot and says in its title whose it is. What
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
import {SidebarActiveTasks} from '/src/ui/components/sidebar/SidebarActiveTasks.tsx';
import {SidebarBots} from '/src/ui/components/sidebar/SidebarBots.tsx';
import {EnvironmentBotSection, EnvironmentBotTaskSection} from '/src/ui/components/bots/EnvironmentBotSection.tsx';
import {SubSessionCard} from '/src/ui/components/follow-up/SubSessionCard.tsx';
import {MainBotTaskLine} from '/src/ui/components/main-bot/MainBotTaskLine.tsx';
import {BotDialogHost, openMakeBotDialog, openEditBotDialog} from '/src/ui/components/bots/BotDialog.tsx';
import {ConfirmDialogHost} from '/src/ui/components/ui/confirm-dialog.tsx';
import {RoutineDialogHost} from '/src/ui/components/bots/RoutineDialog.tsx';
import {SessionTitleActions} from '/src/ui/components/SessionTitleActions.tsx';
import {MessageCard} from '/src/ui/components/MessageCard.tsx';
import {useAppStore} from '/src/ui/store/useAppStore.ts';
import {useBotStore} from '/src/ui/store/useBotStore.ts';
import {useFollowUpStore} from '/src/ui/store/useFollowUpStore.ts';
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
 ['run1','Release · Morning check',{status:'completed',hiddenFromThreads:true,provider:'codex'},60],
];
useAppStore.setState({sessions:Object.fromEntries(rows.map(([id,title,extra,age])=>[id,{...base,id,isDraft:false,title,cwd:'/projects/coworker',projectCwd:'/projects/coworker',provider:'claude',messages:[],permissionRequests:[],envMode:'local',updatedAt:now-age*min,createdAt:now-age*min,...extra}]))});
const child=(id,parent,childId,title)=>({id,kind:'session',status:'started',place:'worktree',parentSessionId:parent,childSessionId:childId,title,reason:'',plan:'x',acceptanceCriteria:'',projectCwd:'/projects/coworker',provider:'codex',model:null,permissionMode:null,worktreeBranch:'aegis/x',baseRef:'main',toolUseId:null,detachedAt:null,botId:null,revision:1,createdAt:now,updatedAt:now,reports:[],lastError:null});
useFollowUpStore.setState({loaded:true,proposals:{f1:child('f1','release','work1','Fix the stream-perf check'),f2:child('f2','release','work2','Bump to 0.1.0'),f3:{...child('f3','release','ask1','Last green commit'),provider:'claude',botId:'b2',toolUseId:'toolu_ask'}}});
window.qa={app:useAppStore,bots:useBotStore,openMake:()=>openMakeBotDialog({id:'plain',title:'Release v0.0.99'},'Codex'),openEdit:()=>openEditBotDialog(useBotStore.getState().bots[0])};
const label={type:'user_prompt',prompt:'Routine: Morning check',workflowPrompt:'follow-up',createdAt:new Date(2026,11,2,9,0).getTime()};
function Card(){const bot=useBotStore(s=>s.bots[0]);const session=useAppStore(s=>s.sessions.release);return bot?<EnvironmentBotSection bot={bot} session={session} open onNavigate={()=>{}}/>:null}
function Harness(){
 const release=useAppStore(s=>s.sessions.release);
 const given=useAppStore(s=>s.sessions.given1);
 return <Tooltip.Provider><div style={{display:'flex',height:'100vh',background:'var(--bg-primary)'}}>
 <aside className="aegis-sidebar" style={{width:250,flexShrink:0,padding:'8px 0',background:'var(--app-sidebar-panel)'}}>
  <SidebarBots/>
  <div className="pb-1.5 pl-4 pr-2 pt-5 text-[13px] font-medium text-[var(--text-secondary)]">Active</div>
  <div className="px-2"><SidebarActiveTasks/></div>
 </aside>
 <main style={{flex:1,padding:'20px 28px',overflow:'auto'}}>
  <div data-qa="title" style={{display:'flex',height:40,alignItems:'center'}}><SessionTitleActions session={release} showMenu={false} tasksCrumb/></div>
  <div data-qa="task-title" style={{display:'flex',height:40,alignItems:'center'}}><SessionTitleActions session={given} showMenu={false} tasksCrumb/></div>
  <div data-qa="line" style={{maxWidth:560}}><MessageCard message={label} sessionId="release"/></div>
  <div data-qa="created" style={{maxWidth:560}}><MessageCard message={{type:'user_prompt',prompt:'Bot created',workflowPrompt:'event',createdAt:now}} sessionId="release"/></div>
  <div data-qa="sent" style={{maxWidth:560}}><MainBotTaskLine toolName="message_task" input={{task:'#131',message:'One more pass, please.'}} resultText={JSON.stringify({sessionId:'given1',title:'Draft the 0.1.0 notes'})} failed={false} pending={false}/></div>
  <div data-qa="ask" style={{maxWidth:560}}><SubSessionCard toolUseId="toolu_ask" input={{title:'Last green commit',bot:'PR watch'}} resultText={JSON.stringify({proposalId:'f3'})} failed={false}/></div>
  <div data-qa="task-card" className="overflow-hidden rounded-[20px] bg-[var(--popover-bg)] shadow-[var(--popover-shadow-lg)]" style={{width:300,marginTop:12,padding:'10px 0'}}><EnvironmentBotTaskSection sessionId="given1" onNavigate={()=>{}}/><EnvironmentBotTaskSection sessionId="ask1" onNavigate={()=>{}}/><EnvironmentBotTaskSection sessionId="task1" onNavigate={()=>{}}/></div>
 </main>
 <div data-qa="card" className="overflow-hidden rounded-[20px] bg-[var(--popover-bg)] shadow-[var(--popover-shadow-lg)]" style={{width:300,margin:12,alignSelf:'flex-start',padding:'10px 0'}}><Card/></div>
 <BotDialogHost/><RoutineDialogHost/><ConfirmDialogHost/><Toaster/>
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
 const routine=(id,name,extra)=>({id,botId:'b1',name,prompt:'Look at open pull requests and CI on master.',schedule:{kind:'daily',time:'09:00'},access:'read',enabled:true,pausedReason:null,nextRunAt:at+3600000,lastRunAt:null,lastOutcome:null,lastError:null,lastRunSessionId:null,running:false,createdAt:at,updatedAt:at,...extra});
 const routines=[
  routine('r1','Morning check',{lastRunAt:at-2*3600000,lastOutcome:'reported',lastRunSessionId:'run1'}),
  routine('r2','Release watch',{schedule:{kind:'interval',minutes:120},lastRunAt:at-30*60000,lastOutcome:'nothing'}),
  routine('r3','Docs links',{schedule:{kind:'weekly',day:1,time:'18:30'},lastRunAt:at-86400000,lastOutcome:'failed',lastError:'GitHub CLI is signed out.'}),
  routine('r4','Old check',{enabled:false,nextRunAt:null,pausedReason:'Paused after 3 runs in a row could not be done.'}),
 ];
 ipcMain.handle('bots-list',()=>bots);
 // Tasks the main bot gave Release: one still going, one long done.
 // And what Release asked PR watch, which is PR watch's task.
 ipcMain.handle('bots-tasks',()=>[{sessionId:'ask1',botId:'b2',givenBy:'bot',askedByBotId:'b1',createdAt:at-60000},{sessionId:'given1',botId:'b1',givenBy:'aegis',createdAt:at-5*60000},{sessionId:'given2',botId:'b1',givenBy:'aegis',createdAt:at-300*60000}]);
 ipcMain.handle('main-bot-open',()=>{throw new Error('not in this harness')});
 ipcMain.handle('bot-routines',(_e,id)=>id==='b1'?routines:[]);
 ipcMain.handle('bot-notes',(_e,id)=>id==='b1'?[{name:'release',description:'How a release goes, what needs your yes',updatedAt:at-60000},{name:'person',description:'Short answers, ask before tagging',updatedAt:at-4*86400000}]:[]);
 const made=[];const saved=[];const updated=[];const created=[];const freshened=[];
 ipcMain.handle('bot-create',(_e,draft)=>{created.push(draft);if(draft.name==='Release')return {ok:false,error:'There is already a bot called "Release".'};const b=bot('b5','task1',draft.name,draft.role,draft.instructions,draft.avatarShape,draft.avatarColor);bots.push(b);return {ok:true,bot:b,started:true}});
 ipcMain.handle('bot-fresh-context',(_e,id)=>{freshened.push(id);return {ok:true}});
 ipcMain.handle('bot-make',(_e,sessionId,draft)=>{made.push([sessionId,draft]);if(draft.name==='Release')return {ok:false,error:'There is already a bot called "Release".'};const b=bot('b4',sessionId,draft.name,draft.role,draft.instructions,draft.avatarShape,draft.avatarColor);bots.push(b);return {ok:true,bot:b}});
 ipcMain.handle('bot-update',(_e,id,draft)=>{updated.push([id,draft]);Object.assign(bots[0],draft);return {ok:true,bot:bots[0]}});
 ipcMain.handle('bot-routine-save',(_e,botId,draft,routineId)=>{saved.push([botId,draft,routineId]);const r=routine('r9',draft.name,{schedule:draft.schedule,prompt:draft.prompt});routines.push(r);return {ok:true,routine:r}});
 const win=new BrowserWindow({width:1180,height:780,show:true,webPreferences:{backgroundThrottling:false,preload:path.join(root,'dist-electron/electron/preload.cjs')}});
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const screenshot=async name=>{if(!process.env.QA_CAPTURE)return;fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage(undefined,{stayHidden:true})).toPNG())};
 const type=(selector,text)=>js('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');const proto=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:el.tagName==="SELECT"?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,"value").set.call(el,'+JSON.stringify(text)+');el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}))})()');
 try{
  await win.loadURL(process.env.QA_URL);
  await js('new Promise(r=>{const t=()=>document.querySelector("[data-sidebar-bots] [data-bot-row]")&&document.querySelector("[data-bot-routine]")?r():setTimeout(t,50);t()})');await delay(400);
  await screenshot('bots');

  // Bots: one row each, in the order they were made, with the face each was given.
  const rows=await js('[...document.querySelectorAll("[data-sidebar-bots] [data-bot-row]")].map(e=>[e.dataset.sessionId,e.querySelector("[data-bot-avatar]").dataset.botAvatar,e.querySelector("span.truncate").textContent,(e.querySelector("[data-task-needs-you]")||{}).textContent||null,!!e.querySelector("[data-bot-working]"),!!e.querySelector("[data-task-age]")])');
  assert.deepEqual(rows,[
   ['release','circle:orange','Release',null,false,true],
   ['watch','squircle:blue','PR watch','Needs you',false,false],
   ['docs','blob:green','Docs',null,true,false],
  ]);
  assert.equal(await js('document.querySelector("[data-bots-heading]").textContent.trim()'),'Bots');
  // Its role stands beside its name; a bot given none shows its name alone.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-sidebar-bots] [data-bot-row]")].map(e=>(e.querySelector("[data-bot-role]")||{}).textContent||null)'),['Releases','Pull requests',null]);
  // The heading is where a bot is made.
  assert.equal(await js('document.querySelector("[data-bots-heading] [data-new-bot]").getAttribute("aria-label")'),'New bot');
  // The work a bot started that is still going hangs under it; work that is done does not.
  // So does a task it was given, while it is going: the oldest first.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-bot-family=b1] [data-session-id]")].map(e=>e.dataset.sessionId)'),['release','given1','work1']);
  // What Release asked PR watch hangs under PR watch, who does it, not under Release, who asked.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-bot-family=b2] [data-session-id]")].map(e=>e.dataset.sessionId)'),['watch','ask1']);
  // In the asker's conversation it is one line: who was asked, what, and how it stands; it opens that task.
  assert.equal(await js('document.querySelector("[data-qa=ask] [data-bot-ask]").textContent'),'AskedPR watchLast green commitWorking');
  assert.equal(await js('document.querySelector("[data-qa=ask] [data-bot-ask] [data-bot-avatar]").dataset.botAvatar'),'squircle:blue');
  // What the main bot wrote to a task a bot does reads as one speaker to another: its face and name, "sent to", the bot's face and name. The task is in the tooltip, and the line opens it.
  assert.equal(await js('document.querySelector("[data-qa=sent] [data-main-bot-task-line=message]").textContent'),'Aegissent toRelease');
  assert.deepEqual(await js('[...document.querySelectorAll("[data-qa=sent] [data-bot-avatar]")].map(e=>e.dataset.botAvatar)'),['circle:black','circle:orange']);
  assert.equal(await js('document.querySelector("[data-qa=sent] [data-main-bot-message-to]").dataset.mainBotMessageTo'),'b1');
  assert.match(await js('document.querySelector("[data-qa=sent] button").title'),/^Draft the 0\\.1\\.0 notes/);
  assert.equal(await js('document.querySelector("[data-qa=sent] [data-main-bot-task-mark]").dataset.mainBotTaskMark'),'working','how the task stands shows beside it');
  // A task a bot does says in its card who does it and who gave it; any other task says nothing.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-qa=task-card] [data-bot-task-card]")].map(e=>[e.dataset.botTaskCard,e.querySelector("[data-bot-task-done-by]").textContent,e.querySelector("[data-bot-task-given-by]").textContent])'),[
   ['b1','Done byReleaseReleases','Given byAegis'],
   ['b2','Done byPR watchPull requests','Given byRelease'],
  ]);
  // The main bot is the first of the bots, as their manager.
  assert.equal(await js('document.querySelector("[data-sidebar-bots] [data-main-bot-row]").textContent'),'AegisManager');
  assert.equal(await js('(()=>{const rows=[...document.querySelectorAll("[data-sidebar-bots] [data-main-bot-row],[data-sidebar-bots] [data-bot-row]")];return rows[0].hasAttribute("data-main-bot-row")})()'),true);
  assert.equal(await js('document.querySelector("[data-main-bot-row] [data-bot-avatar]").dataset.botAvatar'),'circle:black');
  // Neither a bot nor its work is a task in Active; other tasks are, and a run of a routine is listed nowhere.
  assert.deepEqual(await js('[...document.querySelectorAll("[data-active-tasks] [data-session-id]")].map(e=>e.dataset.sessionId)'),['task1','plain']);
  assert.equal(await js('!!document.querySelector("[data-session-id=run1]")'),false);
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

  // Its card: who it is and what it is for, the agent it runs on, each routine with when it runs and how it stands, its notes.
  assert.equal(await js('document.querySelector("[data-bot-card]").textContent'),'ReleaseReleases');
  assert.equal(await js('document.querySelector("[data-bot-duty] p").textContent'),'Aegis releases: bump, CI, tag and notes.\\nAsk before tagging.');
  // The agent it runs on is not repeated here: the composer names it.
  assert.equal(await js('!!document.querySelector("[data-bot-runs-on]")'),false);
  assert.doesNotMatch(await js('document.querySelector("[data-qa=card]").textContent'),/Runs on/);
  const standing=await js('[...document.querySelectorAll("[data-bot-routine]")].map(e=>[e.querySelector(".truncate").textContent,e.querySelector(".tabular-nums").textContent,e.querySelector("[data-bot-routine-standing]").textContent,e.querySelector("[data-bot-routine-standing]").className.includes("warning")])');
  assert.deepEqual(standing,[
   ['Morning check','Daily 9:00 AM','Read only · found something 2h ago',false],
   ['Release watch','Every 2 hours','Read only · nothing new 30m ago',false],
   ['Docs links','Mondays 6:30 PM','Could not run: GitHub CLI is signed out.',true],
   ['Old check','Daily 9:00 AM','Paused after 3 runs in a row could not be done.',true],
  ]);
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
  // What a routine found: one line in the conversation, which opens that run.
  assert.match(await js('document.querySelector("[data-bot-routine-line]").textContent'),/^Ran Morning check9:00 AM · read only$/);
  await js('document.querySelector("[data-bot-routine-line] button").click()');await delay(150);
  assert.equal(await js('window.qa.app.getState().activeSessionId'),'run1','the line opens the run');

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
  assert.match(await js('document.querySelector("[data-bot-agent]").textContent'),/^Runs onClaude Code.*for good/);
  assert.equal(await js('document.querySelector("[data-bot-dialog] button[type=submit]").disabled'),true,'no name yet');
  await type('[data-bot-dialog] input','Release');
  await js('document.querySelector("[data-bot-dialog] button[type=submit]").click()');await delay(250);
  assert.match(await js('document.querySelector("[data-bot-dialog] [role=alert]").textContent'),/already a bot called "Release"/);
  await type('[data-bot-dialog] input','Ada');
  await type('[data-bot-role-input]','Developer');
  await type('[data-bot-instructions-input]','Fix bugs.\\nRun the tests first.');
  await js('document.querySelector("[data-bot-agent] button").click()');await delay(150);
  await js('[...document.querySelectorAll("[data-bot-agent] .popover-surface button")].find(b=>b.textContent.trim()==="Codex").click()');await delay(150);
  await screenshot('new-bot-dialog');
  await js('document.querySelector("[data-bot-dialog] button[type=submit]").click()');await delay(400);
  assert.equal(await js('!!document.querySelector("[data-bot-dialog]")'),false,'created: the dialog closes');
  const draft=created[1];
  assert.deepEqual([draft.name,draft.role,draft.instructions,draft.provider],['Ada','Developer','Fix bugs.\\nRun the tests first.','codex']);
  // It is opened, and listed with the bots.
  assert.equal(await js('window.qa.app.getState().activeSessionId'),'task1');
  assert.deepEqual(await js('[...document.querySelectorAll("[data-sidebar-bots] [data-bot-row]")].map(e=>e.dataset.sessionId)'),['release','watch','docs','plain','task1']);
  assert.equal(await js('document.querySelector("[data-bot-row=b5] [data-bot-role]").textContent'),'Developer');

  // Add routine: a name, when, and what to do; it says it only reads.
  await js('document.querySelector("[data-bot-add-routine]").click()');await delay(200);
  assert.equal(await js('document.querySelector("[data-routine-dialog] h2").textContent'),'New routine for Release');
  assert.match(await js('document.querySelector("[data-routine-access]").textContent'),/^Runs read-only, in a session of its own/);
  assert.equal(await js('document.querySelector("[data-routine-dialog] button[type=submit]").disabled'),true);
  await type('[data-routine-dialog] input:not([type=time])','Evening check');
  await type('[data-routine-dialog] textarea','Look at CI on master.');
  await type('[data-routine-dialog] select[aria-label="How often"]','weekly');await delay(100);
  await type('[data-routine-dialog] select[aria-label=Day]','5');
  await type('[data-routine-dialog] input[type=time]','18:30');await delay(100);
  await screenshot('routine-dialog');
  await js('document.querySelector("[data-routine-dialog] button[type=submit]").click()');await delay(400);
  assert.deepEqual(saved[0].slice(0,2),['b1',{name:'Evening check',prompt:'Look at CI on master.',schedule:{kind:'weekly',day:5,time:'18:30'}}]);
  assert.equal(saved[0][2]??null,null,'a new routine, not an edit');
  assert.equal(await js('!!document.querySelector("[data-routine-dialog]")'),false);
  assert.equal(await js('document.querySelectorAll("[data-bot-routine]").length'),5);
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
