import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';

const root = process.cwd();
await mkdir(path.join(root, '.aegis-design-qa'), { recursive: true });
const tmp = await mkdtemp(path.join(root, '.aegis-design-qa/new-thread-'));
const capture = path.join(root, 'output/playwright/new-thread-landing');
const harness = `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Tooltip} from '@base-ui-components/react/tooltip';
import {Toaster} from 'sonner';
import {NewSessionView} from '/src/ui/components/NewSessionView';
import {ChatPane} from '/src/ui/components/ChatPane';
import {useAppStore} from '/src/ui/store/useAppStore';
import {startLeaseFor} from '/src/ui/utils/start-lease.ts';
import {useBotStore} from '/src/ui/store/useBotStore';
import {useAppPreferences,useAppPreferencesLoaded} from '/src/ui/store/useAppPreferences';
import {useSessionGoalStore} from '/src/ui/hooks/useSessionGoal.ts';
import {EnvironmentPanelProvider,useEnvironmentPanelLayout} from '/src/ui/components/environment/EnvironmentPanelLayout';
import '/src/ui/index.css';
if (!localStorage.getItem('cowork.preferredProvider')) localStorage.setItem('cowork.preferredProvider','deepseek');
localStorage.setItem('cowork.preferredDeepseekModel','deepseek-flash');
const Alpha='/projects/My Personal Digital Garden';
const Beta='/projects/Beta';
const Notes='/projects/Notes';
const Long='/projects/A very long project name that should wrap naturally without truncating the destination or moving the composer away from the bottom';
window.qa={calls:[],Alpha,Beta,Notes,Long,store:useAppStore,browseResult:null,startLeaseFor,goals:useSessionGoalStore,bots:useBotStore,preferences:useAppPreferences,preferencesLoaded:useAppPreferencesLoaded};
window.electron={
 getRecentCwds:async()=>[Alpha,Beta,Notes,Long],selectDirectory:async()=>qa.browseResult,
 getSessionUserPrompts:async()=>[],sendClientEvent:e=>qa.calls.push(e),
 getGitBranches:async cwd=>{await new Promise(r=>setTimeout(r,120));return cwd===Notes?{ok:false}:{ok:true,entries:[{name:'main',current:true,remote:false},{name:'feature',current:false,remote:false}]};},
 gitCheckoutBranch:async p=>{qa.calls.push(p);return {ok:true};},
 getProjectGitSummary:async()=>({isGitRepository:true}),getProjectTree:async()=>null,
 getAgentRuntimeDirectory:async()=>({checkedAt:Date.now(),entries:[]}),
 chooseAttachments:async()=>({attachments:[{id:'file',name:'notes.txt',path:'/tmp/notes.txt',mimeType:'text/plain',size:10}],errors:[]}),
 getSessionGoal:async id=>({sessionId:id,supported:false,goal:null,revision:0}),onSessionGoalChanged:()=>()=>{},
};
for(const p of ['Claude','Codex','Kimi','Grok','Opencode','Pi','Bubble','Qoder','Deepseek','Devin','Mimo','Minimax','Antigravity'])window.electron['get'+p+'ModelConfig']=async()=>({defaultModel:null,options:[],availableModels:[]});
qa.mimoReads = 0;
window.electron.getMimoModelConfig = async () => {
  qa.mimoReads++;
  return {defaultModel:null, options:['test/mimo'], availableModels:[{id:'test/mimo',label:'MiMo test model',reasoningEfforts:[]}]};
};
window.electron.getDevinThoughtLevels=async()=>({model:null,levels:[],defaultLevel:null});
window.electron.getMinimaxThinkingEfforts=async()=>({model:null,levels:[],defaultLevel:null});window.electron.getAntigravityThoughtLevels=async()=>({model:null,levels:[],defaultLevel:null});
window.electron.getDeepseekModelConfig=async()=>({defaultModel:'deepseek-flash',options:['deepseek-flash'],availableModels:[{id:'deepseek-flash',name:'DeepSeek V4.1 Flash',reasoningEfforts:['none','high','max']}]});
const a=useAppStore.getState();a.setProjectCwd(Alpha);a.setShowNewSession(true);
a.setActiveChannelForProject(Beta,'beta-channel');
// Stands in for the environment card, which narrows a wide conversation.
function Card(){const set=useEnvironmentPanelLayout()?.setRequested;React.useEffect(()=>{set?.(true)},[set]);return null;}
function Harness(){
 const [draft,setDraft]=useState(false);qa.setDraft=()=>{const id=a.createDraftSession(Alpha);qa.draftId=id;setDraft(true);};
 const [hidden,setHidden]=useState(false);qa.setLandingHidden=setHidden;
 const id=useAppStore(s=>s.activeSessionId);
 return <Tooltip.Provider><div style={{height:'100vh',display:'flex',flexDirection:'column',background:'var(--bg-primary)',color:'var(--text-primary)'}}>
 <header style={{height:48,flexShrink:0,padding:'14px 24px',fontSize:13}}>New task</header>
 {draft?<EnvironmentPanelProvider><Card/><ChatPane paneId="primary" sessionId={id} isActive onActivate={()=>{}} codexModelConfig={{}} showHeader={false}/></EnvironmentPanelProvider>:hidden?<main>Settings</main>:<NewSessionView/>}
 <Toaster/>
 </div></Tooltip.Provider>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
`;
const main = String.raw`
const {app,BrowserWindow}=require('electron');
// CI runners have Reduce Motion on; tests expect the default motion preference.
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
app.setPath('userData',path.join(__dirname,'profile'));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 // Occluded windows are throttled on CI, which stalls requestAnimationFrame-driven animations.
const win=new BrowserWindow({width:1124,height:879,show:true,webPreferences:{backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error'){errors.push(e.message);console.error(e.message);}});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const until=async(code,label)=>{for(let i=0;i<100;i++){if(await js(code))return;await delay(100);}throw Error('Timed out: '+label);};
 const click=async selector=>{await js('document.querySelector('+JSON.stringify(selector)+').click()');await delay(180);};
 const key=async keyCode=>{win.webContents.sendInputEvent({type:'keyDown',keyCode});win.webContents.sendInputEvent({type:'keyUp',keyCode});await delay(180);};
 const shot=async name=>{await delay(200);fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage()).toPNG());};
 const rect=selector=>js('document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect().toJSON()');
 const measure=async()=>({surface:await rect('.aegis-composer-surface'),row:await rect('.aegis-composer-context-row'),height:await js('innerHeight')});
 // The controls above the composer: 36% down the space under the 48px header and 24px padding.
 const checkAnchor=(m,label)=>assert(Math.abs(m.row.top-(72+0.36*(m.height-72)))<2,label+': '+JSON.stringify(m));
 const project=()=>js('document.querySelector("[aria-label=\\"Project folder\\"]")?.textContent');
 // Whichever side has room: off its button, and whole inside the window.
 const checkMenu=async button=>{const m=await rect('[role="menu"]');const b=await rect(button);assert((m.top>=b.bottom-1||m.bottom<=b.top+1)&&m.top>=0&&m.bottom<=await js('innerHeight'),button+' menu: '+JSON.stringify({m,b}));};
 const checkContextTray=async()=>{
  const row=await rect('.aegis-composer-context-row');const surface=await rect('.aegis-composer-surface');
  assert.equal(surface.top-row.bottom,6,'environment controls sit right above the input');
  const pill=await rect('[aria-label="Project folder"] span');const field=await rect('[role=textbox]');
  assert.equal(pill.left,field.left+16,'the project name lines up with the text');
  assert(await js('Array.from(document.querySelectorAll(".aegis-composer-context-row button")).every(b=>b.getBoundingClientRect().bottom<=document.querySelector(".aegis-composer-surface").getBoundingClientRect().top)'),'input does not cover environment controls');
 };
 const select=async(entrance,destination)=>{await click(entrance);await until('document.activeElement?.getAttribute("aria-label")==="Search projects"','project search takes focus');await js('Array.from(document.querySelectorAll("[cmdk-item][title]")).find(x=>x.title===qa.'+destination+').click()');await delay(250);};
 try{
  await win.loadURL(process.env.QA_URL);await until('!!window.qa && !!document.querySelector("[role=textbox]")','initial composer');
  await until('!!document.querySelector("button[title=\\"Switch branch\\"]")','branch control');
  const initial=await measure();checkAnchor(initial,'composer sits above the middle');
  assert.equal(await js('!!document.querySelector("h1")'),false,'a new task shows the composer alone');
  await checkContextTray();
  await shot('new-task-light');
  await win.webContents.sendInputEvent({type:'mouseMove',x:0,y:0});
  // The same anchor survives window resizing and longer input.
  win.setContentSize(920,1000);await delay(200);const tall=await measure();checkAnchor(tall,'tall window');
  await js('document.querySelector("[role=textbox]").focus();document.execCommand("insertText",false,"Keep this draft while switching projects")');
  await click('[aria-label="Add files or photos"]');
  await until('!!document.querySelector("[aria-label=\\"Remove attachment\\"]")','attachment');
  const grown=await measure();assert(grown.surface.height>tall.surface.height);
  assert.equal(grown.surface.top,tall.surface.top,'the composer grows downward');
  await select('[aria-label="Project folder"]','Beta');
  assert.equal(await js('qa.store.getState().showNewSession'),true,'heading selection keeps first-entry surface');
  assert((await js('document.querySelector("[role=textbox]").textContent')).includes('Keep this draft'));
  assert.equal(await js('document.querySelectorAll("[aria-label=\\"Remove attachment\\"]").length'),1);
  await select('[aria-label="Project folder"]','Notes');
  assert.equal(await project(),'Notes');
  assert.equal(await js('!!document.querySelector("button[title=\\"Switch branch\\"]")'),false);
  // No stale Git controls from the previous project while new metadata loads.
  await select('[aria-label="Project folder"]','Long');
  await shot('long-project');
  win.setContentSize(390,600);
  await until('innerWidth===390 && innerHeight<=600','short narrow viewport');
  await checkContextTray();
  win.setContentSize(390,700);await delay(200);
  const narrow=await measure();checkAnchor(narrow,'long project names keep the composer in place');
  await checkContextTray();
  assert.equal(await js('document.documentElement.scrollWidth>innerWidth'),false);
  assert(await js('Array.from(document.querySelectorAll(".aegis-composer-toolbar button,.aegis-composer-context-row button")).every(b=>{const r=b.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;})'),'all controls remain inside viewport');
  await shot('new-task-narrow');
  // Menus stay clear of their buttons, escape closes, and focus returns.
  await click('[aria-label="Select agent and model"]');
  await checkMenu('[aria-label="Select agent and model"]');
  await shot('model-menu-narrow');await key('Escape');
  await click('[data-composer-control="permission"]');
  await checkMenu('[data-composer-control="permission"]');
  await key('ArrowDown');await key('Escape');
  assert.equal(await js('document.activeElement.getAttribute("data-composer-control")'),'permission');
  await click('[data-composer-control="preset"]');
  await checkMenu('[data-composer-control="preset"]');
  await key('Escape');
  await click('[data-composer-control="permission"]');
  await js('qa.store.setState({pendingStart:true})');await delay(150);
  assert.equal(await js('!!document.querySelector("[role=menu]")'),false,'starting closes permission menu');
  await js('qa.store.setState({pendingStart:false})');
  await click('[data-composer-control="preset"]');await shot('preset-menu');
  await js('qa.store.setState({pendingStart:true})');await delay(150);
  assert.equal(await js('!!document.querySelector("[role=menu]")'),false,'starting closes preset menu');
  await js('qa.store.setState({pendingStart:false})');await delay(150);
  // Clicking the input surface (outside controls) focuses the editor.
  await js('document.activeElement.blur();document.querySelector(".aegis-composer-surface").dispatchEvent(new MouseEvent("mousedown",{bubbles:true,button:0,cancelable:true}))');
  assert.equal(await js('document.activeElement.getAttribute("role")'),'textbox');
  await js('qa.store.getState().setTheme("dark")');await shot('new-task-dark');
  // A short window gives up the space above the composer before it scrolls.
  win.setContentSize(600,420);await delay(180);
  await js('const landing=document.querySelector(".aegis-new-thread-landing");landing.scrollTop=landing.scrollHeight');
  await delay(100);assert((await rect('.aegis-composer-context-row')).bottom<=420);
  await shot('new-task-short');
  // "No project" in the picker turns the task into a chat that gets its own folder.
  win.setContentSize(1124,879);await delay(180);
  const pickNoProject=async(entrance,name)=>{await click(entrance);if(name)await shot(name);assert.deepEqual(await js('Array.from(document.querySelectorAll("[cmdk-item]")).slice(-2).map(x=>x.textContent)'),['New project',"Don't work in a project"],'actions sit below the projects');await js('document.querySelector("[cmdk-item][data-value=__no_project__]").click()');await delay(250);};
  await pickNoProject('[aria-label="Project folder"]','picker-no-project');
  assert.equal(await js('document.querySelector("[aria-label=\\"Project folder\\"]").textContent'),'No project');
  assert.equal(await js('document.body.textContent.includes("Files go to")'),false,'no note about where files go');
  assert.equal(await js('!!document.querySelector("button[title=\\"Switch branch\\"]")'),false,'a chat has no branch');
  assert.equal(await js('qa.store.getState().projectCwd'),await js('qa.Long'),'the last project stays the default');
  await shot('new-task-no-project');
  await click('[aria-label="Project folder"]');
  assert.deepEqual(await js('Array.from(document.querySelectorAll("[cmdk-item][data-current],[cmdk-item][data-selected=true]")).map(x=>x.getAttribute("data-value"))'),['__no_project__'],'only the current choice is highlighted');
  await shot('picker-no-project-current');await key('Escape');
  const text=()=>js('document.querySelector("[role=textbox]").innerText');
  const chips=()=>js('document.querySelectorAll("[aria-label=\\"Remove attachment\\"]").length');
  const editable=()=>js('document.querySelector("[role=textbox]").getAttribute("contenteditable")');
  const starts=()=>js('qa.calls.filter(e=>e.type==="session.start").length');
  const fail=id=>js('qa.store.getState().handleServerEvent({type:"runner.error",payload:{message:"Could not create a folder for this chat."'+(id?',startId:'+JSON.stringify(id):'')+'}})').then(()=>delay(250));
  const lastStart=()=>js('qa.calls.filter(e=>e.type==="session.start").at(-1).payload.startId');
  // Two clicks in the same instant start one conversation: Send takes the
  // composer's lease before it prepares the message.
  await js('{const b=document.querySelector("[aria-label=\\"Send\\"]");b.click();b.click()}');
  await until('qa.calls.some(e=>e.type==="session.start")','chat start');await delay(200);
  assert.equal(await starts(),1,'one start for a double click');
  assert.deepEqual(await js('(({cwd,chat,createIsolatedWorkspace})=>({cwd:cwd??null,chat,createIsolatedWorkspace:createIsolatedWorkspace??null}))(qa.calls.find(e=>e.type==="session.start").payload)'),{cwd:null,chat:true,createIsolatedWorkspace:null});
  const sentStart=await lastStart();
  assert.ok(sentStart,'a composer start carries its id');
  // The message stays in the composer, locked, until its conversation exists.
  assert.match(await text(),/Keep this draft while switching projects/);
  assert.equal(await chips(),1);
  assert.equal(await editable(),'false','locked while starting');
  // An error that is not this start's (it clears the app-wide pending flag) leaves it locked.
  await fail(null);
  assert.equal(await editable(),'false','an unrelated error keeps it locked');
  await js('document.querySelector("[aria-label=\\"Send\\"]").click()');await delay(200);
  assert.equal(await starts(),1,'still no second start');
  // Its own failure unlocks it with the text untouched.
  await fail(sentStart);
  assert.equal(await editable(),'true','its own failure unlocks it');
  assert.equal((await text()).match(/Keep this draft/g).length,1,'the text is there once');
  assert.equal(await chips(),1);
  assert.equal(await js('qa.store.getState().pendingStart'),false);
  // Off screen when the start fails: the text is back when the page is.
  await click('[aria-label="Send"]');
  await until('qa.calls.filter(e=>e.type==="session.start").length===2','second chat start');
  const awayStart=await lastStart();
  assert.notEqual(awayStart,sentStart,'each start has its own id');
  await js('qa.setLandingHidden(true)');await delay(200);
  await fail(awayStart);
  await js('qa.setLandingHidden(false)');
  await until('!!document.querySelector("[role=textbox]") && document.querySelector("[role=textbox]").innerText.includes("Keep this draft")','text back after returning');
  assert.equal(await editable(),'true');
  assert.equal(await chips(),1);
  assert.equal(await js('qa.startLeaseFor("new-session")??null'),null,'shown, so nothing waits any more');
  // It comes back going where it was going: No project, not the last project.
  assert.equal(await js('document.querySelector("[aria-label=\\"Project folder\\"]").textContent'),'No project');
  // Back on screen while still starting: shown and locked; success clears it.
  await js('qa.goals.getState().setDraft("__new_session__",true)');
  await click('[aria-label="Send"]');
  await until('qa.calls.filter(e=>e.type==="session.start").length===3','third chat start');
  const liveStart=await lastStart();
  await js('qa.setLandingHidden(true)');await delay(200);
  await js('qa.setLandingHidden(false)');
  await until('!!document.querySelector("[role=textbox]") && document.querySelector("[role=textbox]").innerText.includes("Keep this draft")','pending text shown again');
  assert.equal(await js('qa.goals.getState().drafts.__new_session__'),true,'goal mode stays while starting');
  assert.equal(await editable(),'false','still locked while starting');
  await js('qa.store.getState().handleServerEvent({type:"session.status",payload:{sessionId:"chat-created",status:"running",startId:'+JSON.stringify(liveStart)+',title:"Chat",cwd:"/tmp/chats/2026-10-31/keep-this-draft",projectCwd:"/tmp/chats/2026-10-31/keep-this-draft",isChat:true,provider:"deepseek"}})');
  await until('document.querySelector("[role=textbox]").innerText.trim()===""','cleared once the conversation exists');
  assert.equal(await editable(),'true');
  assert.equal(await chips(),0);
  // A late error for a start that succeeded brings nothing back.
  await fail(liveStart);
  assert.equal((await text()).trim(),'','nothing comes back after success');
  await js('qa.store.getState().clearGlobalError()');
  // Goal mode ends with a successful start even when the page was away then.
  await js('qa.goals.getState().setDraft("__new_session__",true)');
  await js('{const t=document.querySelector("[role=textbox]");t.focus();document.execCommand("insertText",false,"Reach the goal")}');await delay(150);
  await click('[aria-label="Send"]');
  await until('qa.calls.filter(e=>e.type==="session.start").length===4','goal start');
  const goalStart=await lastStart();
  await js('qa.setLandingHidden(true)');await delay(200);
  await js('qa.store.getState().handleServerEvent({type:"session.status",payload:{sessionId:"chat-goal",status:"running",startId:'+JSON.stringify(goalStart)+',title:"Goal",cwd:"/tmp/chats/2026-10-31/reach-the-goal",projectCwd:"/tmp/chats/2026-10-31/reach-the-goal",isChat:true,provider:"deepseek"}})');await delay(150);
  assert.equal(await js('qa.goals.getState().drafts.__new_session__'),false,'goal mode ended while the page was away');
  await js('qa.setLandingHidden(false)');
  await until('!!document.querySelector("[role=textbox]")','landing back');
  assert.equal((await text()).trim(),'','a new page after success is empty');
  // A failed project start comes back to that project, even if the last
  // project changed meanwhile; sending again goes there.
  await select('[aria-label="Project folder"]','Beta');
  await js('{const t=document.querySelector("[role=textbox]");t.focus();document.execCommand("insertText",false,"Fix the Beta build")}');await delay(150);
  await click('[aria-label="Send"]');
  await until('qa.calls.filter(e=>e.type==="session.start").length===5','project start');
  const projectStart=await lastStart();
  assert.equal(await js('qa.calls.filter(e=>e.type==="session.start").at(-1).payload.cwd'),await js('qa.Beta'));
  await js('qa.setLandingHidden(true)');await delay(200);
  await js('qa.store.getState().setProjectCwd(qa.Alpha)');
  await fail(projectStart);
  await js('qa.setLandingHidden(false)');
  await until('!!document.querySelector("[role=textbox]") && document.querySelector("[role=textbox]").innerText.includes("Fix the Beta build")','project text back');
  await until('document.querySelector("[aria-label=\\"Project folder\\"]").textContent==="Beta"','the Beta project is back');
  await click('[aria-label="Send"]');
  await until('qa.calls.filter(e=>e.type==="session.start").length===6','project resend');
  assert.deepEqual(await js('(({cwd,chat})=>({cwd,chat:chat??null}))(qa.calls.filter(e=>e.type==="session.start").at(-1).payload)'),{cwd:await js('qa.Beta'),chat:null},'the resend goes to Beta');
  assert.equal(await js('qa.store.getState().projectCwd'),await js('qa.Alpha'),'the last project is left alone');
  await fail(await lastStart());
  await js('qa.store.getState().clearGlobalError()');
  // The real ChatPane draft entrance must preserve the session and its inputs.
  await js('qa.store.getState().setTheme("light");qa.setDraft()');
  await until('document.querySelector("[aria-label=\\"Project folder\\"]")?.textContent.includes("Garden")','draft entrance');
  await js('document.querySelector("[role=textbox]").focus();document.execCommand("insertText",false,"Draft session text")');
  await click('[aria-label="Add files or photos"]');await delay(150);
  await select('[aria-label="Project folder"]','Beta');
  assert.equal(await js('qa.store.getState().activeSessionId===qa.draftId'),true);
  assert.equal(await js('qa.store.getState().sessions[qa.draftId].channelId'),'beta-channel');
  assert((await js('document.querySelector("[role=textbox]").textContent')).includes('Draft session text'));
  assert.equal(await js('document.querySelectorAll("[aria-label=\\"Remove attachment\\"]").length'),1);
  await select('[aria-label="Project folder"]','Alpha');
  assert((await js('document.querySelector("[role=textbox]").textContent')).includes('Draft session text'));
  await shot('draft-task-light');
  await checkContextTray();
  const draft=await measure();checkAnchor(draft,'a draft uses the same place');
  // "No project" on a draft keeps its text and starts it as a chat.
  await pickNoProject('[aria-label="Project folder"]');
  assert.equal(await js('qa.store.getState().activeSessionId===qa.draftId'),true);
  assert.equal(await js('qa.store.getState().sessions[qa.draftId].cwd'),'');
  assert.equal(await js('document.querySelector("[aria-label=\\"Project folder\\"]").textContent'),'No project');
  assert((await js('document.querySelector("[role=textbox]").textContent')).includes('Draft session text'));
  await shot('projectless');
  // Sending the draft starts a chat: one start for a double click, and the
  // text stays, locked, until the conversation exists or the start fails.
  await js('qa.calls.length=0');
  await js('{const b=document.querySelector("[aria-label=\\"Send\\"]");b.click();b.click()}');
  await until('qa.calls.some(e=>e.type==="session.start")','draft chat start');await delay(200);
  assert.equal(await starts(),1,'one draft start for a double click');
  assert.deepEqual(await js('(({cwd,chat,projectCwd,draftSessionId})=>({cwd:cwd??null,chat,projectCwd,draft:draftSessionId===qa.draftId}))(qa.calls.find(e=>e.type==="session.start").payload)'),{cwd:null,chat:true,projectCwd:null,draft:true});
  assert.equal(await editable(),'false','the draft editor is locked while starting');
  assert.ok((await text()).includes('Draft session text'));
  await fail(null);
  assert.equal(await editable(),'false','an unrelated error keeps the draft locked');
  await fail(await lastStart());
  assert.equal(await editable(),'true');
  assert.equal((await text()).match(/Draft session text/g).length,1,'draft text there once');
  assert.equal(await chips(),1,'draft attachment kept');
  await js('qa.store.getState().clearGlobalError()');
  // Each draft keeps its own unsent message: switching to another draft and
  // back brings it back, and it never shows up in the other draft.
  const draftB=await js('qa.store.getState().createDraftSession(qa.Beta)');
  await until('document.querySelector("[aria-label=\\"Project folder\\"]")?.textContent==="Beta"','draft B shown');
  assert.equal((await text()).trim(),'','draft B starts empty');
  assert.equal(await chips(),0);
  await js('{const t=document.querySelector("[role=textbox]");t.focus();document.execCommand("insertText",false,"Only in draft B")}');await delay(150);
  await js('qa.store.getState().setActiveSession(qa.draftId)');
  await until('document.querySelector("[role=textbox]") && document.querySelector("[role=textbox]").innerText.includes("Draft session text")','draft A text back');
  assert.equal((await text()).includes('Only in draft B'),false,'B text stays in B');
  assert.equal(await chips(),1,'draft A attachment back');
  await js('qa.store.getState().setActiveSession('+JSON.stringify(draftB)+')');
  await until('document.querySelector("[role=textbox]") && document.querySelector("[role=textbox]").innerText.includes("Only in draft B")','draft B text back');
  assert.equal((await text()).includes('Draft session text'),false);
  await js('qa.store.getState().setActiveSession(qa.draftId)');
  await until('document.querySelector("[role=textbox]") && document.querySelector("[role=textbox]").innerText.includes("Draft session text")','back on draft A');
  // A project can be picked again.
  await select('[aria-label="Project folder"]','Beta');
  await until('document.querySelector("[aria-label=\\"Project folder\\"]").textContent==="Beta"','project again');
  // Its composer slides from there to the bottom when a draft becomes a
  // conversation; Aegis's own conversation keeps its composer at the bottom.
  for(const width of [1000,1600]){
  win.setContentSize(width,879);await delay(250);
  const slide=await js('(async()=>{const s=qa.store.getState();const id=s.createDraftSession(qa.Alpha);await new Promise(r=>setTimeout(r,300));const look=()=>{const el=document.querySelector(".aegis-composer-surface");const c=getComputedStyle(el);const b=el.getBoundingClientRect();return {width:b.width,height:b.height,radius:c.borderRadius,border:c.borderTopWidth,face:c.backgroundColor,plus:el.querySelector("[aria-label=\\"Add files or photos\\"] svg").getBoundingClientRect().width};};const before=look();const from=document.querySelector(".aegis-composer-surface").getBoundingClientRect().top;const t=document.querySelector("[role=textbox]");t.focus();document.execCommand("insertText",false,"Slide");await new Promise(r=>setTimeout(r,150));document.querySelector("[aria-label=\\"Send\\"]").click();await new Promise(r=>setTimeout(r,200));const startId=qa.calls.filter(e=>e.type==="session.start").at(-1).payload.startId;s.handleServerEvent({type:"session.status",payload:{sessionId:"slid-"+innerWidth,status:"running",startId,draftSessionId:id,title:"Slide",cwd:qa.Alpha,projectCwd:qa.Alpha,provider:"deepseek"}});let first=null;for(let i=0;i<60&&!first;i++){await new Promise(r=>requestAnimationFrame(r));const el=document.querySelector(".aegis-chat-composer");if(el)first={top:el.querySelector(".aegis-composer-surface").getBoundingClientRect().top,running:el.getAnimations().length};}await new Promise(r=>setTimeout(r,400));return {before,after:look(),from,first,end:document.querySelector(".aegis-chat-composer .aegis-composer-surface").getBoundingClientRect().top};})()');
  assert.deepEqual(slide.after,slide.before,'the composer keeps its size and look in the conversation');
  assert.equal(slide.first.running,1,JSON.stringify(slide));
  assert(slide.end-slide.from>200 && slide.first.top<slide.end-20,'it starts near the old place: '+JSON.stringify(slide));
  }
  win.setContentSize(1124,879);await delay(200);
  await js('(()=>{const s=qa.store.getState();const id=s.createDraftSession(qa.Alpha);s.setMainBotSessionId(id);qa.preferences.setState({mainBotAgentChosen:true});qa.preferencesLoaded.setState({loaded:true});})()');
  await until('document.querySelector("h1")?.textContent==="What can I help with?"','Aegis conversation');await delay(200);
  const bot={surface:await rect('.aegis-composer-surface'),height:await js('innerHeight')};assert(Math.abs(bot.height-bot.surface.bottom-16)<2,'Aegis keeps its composer at the bottom: '+JSON.stringify(bot));
  await shot('main-bot');
  // Another bot's empty conversation is laid out the same, with no project to pick.
  await js('(()=>{const s=qa.store.getState();s.setMainBotSessionId(null);qa.namedBot=s.createDraftSession(qa.Alpha);})()');
  await until('!!document.querySelector(".aegis-composer-context-row")','an ordinary draft');
  await js('qa.bots.setState({loaded:true,bots:[{id:"b",sessionId:qa.namedBot,name:"Scout",role:"",instructions:"",folder:qa.Alpha,defaultModel:null,defaultEffort:null}]})');
  await until('document.querySelector("h1")?.textContent==="What can I help with?"','another bot');await delay(200);
  assert.equal(await js('!!document.querySelector(".aegis-composer-context-row")'),false,'a bot has no project controls');
  assert(Math.abs((await rect('.aegis-composer-surface')).bottom-await js('innerHeight')+16)<2,'a bot keeps its composer at the bottom');
  await js('qa.bots.setState({bots:[]})');
  // Two drafts starting at once: a start's result replaces only the draft it came from.
  const twoDrafts=await js('(()=>{const s=qa.store.getState();const a=s.createDraftSession(qa.Alpha);const b=s.createDraftSession(qa.Beta);qa.store.setState({pendingDraftSessionId:b});s.handleServerEvent({type:"session.status",payload:{sessionId:"chat-from-a",status:"running",startId:"start-a",draftSessionId:a,title:"A",cwd:qa.Alpha,projectCwd:qa.Alpha,provider:"deepseek"}});const st=qa.store.getState();return {aGone:!st.sessions[a],bKept:!!st.sessions[b]?.isDraft,pending:st.pendingDraftSessionId===b,created:!!st.sessions["chat-from-a"]};})()');
  assert.deepEqual(twoDrafts,{aGone:true,bKept:true,pending:true,created:true},'only draft A is promoted; B keeps its claim');
  // A landing start (no draft) never takes a draft that is starting meanwhile.
  const landingWithDraft=await js('(()=>{const s=qa.store.getState();const b=s.createDraftSession(qa.Beta);qa.store.setState({pendingDraftSessionId:b});s.handleServerEvent({type:"session.status",payload:{sessionId:"chat-from-landing",status:"running",startId:"start-landing",title:"L",cwd:qa.Alpha,projectCwd:qa.Alpha,provider:"deepseek"}});const st=qa.store.getState();return {bKept:!!st.sessions[b]?.isDraft,pending:st.pendingDraftSessionId===b};})()');
  assert.deepEqual(landingWithDraft,{bKept:true,pending:true});
  assert.equal(await js('qa.mimoReads'), 0, 'other providers and opening the provider list leave MiMo idle');
  // Open MiMo from the chat composer while another agent is still selected.
  await js('qa.setDraft()');
  await until('!!document.querySelector("[data-composer-control=model]")','draft model picker');
  await click('[data-composer-control=model]');
  await js('Array.from(document.querySelectorAll("[role=menuitem][aria-haspopup=menu]")).find(item => item.textContent.includes("MiMo Code")).click()');
  await until('qa.mimoReads === 1','MiMo submenu requests its catalog');
  await click('[aria-label="Choose model"]');
  await js('Array.from(document.querySelectorAll("[role=menuitem]")).find(item => item.textContent.trim() === "MiMo test model").click()');
  await until('localStorage.getItem("cowork.preferredProvider") === "mimo"','MiMo selected');
  assert.equal(await js('qa.mimoReads'), 1, 'selection reuses the menu request');
  await win.loadURL(process.env.QA_URL);
  await until('document.querySelector("[data-composer-control=model]")?.textContent.includes("MiMo test model")','saved MiMo model restored on reload');
  assert.equal(await js('qa.mimoReads'), 1, 'a fresh renderer reads the active MiMo catalog once');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,initial,tall,narrow,draft,captures:process.env.QA_CAPTURE}));app.exit(0);
 }catch(e){console.error(e);await shot('failure');app.exit(1);}
});
`;
let server;
try {
  await writeFile(path.join(tmp,'index.html'),'<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="./harness.tsx"></script></body></html>');
  await writeFile(path.join(tmp,'harness.tsx'),harness);
  await writeFile(path.join(tmp,'main.cjs'),main);
  server=await createServer({root,configFile:path.join(root,'vite.config.ts'),server:{host:'127.0.0.1',port:0,strictPort:false,watch:{ignored:['**/.aegis-design-qa/**']}}});await server.listen();
  const url=new URL(path.relative(root,tmp)+'/index.html',server.resolvedUrls.local[0]).href;
  await new Promise((resolve,reject)=>{
    const env={...process.env,QA_URL:url,QA_CAPTURE:capture};delete env.ELECTRON_RUN_AS_NODE;
    const child=spawn(path.join(root,'node_modules/.bin/electron'),[path.join(tmp,'main.cjs')],{cwd:root,env,stdio:['ignore','pipe','pipe']});
    let out='';child.stdout.on('data',c=>{out+=c;process.stdout.write(c);});child.stderr.on('data',c=>process.stderr.write(c));
    const timeout=setTimeout(()=>{child.kill();reject(Error('New task Electron test timed out'));},90000);
    child.on('error',reject);child.on('exit',code=>{clearTimeout(timeout);code===0&&out.includes('"ok":true')?resolve():reject(Error('New task Electron regression failed'));});
  });
} finally {await server?.close();await rm(tmp,{recursive:true,force:true});}
