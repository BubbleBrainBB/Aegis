import {createServer} from 'vite';
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import path from 'node:path';
const root=process.cwd();
await mkdir('.aegis-design-qa',{recursive:true});
const dir=await mkdtemp(path.join(root,'.aegis-design-qa/my-tasks-'));
let server;
const harness=`
import React from 'react';
import {createRoot} from 'react-dom/client';
import {Tooltip} from '@base-ui-components/react/tooltip';
import {Sidebar} from '/src/ui/components/Sidebar';
import {TasksView} from '/src/ui/components/TasksView';
import {SessionTitleActions} from '/src/ui/components/SessionTitleActions';
import {useAppStore} from '/src/ui/store/useAppStore';
import {useSidebarViewStore} from '/src/ui/store/useSidebarViewStore';
import {useFollowUpStore} from '/src/ui/store/useFollowUpStore';
import {useBotStore} from '/src/ui/store/useBotStore';
import '/src/ui/index.css';
const emptyResult=()=>{const done=()=>{};const result=Promise.resolve([]);for(const key of ['then','catch','finally'])done[key]=result[key].bind(result);return done};
const autoStub=()=>new Proxy(function(){},{get:(_,k)=>k==='then'?undefined:autoStub(),apply:emptyResult});
const org={sessions:{seen:{archived:false,unread:false,sectionId:null,manualStatus:null,keptOpen:true}},sections:[],projectSources:{}};const changes=[];
const stubs={
 showSessionMenu:async({items})=>{const pin=items.find(item=>item.id==='pin');if(pin){window.qa.pinMenuLabel=pin.label;return pin.id}},
 sendClientEvent:event=>{
  if(event.type!=='session.togglePin')return;
  const state=useAppStore.getState(),{sessionId}=event.payload;
  state.handleServerEvent({type:'session.pinned',payload:{sessionId,pinned:!state.sessions[sessionId].pinned}});
 },
 getUserProfile:async()=>({displayName:'BubbleBrain',handle:'bubblebrain',customized:true}),getBubbleProvidersConfig:async()=>({providers:[]}),getGitBranch:async cwd=>cwd==='/projects/coworker'?{ok:true,branch:'feat/search-row'}:{ok:false},
 listSidebarPullRequests:async()=>({review:[{number:41,title:'Move Search',state:'merged',url:'https://github.com/acme/coworker/pull/41'},{number:42,title:'Search follow-up',state:'open',url:'https://github.com/acme/coworker/pull/42'}]}),onSessionPullRequestsChanged:()=>()=>{},
 getSessionOrganization:async()=>structuredClone(org),onSessionOrganizationChanged:()=>()=>{},
 changeSessionOrganization:async change=>{changes.push(change);if(change.kind==='status')org.sessions[change.sessionId]={archived:false,unread:false,sectionId:null,...org.sessions[change.sessionId],manualStatus:change.status};return structuredClone(org)}};
window.electron=new Proxy(stubs,{get:(t,k)=>k in t?t[k]:autoStub()});
const a=useAppStore.getState();const draft=a.createDraftSession('/projects/coworker');const base=useAppStore.getState().sessions[draft];
const day=86400000,now=Date.now();
const task=(id,title,project,extra={})=>[id,{...base,id,isDraft:false,title,cwd:'/projects/'+project,projectCwd:'/projects/'+project,messages:[],permissionRequests:[],status:'completed',updatedAt:now-day*5,createdAt:now-day*5,...extra}];
const fixed=[
 task('failed','Create a detailed voxel art model and keep every layer editable','test-opus-5.5',{runtimeNotice:'error',updatedAt:now-day*20}),
 task('waiting','Run the release script','coworker',{updatedAt:now-day*30,permissionRequests:[{sessionId:'waiting',toolUseId:'t1',toolName:'Bash',input:{command:'npm run release'}}]}),
 task('running','Rewrite the sidebar as a task page','coworker',{status:'running',provider:'codex',updatedAt:now-60000,lastAssistantPreview:'Updating SidebarActiveTasks rows to render two-line assistant previews with uniform height and top-aligned metadata.'}),
 task('review','Move Search below New Task','coworker',{runtimeNotice:'completed',updatedAt:now-day*2,number:128,lastAssistantPreview:'Moved the Search row right under New Task, kept the keyboard shortcut tooltip, and verified both light and dark themes pass.'}),
 task('done','Give this article a cyberpunk title','test',{cwd:'/projects/test/.worktrees/article',updatedAt:now-day*4}),
 task('chat','Plan the next article','',{isChat:true,projectCwd:null,cwd:'/chats/article',updatedAt:now-day}),
 // Ran since you last closed it and you have read the answer: still yours to close.
 task('seen','Explain why the build is slow','insight-daily',{updatedAt:now-day*5.5,lastAssistantPreview:'The slowest step is recompiling untouched native bindings.'}),
 // A finished task whose sub-task still waits for review: the whole family stays in Active.
 task('parent','Ship the sidebar redesign','launch-site',{updatedAt:now-day*3.5}),
 task('child-a','Draw the tree line','launch-site',{runtimeNotice:'completed',updatedAt:now-day*3,createdAt:now-day*3.4,lastAssistantPreview:'Aligned the rounded tree hook to the child title icon center.'}),
 task('child-b','Measure the row height','launch-site',{updatedAt:now-day*3.2,createdAt:now-day*3.5}),
];
const sub=(id,child)=>[id,{id,parentSessionId:'parent',childSessionId:child,detachedAt:null,kind:'session',status:'started'}];
useFollowUpStore.setState({loaded:true,proposals:Object.fromEntries([sub('fa','child-a'),sub('fb','child-b')])});
const projects=['test','test-astra','test-mimo-2.6','test-glm-5','digital-garden','insight-daily','desktop-trust','desktop-basic','desktop-deny','podcasts','test-kimi-2.5','voxel-lab','launch-site','notes','pixel-pets','rust-book','tiny-compiler','color-tools','ink-garden','paper-plane'];
// Results nobody has looked at yet: enough to put Active's Show more to work and make the sidebar scroll.
const filler=projects.map((p,i)=>task('p'+i,'Read README in '+p,p,{runtimeNotice:'completed',updatedAt:now-day*(6+i)}));
const sessions=()=>Object.fromEntries([...fixed,...filler]);
useAppStore.setState({sessions:sessions(),sidebarCollapsed:false,sidebarWidth:280,showSettings:false,activeSessionId:'done'});
useAppStore.getState().setTheme('light');
window.qa={store:useAppStore,view:useSidebarViewStore,bots:useBotStore,changes};
function Main(){const workspace=useAppStore(s=>s.activeWorkspace);const active=useAppStore(s=>s.sessions[s.activeSessionId]);return workspace==='tasks'?<TasksView/>:<main data-chat-stub style={{flex:1,minWidth:0}}><div data-chat-title style={{display:'flex',fontSize:13}}><SessionTitleActions session={active} showMenu={false} tasksCrumb/></div></main>;}
createRoot(document.getElementById('root')).render(<Tooltip.Provider><div style={{height:'100vh',display:'flex',background:'var(--bg-primary)',color:'var(--text-primary)'}}><Sidebar/><Main/></div></Tooltip.Provider>);
`;
const main=String.raw`
const {app,BrowserWindow}=require('electron');
const qaLast=list=>list[list.length-1];
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
app.setPath('userData',path.join(__dirname,'profile'));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({webPreferences:{backgroundThrottling:false},width:1280,height:640,show:true});const errors=[];
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const js=s=>win.webContents.executeJavaScript(s,true),delay=ms=>new Promise(r=>setTimeout(r,ms));
 const until=async s=>{for(let i=0;i<100;i++){if(await js(s))return;await delay(80)}throw Error('Timeout: '+s)};
 const shot=async name=>{await delay(250);fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage()).toPNG())};
 const edge='document.querySelector("[data-sidebar-scroll-edge]")';
 const scroller='document.querySelector("[data-sidebar-scroll-region]")';
 const nav=label=>'document.querySelector(".aegis-sidebar-panel [aria-label=\\"'+label+'\\"]")';
 const heading='document.querySelector("[data-active-heading]")';
 // Active is a drawer under the Bots' scroller: its heading, then its tasks in a scroller of their own.
 const lists='document.querySelector("[data-sidebar-lists]")';
 const drawer='document.querySelector("[data-active-drawer]")';
 const activeScroller='document.querySelector("[data-active-scroll-region]")';
 const activeEdge='document.querySelector("[data-active-scroll-edge]")';
 const endEdge='document.querySelector("[data-sidebar-scroll-end-edge]")';
 const activeToggle='document.querySelector("[data-active-toggle]")';
 const fold='document.querySelector("[data-active-fold]")';
 const panelEnd='document.querySelector(".aegis-sidebar-panel").getBoundingClientRect().bottom';
 const active=()=>js('[...document.querySelectorAll("[data-active-tasks] [data-session-id]")].map(e=>e.dataset.sessionId)');
 const filterTrigger='document.querySelector("[data-task-filter-trigger]")';
 const projectMenu='document.querySelector("[data-task-project-menu]")';
 const pickProject=async name=>{await js('(document.querySelector("[data-task-project-filter]")||'+filterTrigger+').click()');await until('!!'+projectMenu);await js('document.querySelector("[data-project-choice=\\"'+(name?'/projects/'+name:'')+'\\"]").click()');await until('!'+projectMenu)};
 const choice=name=>'document.querySelector("[data-project-choice=\\"/projects/'+name+'\\"]")';
 const choices=()=>js('[...document.querySelectorAll("[data-project-choice]")].map(e=>e.textContent)');
 const moreRow='document.querySelector("[data-project-more]")';
 const menuInput='document.querySelector("[data-task-project-menu] input")';
 const menuKey=k=>js(menuInput+'.dispatchEvent(new KeyboardEvent("keydown",{key:"'+k+'",bubbles:true,cancelable:true}))');
 const held=()=>js('document.querySelector("[data-task-project-menu] [data-highlighted]")?.dataset.projectChoice');
 const heldInView='(()=>{const l='+projectMenu+'.querySelector("[role=listbox]").getBoundingClientRect(),r='+projectMenu+'.querySelector("[data-highlighted]").getBoundingClientRect();return r.top>=l.top-1&&r.bottom<=l.bottom+1})()';
 const typeProject=text=>js('(()=>{const i='+menuInput+';Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(i,'+JSON.stringify(text)+');i.dispatchEvent(new Event("input",{bubbles:true}))})()');
 const statusMenu='document.querySelector("[data-task-status-menu]")';
 const key=async k=>{for(const type of ['keyDown','char','keyUp'])win.webContents.sendInputEvent({type,keyCode:k});await delay(60)};
 const filterState=async id=>{await js(filterTrigger+'.click()');await until('!!'+projectMenu);await js('document.querySelector("[data-filter-state-option=\\"'+id+'\\"]").click()');await until('!'+projectMenu)};
 const rect=s=>js('(()=>{const r=('+s+').getBoundingClientRect();return {x:r.x,y:r.y,bottom:r.bottom}})()');
 const state=()=>js(edge+'.dataset.sidebarScrollEdge');
 const opacity=()=>js('getComputedStyle('+edge+').opacity');
 // The edge fades over 150ms; a slow runner can still be mid-fade after a fixed wait, so wait for the fade to end.
 const scrollTo=async top=>{await js(scroller+'.scrollTop='+top);await until(edge+'.dataset.sidebarScrollEdge==='+JSON.stringify(top>0?'visible':'hidden'));await until('getComputedStyle('+edge+').opacity==='+JSON.stringify(top>0?'1':'0'))};
 const box=s=>js('(()=>{const r=('+s+').getBoundingClientRect(),n=v=>Math.round(v*10)/10;return {y:n(r.y),bottom:n(r.bottom),height:n(r.height)}})()');
 const near=(a,b)=>Math.abs(a-b)<=1;
 const activeScrollTo=async top=>{await js(activeScroller+'.scrollTop='+top);await until(activeEdge+'.dataset.activeScrollEdge==='+JSON.stringify(top>0?'visible':'hidden'))};
 // The drawer slides over 200ms; it has arrived once no transition is left on its fold.
 const foldSettled=()=>until(fold+'.getAnimations().length===0');
 const rows=()=>js('[...document.querySelectorAll("[data-task-list] [data-session-id]")].map(e=>e.dataset.sessionId)');
 const title=()=>js('document.querySelector("[data-main-titlebar] h1").textContent');
 try{
  await win.loadURL(process.env.QA_URL);await until('!!'+heading+'&&!!document.querySelector("[data-active-tasks] [data-session-id]")');
  // The sidebar: the panel's name, three actions, the main bot on a row of its own, the bots, then the tasks you are working through.
  const newTask=await rect(nav('New Task')),search=await rect(nav('Search')),myTasks=await rect(nav('My Tasks')),brand=await rect('document.querySelector(".aegis-sidebar-panel .aegis-sidebar-brand")'),mainBot=await rect('document.querySelector("[data-sidebar-main-bot] [data-main-bot-row]")'),botsHeading=await rect('document.querySelector("[data-bots-heading]")'),botsToggle=await rect('document.querySelector("[data-bots-toggle]")'),label=await js('(()=>{const r=document.createRange();r.selectNodeContents('+heading+');const b=r.getBoundingClientRect();return {y:b.y,bottom:b.bottom}})()'),list=await rect(scroller);
  assert.equal(search.x,newTask.x,'Search lines up with New Task');
  assert.equal(myTasks.x,newTask.x,'My Tasks lines up with New Task');
  assert.ok(search.y>=newTask.bottom&&search.y-newTask.bottom<=4,'Search sits right under New Task: '+JSON.stringify({newTask,search}));
  assert.ok(myTasks.y>=search.bottom&&myTasks.y-search.bottom<=4,'My Tasks sits right under Search');
  // The panel keeps its name at the top, above the actions.
  assert.equal(await js('document.querySelector(".aegis-sidebar-panel .aegis-sidebar-brand")?.textContent.trim()'),'Aegis');
  assert.ok(brand.bottom<=newTask.y,'the panel\'s name stands above the actions: '+JSON.stringify({brand,newTask}));
  // The main bot manages the bots: its row stands by itself right under the actions and above the Bots heading,
  // neither an action nor one of the list. It is the first thing in the scroller and moves with the lists.
  assert.equal(await js('!!'+nav('Ask Aegis')),false,'no Ask Aegis action');
  assert.ok(mainBot.y-myTasks.bottom>=8&&mainBot.y-myTasks.bottom<=16,'the main bot stands right under the actions, apart from them: '+JSON.stringify({myTasks,mainBot}));
  assert.equal(mainBot.bottom-mainBot.y,44,'on the two lines a bot has');
  assert.equal(mainBot.x,newTask.x,'in line with the actions');
  assert.ok(botsHeading.y>=mainBot.bottom,'above the Bots heading: '+JSON.stringify({mainBot,botsHeading}));
  assert.equal(await js('document.querySelector("[data-sidebar-main-bot] [data-main-bot-row]").textContent'),'AegisManager');
  assert.equal(await js('!!document.querySelector("[data-sidebar-bots] [data-main-bot-row]")'),false,'not a row of the Bots list');
  assert.equal(await js('(()=>{const place=document.querySelector("[data-sidebar-main-bot]");return '+scroller+'.firstElementChild===place&&place.nextElementSibling===document.querySelector("[data-sidebar-bots]")})()'),true,'the first thing in the scroller, right before the Bots');
  // The bots come under it, with their own heading set apart from its row.
  assert.equal(await js('document.querySelector("[data-bots-heading]").textContent.trim()'),'Bots');
  assert.ok(botsToggle.y-mainBot.bottom>=16,'the Bots heading sits apart from the main bot: '+JSON.stringify({mainBot,botsToggle}));
  assert.ok(label.y>=botsHeading.bottom,'Active comes after the bots');
  assert.ok(label.y-myTasks.bottom>=20,'Active sits clearly apart from the actions: '+JSON.stringify({myTasks,label}));
  // The main bot and the Bots move in one scroller, headings and all, and the actions stay above it. Active is a drawer
  // under that scroller, with a scroller of its own for its tasks; nothing else in the panel scrolls.
  assert.ok(list.y>=myTasks.bottom,'the scroller starts under the actions: '+JSON.stringify({myTasks,list}));
  assert.equal(await js(scroller+'.contains(document.querySelector("[data-bots-heading]"))&&!'+scroller+'.contains('+heading+')&&!'+scroller+'.contains(document.querySelector("[data-active-tasks]"))'),true,'the Bots are inside the scroller, Active is not');
  assert.equal(await js(drawer+'.contains('+heading+')&&!'+activeScroller+'.contains('+heading+')&&'+activeScroller+'.contains(document.querySelector("[data-active-tasks]"))'),true,'Active is a drawer: its heading, and under it its tasks in a scroller of their own');
  assert.equal(await js('["New Task","Search","My Tasks"].some(label=>[...document.querySelectorAll("[data-sidebar-lists]")].some(l=>l.contains(document.querySelector(".aegis-sidebar-panel [aria-label=\\""+label+"\\"]"))))'),false,'the actions are in neither');
  assert.deepEqual(await js('[...document.querySelectorAll(".aegis-sidebar-panel *")].filter(e=>/auto|scroll/.test(getComputedStyle(e).overflowY)).map(e=>e.hasAttribute("data-sidebar-scroll-region")?"bots":e.hasAttribute("data-active-scroll-region")?"active":e.tagName)'),['bots','active'],'two scrollers and no other: the Bots\' and Active\'s');
  // The drawer stands at the end of the panel, and the Bots' scroller ends where it starts: nothing is left under Active,
  // and neither covers the other.
  const end=await js(panelEnd),openDrawer=await box(drawer),openHeading=await box(heading);
  assert.ok(near(openDrawer.bottom,end),'the drawer reaches the end of the panel: '+JSON.stringify({openDrawer,end}));
  assert.ok(near((await box(scroller)).bottom,openDrawer.y),'the Bots\' scroller ends where the drawer starts');
  assert.ok(near(openHeading.y,openDrawer.y)&&(await box(activeScroller)).y>=openHeading.bottom-1,'the heading leads the drawer, its tasks under it');
  // There are no bots yet, so the lists above need little: Active takes the room they leave, more than half, and
  // scrolls by itself for what is beyond that.
  assert.ok(await js(scroller+'.scrollHeight<='+scroller+'.clientHeight+1'),'the lists above fit: their scroller has nothing to scroll');
  assert.ok(openDrawer.height>(await box(lists)).height/2,'so Active takes more than half of the room: '+JSON.stringify(openDrawer));
  assert.ok(await js(activeScroller+'.scrollHeight>'+activeScroller+'.clientHeight'),'and scrolls by itself for the rest');
  // Folding it lets the drawer down: part-way the heading is on its way to the end of the panel, the list still showing
  // under it and the Bots' scroller following it. It slides; it does not jump.
  assert.equal(await js('getComputedStyle('+fold+').transitionProperty+" "+getComputedStyle('+fold+').transitionDuration'),'grid-template-rows 0.2s');
  // The click and the stop are one script, so the transition cannot run on in between: React draws the fold in a microtask after the click.
  assert.equal(await js('(async()=>{'+activeToggle+'.click();await new Promise(r=>queueMicrotask(r));const a='+fold+'.getAnimations()[0];if(!a)return false;a.pause();a.currentTime=40;return true})()'),true,'the fold is a transition');
  const midDrawer=await box(drawer);
  assert.ok(midDrawer.y>openDrawer.y+20&&midDrawer.height>60,'part-way the drawer is neither open nor folded: '+JSON.stringify({openDrawer,midDrawer}));
  assert.ok(near(midDrawer.bottom,end),'still on the end of the panel');
  assert.ok(near((await box(scroller)).bottom,midDrawer.y),'the Bots\' scroller follows it');
  await js(fold+'.getAnimations()[0].finish();0');await foldSettled();
  // Folded, Active is its heading alone at the end of the panel, with the usual margin under it, and the lists above
  // have all the room it gave up.
  const foldedDrawer=await box(drawer),foldedToggle=await box(activeToggle);
  assert.equal(await js('qa.view.getState().activeSectionCollapsed'),true,'the fold is the remembered one');
  assert.equal(await js(activeToggle+'.getAttribute("aria-expanded")'),'false');
  assert.ok(near(foldedDrawer.bottom,end)&&foldedDrawer.height<40,'folded: the heading alone, at the end of the panel: '+JSON.stringify({foldedDrawer,end}));
  assert.ok(end-foldedToggle.bottom>=4&&end-foldedToggle.bottom<=12,'with the usual margin under it: '+JSON.stringify({foldedToggle,end}));
  assert.ok(near((await box(scroller)).bottom,foldedDrawer.y),'the lists above take the room');
  assert.equal(await js('(()=>{const l='+activeScroller+'.parentElement;return l.inert&&l.getBoundingClientRect().height===0})()'),true,'the tasks are put away: no height, out of reach');
  // It stays there whatever the Bots do.
  await js('document.querySelector("[data-bots-toggle]").click()');await until('document.querySelector("[data-bots-toggle]").getAttribute("aria-expanded")==="false"');
  assert.deepEqual(await box(drawer),foldedDrawer,'folding Bots leaves Active at the end of the panel');
  await js('document.querySelector("[data-bots-toggle]").click()');await until('document.querySelector("[data-bots-toggle]").getAttribute("aria-expanded")==="true"');
  assert.deepEqual(await box(drawer),foldedDrawer);
  await shot('sidebar-active-folded');
  // Opened again it comes back up to where it was. Again and again, it ends in the same two places.
  await js(activeToggle+'.click()');await until('!qa.view.getState().activeSectionCollapsed');await foldSettled();
  assert.deepEqual(await box(drawer),openDrawer,'opened again, the drawer is where it was');
  for(let i=0;i<6;i++)await js(activeToggle+'.click()');
  await foldSettled();
  assert.deepEqual([await js('qa.view.getState().activeSectionCollapsed'),await box(drawer)],[false,openDrawer],'six quick clicks later it is open, in the same place');
  await js(activeToggle+'.click()');await foldSettled();assert.deepEqual(await box(drawer),foldedDrawer,'and folds to the same place');
  await js(activeToggle+'.click()');await foldSettled();assert.deepEqual(await box(drawer),openDrawer);
  // Active shows the five tasks that changed last, the last of them on top (the order of the ages
  // on the rows; every task here was made at the same time), and a Show more for the rest.
  const families=()=>js('[...document.querySelectorAll("[data-active-family]")].map(e=>e.dataset.activeFamily)');
  const more='document.querySelector("[data-active-more]")';
  assert.deepEqual(await families(),['running','review','parent','seen','p0'],'the five that changed last, the last of them on top');
  assert.equal(await js(more+'.textContent'),'Show moreNeeds you','Show more closes the list, and says a task behind it waits on you');
  assert.equal(await js(more+'.getAttribute("aria-expanded")'),'false');
  assert.equal(await js('(()=>{const m='+more+'.firstElementChild,t=document.querySelector("[data-active-tasks] [data-session-id=running] .truncate");const r=document.createRange();r.selectNodeContents(m);const a=r.getBoundingClientRect().x;r.selectNodeContents(t);return Math.abs(a-r.getBoundingClientRect().x)<1})()'),true,'its words start where the titles do');
  assert.equal(await js('!!document.querySelector("[data-active-tasks] [data-session-id=waiting]")'),false,'the oldest task is behind it');
  await js(more+'.scrollIntoView({block:"end"})');await shot('sidebar-show-more');await activeScrollTo(0);
  await js(more+'.click()');await until(more+'.textContent==="Show less"');
  assert.equal(await js(more+'.getAttribute("aria-expanded")'),'true');
  assert.equal((await families()).length,26,'Show more brings out every task that belongs in Active');
  // Active's own scroller reaches the last of them, and the Show less under it, in this short window. The drawer
  // itself did not grow for them, and the lists above stayed put.
  assert.ok(await js(activeScroller+'.scrollHeight>'+activeScroller+'.clientHeight*2'),'Active overflows');
  assert.deepEqual(await box(drawer),openDrawer,'the drawer is as tall as it was with five tasks');
  await activeScrollTo(await js(activeScroller+'.scrollHeight'));
  assert.equal(await js('(()=>{const s='+activeScroller+'.getBoundingClientRect(),w=document.querySelector("[data-active-tasks] [data-session-id=waiting]").getBoundingClientRect(),m='+more+'.getBoundingClientRect();return w.top>=s.top&&w.bottom<=m.top+1&&m.bottom<=s.bottom+1})()'),true,'scrolled to its end, the last task and Show less are in view');
  assert.equal(await js(scroller+'.scrollTop'),0,'the lists above did not move');
  assert.equal(await state(),'hidden','and show no edge');
  await js(more+'.click()');await until(more+'.textContent.startsWith("Show more")');
  assert.deepEqual(await families(),['running','review','parent','seen','p0'],'Show less puts them away again');
  await js(more+'.click()');await until(more+'.textContent==="Show less"');
  await activeScrollTo(0);
  const sidebarRows=await active();
  assert.deepEqual(sidebarRows.slice(0,2),['running','review'],'the one that changed last first: a task you just started is on top');
  assert.equal(sidebarRows.at(-1),'waiting','an old task that needs you is last, where its age puts it');
  assert.equal(sidebarRows.includes('done'),false,'finished work leaves the list');
  assert.equal(sidebarRows.includes('seen'),true,'a result you have read stays until you close it');
  assert.deepEqual(await js('[...document.querySelectorAll("[data-active-family=parent] [data-session-id]")].map(e=>e.dataset.sessionId)'),['parent','child-a','child-b'],
   'a finished parent stays with all its sub-tasks, the one that changed last first');
  assert.equal(await js('document.querySelectorAll("[data-active-family=parent] [class*=rounded-bl]").length'),1,'the last sub-task hooks the tree line');
  assert.equal(sidebarRows.indexOf('parent'),sidebarRows.indexOf('review')+1,'a family stands where the member that changed last does');
  // Active rows show a 2-line preview snippet with uniform height and no project/path suffix.
  assert.equal(await js('document.querySelector("[data-active-tasks] [data-session-id=review] [data-active-task-preview]").textContent'),'Moved the Search row right under New Task, kept the keyboard shortcut tooltip, and verified both light and dark themes pass.');
  assert.equal(await js('!!document.querySelector("[data-active-tasks] [data-active-task-project]")'),false,'project folder names stay in the hover card, not on Active rows');
  assert.equal(await js('document.querySelector("[data-active-tasks] [data-session-id=parent] [data-active-task-preview]").textContent'),'','no folder path fallback when no reply preview exists yet');
  assert.equal(await js('document.querySelector("[data-active-tasks] [data-session-id=waiting] [data-active-task-preview]").textContent'),'Run npm run release','waiting task surfaces what it needs in the preview slot');
  assert.equal(await js('(()=>{const a=document.querySelector("[data-active-tasks] [data-session-id=review]").getBoundingClientRect().height,b=document.querySelector("[data-active-tasks] [data-session-id=parent]").getBoundingClientRect().height;return a>=60&&Math.abs(a-b)<1})()'),true,'empty preview and 2-line preview share uniform row height');
  await shot('sidebar');
  // While its agent names a task, its title is a loading bar, in the sidebar and the title bar; the name replaces it.
  const pending=(id,on)=>js('qa.store.setState(s=>({sessions:{...s.sessions,'+id+':{...s.sessions.'+id+',titlePending:'+on+'}}}))');
  await pending('review',true);await pending('done',true);
  await until('!!document.querySelector("[data-active-tasks] [data-session-id=review] [data-title-loading]")&&!!document.querySelector("[data-chat-title] [data-title-loading]")');
  assert.equal(await js('document.querySelector("[data-active-tasks] [data-session-id=review]").textContent.includes("Move Search")'),false,'no title while it is being named');
  await shot('title-loading');
  await pending('review',false);await pending('done',false);
  await until('!document.querySelector("[data-title-loading]")');
  assert.equal(await js('document.querySelector("[data-active-tasks] [data-session-id=review]").textContent.includes("Move Search below New Task")'),true);
  assert.equal(await js('document.querySelector("[data-chat-title]").textContent.includes("Give this article a cyberpunk title")'),true);
  assert.equal(await js('document.querySelector("[data-active-tasks] [data-session-id=review] [data-task-age]").textContent'),'2d');
  // A row shows its PRs and, when the pointer rests on it, the task's card.
  await until('!!document.querySelector("[data-active-tasks] [data-session-id=review] [data-pull-request-count]")');
  assert.equal(await js('document.querySelector("[data-active-tasks] [data-session-id=review] [data-pull-request-count]").getAttribute("aria-label")'),'2 pull requests · 1 open, 1 merged');
  await js('document.querySelector("[data-active-tasks] [data-session-id=review]").scrollIntoView({block:"nearest"})');await delay(60);
  const cardRow=await rect('document.querySelector("[data-active-tasks] [data-session-id=review]")');
  win.webContents.sendInputEvent({type:'mouseMove',x:Math.round(cardRow.x+60),y:Math.round(cardRow.y+8)});
  await until('!!document.querySelector("[data-session-hover-card]")');await shot('sidebar-hover-card');
  const hoverCard=await js('document.querySelector("[data-session-hover-card]").textContent');
  assert.ok(hoverCard.includes('Move Search below New Task')&&hoverCard.includes('coworker'),'the hover card names the task and its project: '+hoverCard);
  assert.equal(await js('document.querySelector("[data-session-hover-card] [data-session-task-number]").textContent'),'#128 · ','the card leads its age with the task number');
  assert.equal(await js('document.querySelector("[data-active-tasks] [data-session-id=review] [data-sidebar-task-number]").textContent'),'#128','the row keeps the same number as the card');
  await until('document.querySelector("[data-session-hover-card]").textContent.includes("feat/search-row")');await shot('sidebar-hover-card-branch');
  assert.equal(await js('(()=>{const c=document.querySelector("[data-session-hover-card]").getBoundingClientRect(),r=document.querySelector("[data-active-tasks] [data-session-id=review]").getBoundingClientRect();return c.left>=r.right&&Math.abs(c.top-r.top)<2})()'),true,'the card opens beside the row, level with it, and covers no other task');
  // The pointer can leave the row for the card: the card stays, and its folder line carries the path to copy.
  const cardAt=await js('(()=>{const r=document.querySelector("[data-session-hover-card]").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+10)}})()');
  win.webContents.sendInputEvent({type:'mouseMove',...cardAt});await delay(400);
  assert.equal(await js('document.querySelector("[data-session-hover-card]")?.dataset.sessionHoverCard'),'hoverable','the card stays while the pointer is on it');
  assert.equal(await js('document.querySelector("[data-session-hover-card] [data-session-folder]").dataset.sessionFolderPath'),'/projects/coworker','the folder line carries the path of the folder the task works in');
  // The folder line can be used, and says so by the pointer alone: no hint appears however long the pointer rests on it, and the card stays open.
  await js('window.qaCopied=[];window.qaOpened=[];window.qaMenuItems=null;Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>{window.qaCopied.push(text)}}});window.electron.openPath=async folder=>{window.qaOpened.push(folder);return {ok:true}};window.qaSessionMenu=window.electron.showSessionMenu;window.electron.showSessionMenu=async request=>{window.qaMenuItems=request.items.map(item=>item.label);return "copy-cwd"};0');
  const folderLine='document.querySelector("[data-session-hover-card] [data-session-folder]")';
  const folderAt=await js('(()=>{const r='+folderLine+'.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()');
  const openBeforeFolder=await js('qa.store.getState().activeSessionId');
  win.webContents.sendInputEvent({type:'mouseMove',...folderAt});await delay(800);
  assert.equal(await js('!!'+folderLine),true,'after a rest on the folder line the card is still open');
  assert.equal(await js('getComputedStyle('+folderLine+').cursor'),'pointer','the folder line takes the hand');
  assert.equal(await js('!!document.querySelector("[data-session-folder-tooltip],[role=tooltip] [role=tooltip]")||'+folderLine+'.hasAttribute("title")'),false,'and shows no hint of any kind');
  await shot('sidebar-hover-card-folder');
  // Its context menu has Copy Path, which copies the path of the folder the task works in, and does nothing else.
  for(const type of ['mouseDown','mouseUp'])win.webContents.sendInputEvent({type,...folderAt,button:'right',clickCount:1});
  await until('window.qaCopied.length===1');
  assert.deepEqual(await js('window.qaMenuItems'),['Copy Path'],'the folder line has its own menu');
  assert.deepEqual(await js('window.qaCopied'),['/projects/coworker'],'Copy Path copies the folder path');
  assert.deepEqual(await js('window.qaOpened'),[],'a right click does not open the folder');
  assert.equal(await js('!!'+folderLine),true,'the card stays after the menu');
  // A click opens that folder, and does nothing else.
  for(const type of ['mouseDown','mouseUp'])win.webContents.sendInputEvent({type,...folderAt,button:'left',clickCount:1});
  await until('window.qaOpened.length===1');
  assert.deepEqual(await js('window.qaOpened'),['/projects/coworker'],'a click opens the folder the task works in');
  assert.equal(await js('window.qaCopied.length'),1,'a click copies nothing');
  assert.equal(await js('!!'+folderLine),true,'the card stays after the click');
  assert.equal(await js('qa.store.getState().activeSessionId'),openBeforeFolder,'neither the menu nor the click opens the task');
  await js('window.electron.showSessionMenu=window.qaSessionMenu;0');
  win.webContents.sendInputEvent({type:'mouseMove',x:Math.round(cardRow.x+60),y:4});
  await until('!document.querySelector("[data-session-hover-card]")');
  assert.equal(await js(nav('My Tasks')+'.textContent.trim()'),'My Tasks2','the row counts tasks waiting on you');
  assert.equal(await js('getComputedStyle(document.querySelector("[data-nav-badge]")).color===getComputedStyle(document.documentElement).getPropertyValue("--warning").trim()||document.querySelector("[data-nav-badge]").className.includes("--warning")'),true,'in amber');
  assert.equal(await js(nav('Search')+'.title.startsWith("Search")'),true,'Search keeps its tooltip');
  await js(nav('Search')+'.click()');await until('!!document.querySelector("input[placeholder^=\\"Search sessions\\"]")');
  await js('qa.store.getState().setSearchPaletteOpen(false)');await until('!document.querySelector("input[placeholder^=\\"Search sessions\\"]")');
  // The lists scroll under the actions. Eight bots, for this check only, are more than their scroller holds.
  await js('(()=>{const s=qa.store.getState().sessions,base=s.running,now=Date.now(),next={...s},bots=[];for(let i=1;i<=8;i++){next["manyChat"+i]={...base,id:"manyChat"+i,title:"Bot "+i,status:"completed",pinned:false,lastAssistantPreview:"",updatedAt:now,createdAt:now};bots.push({id:"many"+i,sessionId:"manyChat"+i,name:"Bot "+i,role:"Developer",instructions:"",avatarShape:"circle",avatarColor:"orange",folder:"/bots/many"+i,createdAt:now,updatedAt:now})}qa.store.setState({sessions:next});qa.bots.setState({loaded:true,bots,tasks:[]})})();0');
  await until('document.querySelectorAll("[data-bot-row]").length===8');
  assert.equal(await state(),'hidden','no edge at the top of the list');assert.equal(await opacity(),'0');
  assert.ok(await js(scroller+'.scrollHeight>'+scroller+'.clientHeight'),'list overflows');
  // Both lists are long now: each has half of the room, and the edge over the drawer says the bots go on beneath it.
  assert.ok(near((await box(drawer)).height,(await box(lists)).height/2),'Active and the lists above share the room half and half: '+JSON.stringify([await box(drawer),await box(lists)]));
  await until(endEdge+'.dataset.sidebarScrollEndEdge==="visible"&&getComputedStyle('+endEdge+').opacity==="1"');
  // The main bot's row goes with them: far enough, all of it is gone under the actions, which stay where they are.
  const mainBotRow='document.querySelector("[data-sidebar-main-bot] [data-main-bot-row]")';
  const pinned=async()=>JSON.stringify([await rect('document.querySelector(".aegis-sidebar-panel .aegis-sidebar-brand")'),await rect(nav('New Task')),await rect(nav('Search')),await rect(nav('My Tasks'))]);
  const mainBotAtTop=await rect(mainBotRow),pinnedAtTop=await pinned(),listTop=(await rect(scroller)).y;
  assert.ok(mainBotAtTop.y>=listTop&&mainBotAtTop.bottom-mainBotAtTop.y===44,'at the top the main bot is in view under My Tasks: '+JSON.stringify({mainBotAtTop,listTop}));
  await shot('sidebar-main-bot-at-top');
  await scrollTo(60);
  assert.equal(await opacity(),'1','edge shows once the lists slide under the actions');
  const mainBotAway=await rect(mainBotRow);
  assert.equal(mainBotAway.y,mainBotAtTop.y-60,'the main bot moved with the lists');
  assert.ok(mainBotAway.bottom<=listTop,'and is out of sight altogether: '+JSON.stringify({mainBotAway,listTop}));
  assert.equal(await pinned(),pinnedAtTop,'the panel name and the three actions did not move');
  await shot('sidebar-main-bot-scrolled-away');
  // Active took no part in it, and at the end of the bots the edge over the drawer goes.
  assert.equal(await js(activeScroller+'.scrollTop'),0,'Active did not scroll with them');
  await js(scroller+'.scrollTop='+scroller+'.scrollHeight');await until(endEdge+'.dataset.sidebarScrollEndEdge==="hidden"');
  assert.equal(await js('(()=>{const s='+scroller+'.getBoundingClientRect(),b=document.querySelector("[data-bot-row=many8]").getBoundingClientRect();return b.top>=s.top&&b.bottom<=s.bottom})()'),true,'the last bot is in view above the drawer, not under it');
  await scrollTo(0);assert.equal(await opacity(),'0','edge goes away back at the top');
  assert.deepEqual(await rect(mainBotRow),mainBotAtTop,'back at the top the main bot is there again');
  await js('(()=>{const next={...qa.store.getState().sessions};for(let i=1;i<=8;i++)delete next["manyChat"+i];qa.bots.setState({bots:[],tasks:[]});qa.store.setState({sessions:next})})();0');
  await until('document.querySelectorAll("[data-bot-row]").length===0');
  // My Tasks opens the page, most urgent first.
  await js(nav('My Tasks')+'.click()');await until('!!document.querySelector("[data-task-list] [data-session-id]")');
  assert.equal(await title(),'My Tasks');
  assert.equal(await js(nav('My Tasks')+'.classList.contains("bg-[var(--sidebar-item-active)]")'),true,'the row shows where you are');
  const pageRows=await rows();
  assert.deepEqual(pageRows.slice(0,4),['failed','waiting','running','review'],'needs you, then running, then review');
  assert.equal(pageRows.at(-1),'done','then done');
  assert.equal(await js('document.querySelector("[data-session-id=failed] [data-task-attention]").textContent'),'Stopped with an error');
  assert.equal(await js('document.querySelector("[data-session-id=waiting] [data-task-attention]").textContent'),'Run npm run release');
  assert.equal(await js('document.querySelector("[data-session-id=failed] [role=img]").getAttribute("aria-label")'),'Failed');
  assert.equal(await js('document.querySelector("[data-session-id=done] [role=img] circle").getAttribute("fill")'),'var(--success)','finished work gets the green check');
  assert.equal(await js('document.querySelector("[data-session-id=review] [role=img]").dataset.taskIcon'),'half','work to review is half filled');
  assert.equal(await js('document.querySelector("[data-session-id=review] [role=img]").getAttribute("aria-label")'),'Ready for review');
  assert.equal(await js('document.querySelector("[data-session-id=done] [role=img]").getAttribute("aria-label")'),'Completed');
  assert.equal(await js('!!document.querySelector("[data-session-id=done] [data-task-project]")'),false,'rows leave the project to the hover card');
  assert.equal(await js('document.querySelector("[data-session-id=running] [data-task-date]").textContent'),'1m');
  // The page is a list to pick from, as the sidebar is: its words do not join a text selection.
  assert.deepEqual(await js('["[data-tasks-view]","[data-task-list] [data-session-id=review] .marquee-title-inner","[data-task-list] [data-session-id=running] [data-task-date]","[data-task-filter-trigger]"].map(s=>getComputedStyle(document.querySelector(s)).userSelect)'),['none','none','none','none']);
  await js('document.execCommand("selectAll")');
  assert.equal(await js('getSelection().toString().includes("Rewrite the sidebar as a task page")'),false,'Select All takes none of the page\'s text');
  await js('getSelection().removeAllRanges()');
  await shot('page');
  await pending('review',true);await until('!!document.querySelector("[data-task-list] [data-session-id=review] [data-title-loading]")');
  await shot('page-title-loading');
  await pending('review',false);await until('!document.querySelector("[data-task-list] [data-title-loading]")');
  // Default browsing has no persistent filter bar; the pure-icon Filter trigger opens the unified menu.
  assert.equal(await js('!!document.querySelector("[data-task-filter-bar]")'),false,'no filter bar until a filter is active');
  assert.equal(await js(filterTrigger+'.getAttribute("aria-label")'),'Filter tasks');
  await js(filterTrigger+'.click()');await until('!!'+projectMenu);
  assert.deepEqual(await js('[...document.querySelectorAll("[data-filter-state-section] [data-filter-state-option]")].map(e=>e.dataset.filterStateOption)'),['all','needs-input','running','review','completed']);
  await js('document.querySelector("[data-filter-state-option=\\"needs-input\\"]").click()');await until('!'+projectMenu);
  assert.equal(await js('!!document.querySelector("[data-task-filter-bar]")'),true,'active state filter mounts the conditional filter bar');
  assert.equal(await js('!!document.querySelector("[data-task-filter-add]")'),true,'inline + appears when one filter is active');
  assert.deepEqual(await rows(),['failed','waiting']);
  // Edit state in place from the chip's value segment.
  await js('document.querySelector("[data-filter-edit=\\"state\\"]").click()');await until('!!document.querySelector("[data-task-state-picker]")');
  await js('document.querySelector("[data-state-picker-option=\\"running\\"]").click()');await until('document.querySelectorAll("[data-task-list] [data-session-id]").length===1');
  assert.deepEqual(await rows(),['running']);
  // Clear all collapses the conditional filter bar back to default.
  await js('document.querySelector("[data-task-filter-clear]").click()');await until('!document.querySelector("[data-task-filter-bar]")&&document.querySelectorAll("[data-task-list] [data-session-id]").length>5');
  // A project narrows the page, and its name stops repeating on every row.
  await js(filterTrigger+'.click()');await until('!!'+projectMenu);
  // The menu lists the projects worked in lately and folds the rest away.
  assert.deepEqual(await choices(),['All projects','coworker','launch-site','test','insight-daily','test-astra'],'the five latest projects, by name alone');
  assert.equal(await js(moreRow+'.textContent'),'17 more');
  assert.equal(await js('document.querySelector("[data-project-choice=\\"\\"]").getAttribute("aria-selected")'),'true');
  assert.equal(await js('!!document.querySelector("[data-project-choice=\\"\\"] svg")'),true,'the choice in force carries the check');
  assert.equal(await js('document.querySelector("[data-project-add]").getAttribute("aria-label")'),'Add project…','adding a project sits beside the search');
  assert.equal(await js('[...'+projectMenu+'.querySelectorAll("button")].some(e=>e.textContent.includes("Add project"))'),false,'and the menu has no footer');
  await shot('project-menu');
  const desktopRow=await rect('document.querySelector("[data-project-choice=\\"/projects/coworker\\"]")');
  win.webContents.sendInputEvent({type:'mouseMove',x:Math.round(desktopRow.x+80),y:Math.round(desktopRow.y+10)});await delay(150);
  assert.equal(await js('getComputedStyle(document.querySelector("[data-project-choice=\\"/projects/coworker\\"] [aria-label=\\"New task in coworker\\"]")).display!=="none"'),true,'hovering a project shows its actions');
  await shot('project-menu-hover');
  // The fold opens from the keyboard too, and a long list scrolls instead of squeezing its rows.
  // The pointer is on coworker, the second row; the fold is five rows down.
  for(let i=0;i<5;i++)await menuKey('ArrowDown');
  await menuKey('Enter');await until('!'+moreRow);
  assert.equal((await choices()).length,23,'every project once unfolded');
  assert.equal(await js('[...document.querySelectorAll("[data-project-choice]")].every(e=>e.getBoundingClientRect().height===28)'),true,'rows keep their height');
  assert.equal(await js('(()=>{const l='+projectMenu+'.querySelector("[role=listbox]");return l.scrollHeight>l.clientHeight})()'),true,'the list scrolls');
  await shot('project-menu-unfolded');
  await js('document.querySelector("[data-project-choice=\\"/projects/coworker\\"]").click()');await until('document.querySelectorAll("[data-task-list] [data-session-id]").length===3');
  assert.equal(await title(),'My Tasks','My Tasks title stays My Tasks even when filtered by a project');
  assert.deepEqual(await rows(),['waiting','running','review']);
  assert.equal(await js('!!document.querySelector("[data-task-list] [data-task-project]")'),false);
  assert.equal(await js('document.querySelector("[data-task-project-filter]").getAttribute("aria-label")'),'Project: coworker');
  assert.equal(await js('qa.store.getState().projectCwd'),'/projects/coworker');
  assert.deepEqual((await active()).slice(0,2),['running','review'],'the sidebar is not filtered');
  await shot('project');
  assert.equal(await js('[...document.querySelectorAll("[data-main-titlebar] button")].some(e=>e.textContent.trim()==="New task")'),false,'the sidebar has New Task, the page does not repeat it');
  // The sidebar's New Task starts in the project on screen, not the last task's.
  await js(nav('New Task')+'.click()');await until('qa.store.getState().sessions[qa.store.getState().activeSessionId]?.isDraft===true');
  assert.equal(await js('qa.store.getState().sessions[qa.store.getState().activeSessionId].cwd'),'/projects/coworker');
  await js('qa.store.getState().setActiveSession("done");qa.store.getState().setActiveWorkspace("tasks")');await until('document.querySelectorAll("[data-task-list] [data-session-id]").length===3');
  // My Tasks keeps the filter; All projects goes back to everything; a task opens its chat.
  await js(nav('My Tasks')+'.click()');await until('document.querySelectorAll("[data-task-list] [data-session-id]").length===3');
  assert.equal(await title(),'My Tasks');
  await pickProject(null);await until('document.querySelectorAll("[data-task-list] [data-session-id]").length>5');
  assert.equal(await title(),'My Tasks');
  // A row names its task as the sidebar does: the muted number right after the title, on a task that has one here.
  const pageRow=id=>'document.querySelector("[data-task-list] [data-session-id='+id+']")',pageNumber=id=>pageRow(id)+'.querySelector("[data-task-row-number]")';
  const numbered=()=>js('[...document.querySelectorAll("[data-task-list] [data-task-row-number]")].map(e=>e.closest("[data-session-id]").dataset.sessionId+e.textContent)');
  const numberLook=s=>js('(()=>{const c=getComputedStyle('+s+');return [c.color,c.fontSize,c.fontWeight].join()})()');
  // Where the number stands in its row: after the title, whole, clear of what follows; and where the state and the date are.
  const numberPlace=id=>js('(()=>{const row='+pageRow(id)+',num='+pageNumber(id)+',box=e=>e.getBoundingClientRect(),r=box(row),n=box(num),inner=row.querySelector(".marquee-title-inner");return {gap:Math.round(n.left-box(row.querySelector(".marquee-title-outer")).right),whole:num.scrollWidth<=num.clientWidth&&n.left>=r.left,clear:n.right<=box(row.lastElementChild).left,cut:inner.scrollWidth>inner.clientWidth,state:Math.round(box(row.firstElementChild).left-r.left),date:Math.round(r.right-box(row.querySelector("[data-task-date]")).right)}})()');
  const retitle=text=>js('qa.store.setState(s=>({sessions:{...s.sessions,review:{...s.sessions.review,title:'+JSON.stringify(text)+'}}}));0');
  const renumber=numbers=>js('qa.store.setState(s=>({sessions:{...s.sessions,'+Object.entries(numbers).map(([id,n])=>id+':{...s.sessions.'+id+',number:'+n+'}').join(',')+'}}));0');
  assert.deepEqual(await numbered(),['review#128'],'only the task that has a number shows one');
  assert.equal(await numberLook(pageNumber('review')),await numberLook('document.querySelector("[data-active-tasks] [data-session-id=review] [data-sidebar-task-number]")'),'drawn as the sidebar draws it');
  const shortPlace=await numberPlace('review');
  assert.deepEqual({gap:shortPlace.gap,whole:shortPlace.whole,clear:shortPlace.clear,cut:shortPlace.cut},{gap:4,whole:true,clear:true,cut:false},'right after the title: '+JSON.stringify(shortPlace));
  // A long title is the part cut short: the number stays whole, and the state and the date stay where they were.
  await retitle('Move Search below New Task and keep every other row of the page exactly where it was. '.repeat(4).trim());
  await until(pageRow('review')+'.querySelector(".marquee-title-inner").textContent.length>300');
  const longPlace=await numberPlace('review');
  assert.deepEqual(longPlace,{...shortPlace,cut:true},'a long title gives way to the number');
  // Grouped by state, every group's rows carry their own numbers; a task without one shows none.
  await renumber({failed:131,running:130,done:7});
  await js('qa.view.getState().setOption("groupBy","state");0');await until('document.querySelectorAll("[data-task-list] [data-task-group] [data-task-row-number]").length===4');
  assert.deepEqual(await js('[...document.querySelectorAll("[data-task-list] [data-task-group]")].map(g=>g.dataset.taskGroup+" "+[...g.querySelectorAll("[data-task-row-number]")].map(e=>e.textContent))'),
   ['state:needs-input #131','state:running #130','state:review #128','state:completed #7'],'a number in every state group');
  assert.equal(await js('document.querySelectorAll("[data-task-list] [data-session-id=waiting] [data-task-row-number],[data-task-list] [data-session-id=seen] [data-task-row-number]").length'),0,'none on a task without a number');
  assert.deepEqual(await numberPlace('review'),longPlace,'the same in its group');
  await js(pageRow('review')+'.scrollIntoView({block:"center"})');await shot('page-task-numbers');
  // In a narrow window too.
  const [fullWidth,fullHeight]=win.getSize(),fullInner=await js('innerWidth');
  win.setSize(760,fullHeight);await until('innerWidth<'+fullInner);
  assert.deepEqual(await numberPlace('review'),longPlace,'a narrow window cuts the title, not the number: '+JSON.stringify({width:await js('innerWidth')}));
  await js(pageRow('review')+'.scrollIntoView({block:"center"})');await shot('page-task-numbers-narrow');
  win.setSize(fullWidth,fullHeight);await until('innerWidth==='+fullInner);
  // The number is part of the row: a click on it opens the task.
  await js(pageRow('review')+'.scrollIntoView({block:"center"})');await delay(80);
  const numberAt=await js('(()=>{const r='+pageNumber('review')+'.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()');
  assert.equal(await js('document.elementFromPoint('+numberAt.x+','+numberAt.y+')==='+pageNumber('review')),true,'nothing lies over the number');
  win.webContents.sendInputEvent({type:'mouseMove',...numberAt});
  for(const type of ['mouseDown','mouseUp'])win.webContents.sendInputEvent({type,...numberAt,button:'left',clickCount:1});
  await until('!!document.querySelector("[data-chat-stub]")');
  assert.equal(await js('qa.store.getState().activeSessionId'),'review','a click on the number opens its task');
  win.webContents.sendInputEvent({type:'mouseMove',x:600,y:4});
  await js('qa.store.getState().setActiveWorkspace("tasks");0');await until('!!'+pageRow('review'));
  await retitle('Move Search below New Task');await renumber({failed:'undefined',running:'undefined',done:'undefined'});
  await js('qa.view.getState().setOption("groupBy","none");0');await until('!document.querySelector("[data-task-list] [data-task-group]")');
  assert.deepEqual(await numbered(),['review#128']);
  await js('document.querySelector("[data-session-id=review]").click()');await until('!!document.querySelector("[data-chat-stub]")');
  assert.equal(await js('qa.store.getState().activeSessionId'),'review');
  assert.equal(await js('qa.store.getState().activeWorkspace'),'chat');
  // The header names the task's project even when opened from All projects.
  const crumb='document.querySelector("[data-session-tasks-crumb]")';
  assert.equal(await js(crumb+'.textContent'),'coworker');
  assert.equal(await js(crumb+'.nextElementSibling.textContent'),'/');
  assert.equal(await js(crumb+'.title'),'Back to My Tasks');
  const seamless='!!document.querySelector("[data-chat-title] [data-titlebar-seamless]")';
  assert.equal(await js(seamless),true,'a task marks its title bar as having no line under it');
  assert.equal(await js('document.querySelector("[data-chat-title]").textContent'),'coworker/Move Search below New Task#128');
  await shot('crumb');
  await js(crumb+'.click()');await until('!!document.querySelector("[data-task-list] [data-session-id]")');
  assert.equal(await title(),'My Tasks');
  // List rows leave the project out; a card's project chip offers the project's actions.
  assert.equal(await js('!!document.querySelector("[data-task-list] [data-task-project]")'),false,'list rows do not name the project');
  await js('qa.view.getState().setOption("layout","board")');await until('!!document.querySelector("[data-task-board] [data-session-id=review] [data-task-project]")');
  await js('document.querySelector("[data-task-board] [data-session-id=review] [data-task-project]").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}))');await until('!!document.querySelector("[data-project-chip-menu]")');
  assert.deepEqual(await js('[...document.querySelectorAll("[data-project-chip-menu] [role=menuitem]")].map(e=>e.textContent)'),['Show only coworker','New task here','Show in Finder','Remove project…']);
  await shot('chip-menu');
  await key('Escape');await until('!document.querySelector("[data-project-chip-menu]")');
  // A card's project chip filters too.
  await js('document.querySelector("[data-task-board] [data-session-id=review] [data-task-project]").click()');await until('document.querySelectorAll("[data-task-board] [data-session-id]").length===3');
  assert.equal(await js('qa.store.getState().activeWorkspace'),'tasks','the chip filters instead of opening the task');
  await js('qa.view.getState().setOption("layout","list")');await until('document.querySelectorAll("[data-task-list] [data-session-id]").length===3');
  await js('document.querySelector("[data-task-list] [data-session-id=review]").click()');await until('!!document.querySelector("[data-chat-stub]")');
  assert.equal(await js(crumb+'.textContent'),'coworker','opened from a project, the path names it');
  assert.equal(await js(crumb+'.title'),'Back to coworker');
  await js(crumb+'.click()');await until('document.querySelectorAll("[data-task-list] [data-session-id]").length===3');
  assert.equal(await title(),'My Tasks','page title stays My Tasks when returning to a filtered project');
  assert.equal(await js('qa.view.getState().project'),'/projects/coworker','and goes back to that project');
  // A task from elsewhere (search, a link) is not in that project's page.
  await js('qa.store.getState().setActiveSession("done");qa.store.getState().setActiveWorkspace("chat")');await until('!!document.querySelector("[data-chat-stub]")');
  assert.equal(await js(crumb+'.textContent'),'test','the task names its project even when running in a worktree');
  assert.equal(await js(crumb+'.title'),'Back to My Tasks');
  await js(crumb+'.click()');await until('document.querySelectorAll("[data-task-list] [data-session-id]").length>5');
  assert.equal(await title(),'My Tasks');
  await js('document.querySelector("[data-task-list] [data-session-id=chat]").click()');await until('!!'+crumb);
  assert.equal(await js(crumb+'.textContent'),'My Tasks','a projectless task hides its managed chat folder');
  await js(crumb+'.click()');await until('!!document.querySelector("[data-task-list]")');
  assert.equal(await title(),'My Tasks');
  // Change status from the sidebar: the agent owns Needs input and Running, you pick the rest.
  const sideRow=id=>'document.querySelector("[data-active-tasks] [data-session-id='+id+']")';
  assert.equal(await js('!!'+sideRow('running')+'.querySelector("[data-task-status-trigger]")'),false,'a running task keeps its state');
  // A task whose turn ended by starting a workflow keeps running until the workflow is over, in both lists.
  const workflow=(status,revision,sessionId='seen')=>js('qa.store.getState().handleServerEvent({type:"workflow.updated",payload:'+JSON.stringify({id:'wf-'+sessionId,revision,status,parent:{sessionId,toolUseId:'toolu_wf',provider:'claude'}})+'});0');
  const listRow=id=>'document.querySelector("[data-task-list] [data-session-id='+id+']")';
  const spins=row=>'!!'+row+'.querySelector("[aria-label=Running]")';
  assert.equal(await js(spins(sideRow('seen'))),false,'a finished turn is not running');
  await workflow('running',1);await until(spins(sideRow('seen'))+'&&'+spins(listRow('seen')));
  assert.equal(await js('!!'+sideRow('seen')+'.querySelector("[data-task-status-trigger]")'),false,'its state is not yours to set while the workflow runs');
  await shot('workflow-running');
  await workflow('needs_input',2);await until('!('+spins(sideRow('seen'))+')');
  await workflow('running',3);await until(spins(sideRow('seen')));
  await workflow('succeeded',4);await until('!('+spins(sideRow('seen'))+')&&!('+spins(listRow('seen'))+')');
  assert.equal(await js('!!'+sideRow('seen')+'.querySelector("[data-task-status-trigger]")'),true,'once it is over the task waits on you again');
  // A sub-task's workflow counts in its folded parent's summary too.
  const subRunning='!!document.querySelector("[data-task-list] [title=\\"1 of 2 sub-sessions running\\"]")';
  await js('qa.view.getState().foldSubSessions("sub-sessions:parent",[]);0');await until('!'+listRow('child-b'));
  assert.equal(await js(subRunning),false);
  await workflow('running',1,'child-b');await until(subRunning);
  await workflow('cancelled',2,'child-b');await until('!'+subRunning);
  await js('qa.view.getState().toggleGroupCollapsed("sub-sessions:parent");0');await until('!!'+listRow('child-b'));
  await js(sideRow('review')+'.querySelector("[data-task-status-trigger]").click()');await until('!!'+statusMenu);
  assert.deepEqual(await js('[...'+statusMenu+'.querySelectorAll("[data-task-status-option]")].map(e=>[e.dataset.taskStatusOption,e.hasAttribute("data-disabled"),e.textContent])'),
   [['needs-input',true,'Needs input'],['running',true,'Running'],['review',false,'Ready for review'],['completed',false,'Completed']]);
  assert.equal(await js('!!'+statusMenu+'.querySelector("[data-task-status-option=review] [aria-label=Current]")'),true,'the current state is checked');
  assert.equal(await js('!!'+statusMenu+'.querySelector("kbd")'),false);
  await key('1');await key('2');assert.equal(await js('!!'+statusMenu),true,'number keys leave the menu open');
  await shot('status-menu');
  await js(statusMenu+'.querySelector("[data-task-status-option=completed]").click()');await until('!'+sideRow('review'));
  assert.deepEqual(qaLast(await js('qa.changes')),{kind:'status',sessionId:'review',status:'completed'});
  assert.equal(await js('qa.store.getState().activeWorkspace'),'tasks','picking a status does not open the task');
  assert.equal(await js('document.querySelector("[data-task-list] [data-session-id=review] [role=img]").getAttribute("aria-label")'),'Completed');
  // The same status menu is available from the task list.
  await js(listRow('review')+'.focus()');await key('s');
  assert.equal(await js('!!'+statusMenu),false,'S does not open the menu');
  await js(listRow('review')+'.querySelector("[data-task-status-trigger]").click()');await until('!!'+statusMenu);
  await js(statusMenu+'.querySelector("[data-task-status-option=review]").click()');await until('!!'+sideRow('review'));
  assert.deepEqual(qaLast(await js('qa.changes')),{kind:'status',sessionId:'review',status:null});
  assert.equal(await js('!!'+sideRow('waiting')+'.querySelector("[data-task-status-trigger]")'),false,'an approval the agent waits on is answered, not closed');
  await js(sideRow('failed')+'.querySelector("[data-task-status-trigger]").click()');await until('!!'+statusMenu);
  await js(statusMenu+'.querySelector("[data-task-status-option=completed]").click()');await until('!'+sideRow('failed'));
  assert.deepEqual(qaLast(await js('qa.changes')),{kind:'status',sessionId:'failed',status:'completed'});
  assert.equal(await js(nav('My Tasks')+'.textContent.trim()'),'My Tasks1','a task closed by hand stops counting as waiting on you');
  // A hand-set state the task later reaches on its own still clears when you pick it.
  await js('document.querySelector("[data-task-list] [data-session-id=done] [data-task-status-trigger]").click()');await until('!!'+statusMenu);
  await js(statusMenu+'.querySelector("[data-task-status-option=review]").click()');await until('!!'+sideRow('done'));
  assert.deepEqual(qaLast(await js('qa.changes')),{kind:'status',sessionId:'done',status:'review'});
  await js('qa.store.setState(s=>({sessions:{...s.sessions,done:{...s.sessions.done,runtimeNotice:"completed"}}}))');await delay(120);
  await js(sideRow('done')+'.querySelector("[data-task-status-trigger]").click()');await until('!!'+statusMenu);
  await js(statusMenu+'.querySelector("[data-task-status-option=review]").click()');await until('!'+statusMenu);await delay(150);
  assert.deepEqual(qaLast(await js('qa.changes')),{kind:'status',sessionId:'done',status:null},'picking the state the task has anyway clears the hand-set one');
  // Reading a result does not close it: marking it Completed does.
  await js(sideRow('seen')+'.scrollIntoView({block:"nearest"})');
  await js(sideRow('seen')+'.querySelector("[data-task-status-trigger]").click()');await until('!!'+statusMenu);
  await js(statusMenu+'.querySelector("[data-task-status-option=completed]").click()');await until('!'+sideRow('seen'));
  assert.deepEqual(qaLast(await js('qa.changes')),{kind:'status',sessionId:'seen',status:'completed'});
  await js('qa.store.getState().setActiveWorkspace("chat")');await until('!!document.querySelector("[data-chat-stub]")');
  // New task from a project in the filter starts there.
  await js('qa.store.getState().setActiveWorkspace("tasks")');await until('!!'+filterTrigger);
  await js(filterTrigger+'.click()');await until('!!'+projectMenu);
  // An older project is folded away; the search still finds it, and once picked it stays listed.
  assert.equal(await js('!!'+choice('podcasts')),false);
  await typeProject('podc');await until('!!'+choice('podcasts'));
  assert.deepEqual(await choices(),['podcasts']);
  assert.equal(await js('!!'+moreRow),false,'a search has no fold');
  await js(choice('podcasts')+'.click()');await until('!'+projectMenu);
  await js('document.querySelector("[data-task-project-filter]").click()');await until('!!'+projectMenu);
  assert.deepEqual(await choices(),['All projects','coworker','launch-site','test','insight-daily','test-astra','podcasts']);
  assert.equal(await js(choice('podcasts')+'.getAttribute("aria-selected")'),'true');
  assert.equal(await js(moreRow+'.textContent'),'16 more');
  await shot('project-menu-selected-older');
  // Unfolded from the keyboard, the highlight lands on the first project that was hidden, not on whatever took the fold's place.
  for(let i=0;i<10&&!(await js(moreRow+'.hasAttribute("data-highlighted")'));i++)await menuKey('ArrowDown');
  assert.equal(await js(moreRow+'.hasAttribute("data-highlighted")'),true);
  await menuKey('Enter');await until('!'+moreRow);
  assert.equal(await held(),'/projects/test-mimo-2.6');
  // Arrowing past the bottom of the list scrolls the highlight into view.
  for(let i=0;i<12;i++)await menuKey('ArrowDown');
  await until(heldInView);
  // The highlight follows its project when activity elsewhere reorders the list.
  const heldBefore=await held();
  await js('qa.store.setState(s=>({sessions:{...s.sessions,p19:{...s.sessions.p19,updatedAt:Date.now()}}}))');await until('document.querySelectorAll("[data-project-choice]")[1].dataset.projectChoice==="/projects/paper-plane"');
  assert.equal(await held(),heldBefore);
  await js('document.querySelector("[data-project-choice=\\"/projects/podcasts\\"] [aria-label=\\"New task in podcasts\\"]").click()');await until('qa.store.getState().sessions[qa.store.getState().activeSessionId]?.isDraft===true');
  assert.equal(await js('qa.store.getState().sessions[qa.store.getState().activeSessionId].cwd'),'/projects/podcasts');
  assert.equal(await js('!!document.querySelector("[data-chat-stub]")'),true);
  assert.equal(await js('!!document.querySelector("[data-session-tasks-crumb]")'),false,'an unsent chat is not a task yet');
  assert.equal(await js(seamless),true,'and has no line under its title bar either');
  // Use the Active row's context menu, then move the pointer off the row.
  const runningRow='document.querySelector("[data-active-tasks] [data-session-id=running]")';
  const pinIcon=runningRow+'.querySelector("[aria-label=Pinned]")';
  async function toggleRunningPin(expected){
   await js(runningRow+'.scrollIntoView({block:"nearest"})');
   const r=await rect(runningRow), x=Math.round(r.x+60), y=Math.round(r.y+8);
   win.webContents.sendInputEvent({type:'mouseMove',x,y});
   for(const type of ['mouseDown','mouseUp'])win.webContents.sendInputEvent({type,x,y,button:'right',clickCount:1});
   await until('qa.store.getState().sessions.running.pinned==='+expected);
   assert.equal(await js('qa.pinMenuLabel'),expected?'Pin':'Unpin');
   win.webContents.sendInputEvent({type:'mouseMove',x:600,y:10});
   await until('!'+runningRow+'.matches(":hover")');
  }
  await toggleRunningPin(true);
  assert.equal(await js('!!'+pinIcon+'?.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})'),true,'a pinned Active task shows its pin after the pointer leaves');
  await shot('sidebar-pinned');
  await toggleRunningPin(false);
  assert.equal(await js('!!'+pinIcon),false,'unpin removes the indicator');
  // A bot's tasks sit in the scroller of the Bots: the five that changed last under it, the last of them on top, and a
  // Show more of its own. They were made in the opposite order (bt7 last), so the order is not that of their making.
  await js('(()=>{const s=qa.store.getState().sessions,base=s.running,now=Date.now(),next={...s,botChat:{...base,id:"botChat",title:"Ada",status:"completed",pinned:false,updatedAt:now,createdAt:now}};for(let i=1;i<=7;i++)next["bt"+i]={...base,id:"bt"+i,title:"Bot task "+i,status:"running",pinned:false,updatedAt:now-i*60000,createdAt:now-(10-i)*3600000};qa.store.setState({sessions:next});qa.bots.setState({loaded:true,bots:[{id:"ada",sessionId:"botChat",name:"Ada",role:"Developer",instructions:"",avatarShape:"circle",avatarColor:"orange",folder:"/bots/ada",createdAt:now,updatedAt:now}],tasks:[1,2,3,4,5,6,7].map(i=>({sessionId:"bt"+i,botId:"ada",givenBy:"aegis",createdAt:now-i*60000}))})})();0');
  const botRows=()=>js('[...document.querySelectorAll("[data-bot-tasks=ada] [data-session-id]")].map(e=>e.dataset.sessionId)');
  const botMore='document.querySelector("[data-bot-tasks-more=ada]")';
  await until('!!'+botMore);await scrollTo(0);
  assert.deepEqual(await botRows(),['bt1','bt2','bt3','bt4','bt5'],'the five of the bot\'s tasks that changed last');
  assert.equal(await js(botMore+'.textContent'),'Show more');
  assert.equal(await js('[...document.querySelectorAll("[data-active-tasks] [data-session-id]")].some(e=>e.dataset.sessionId.startsWith("bt"))'),false,'a bot\'s tasks are not in Active');
  assert.equal(await js(more+'.getAttribute("aria-expanded")'),'true','Active still shows all of its own');
  await js(botMore+'.click()');await until(botMore+'.textContent==="Show less"');
  assert.deepEqual(await botRows(),['bt1','bt2','bt3','bt4','bt5','bt6','bt7'],'Show more brings out the rest under that bot');
  assert.equal(await js('[...document.querySelectorAll(".aegis-sidebar-panel *")].filter(e=>/auto|scroll/.test(getComputedStyle(e).overflowY)).length'),2,'still two scrollers: the bot\'s list does not scroll by itself');
  assert.equal(await js('(()=>{const l=document.querySelector("[data-bots-list]");return l.scrollHeight<=l.clientHeight+1&&getComputedStyle(l).maxHeight==="none"})()'),true,'the Bots list is as tall as its rows');
  // With both lists long in this short window each has half of the room and scrolls by itself, and neither moves the other.
  assert.equal(await js('(()=>{const s='+scroller+'.getBoundingClientRect(),b=document.querySelector("[data-bot-row=ada]").getBoundingClientRect();return b.top>=s.top&&b.bottom<=s.bottom})()'),true,'at the top: the bot');
  assert.ok(await js(scroller+'.scrollHeight>'+scroller+'.clientHeight&&'+activeScroller+'.scrollHeight>'+activeScroller+'.clientHeight'),'both overflow');
  const sharedDrawer=await box(drawer);
  assert.ok(near(sharedDrawer.height,(await box(lists)).height/2)&&near(sharedDrawer.bottom,await js(panelEnd)),'half each, the drawer on the end of the panel: '+JSON.stringify(sharedDrawer));
  await shot('sidebar-two-scrollers');
  await js(scroller+'.scrollTop='+scroller+'.scrollHeight');await until(edge+'.dataset.sidebarScrollEdge==="visible"');
  assert.equal(await js('(()=>{const s='+scroller+'.getBoundingClientRect(),b='+botMore+'.getBoundingClientRect(),d='+drawer+'.getBoundingClientRect();return b.top>=s.top&&b.bottom<=s.bottom+1&&s.bottom<=d.top+1})()'),true,'at the end of the Bots: the bot\'s Show less, above the drawer and not under it');
  assert.equal(await js(activeScroller+'.scrollTop'),0,'Active stayed at its top');
  assert.deepEqual(await box(drawer),sharedDrawer,'and where it was');
  const botsEnd=await js(scroller+'.scrollTop');
  await activeScrollTo(await js(activeScroller+'.scrollHeight'));
  assert.equal(await js('(()=>{const s='+activeScroller+'.getBoundingClientRect(),m='+more+'.getBoundingClientRect(),h='+heading+'.getBoundingClientRect();return m.top>=s.top&&m.bottom<=s.bottom+1&&h.bottom<=s.top+1})()'),true,'at the end of Active: its Show less, under the heading that stayed');
  assert.equal(await js(scroller+'.scrollTop'),botsEnd,'the Bots stayed where they were');
  assert.equal(await js('(()=>{const a=document.querySelector(".aegis-sidebar-panel [aria-label=\\"My Tasks\\"]").getBoundingClientRect(),s='+scroller+'.getBoundingClientRect();return a.bottom<=s.top+1&&a.top>0})()'),true,'the actions stay where they were, above the scroller');
  await shot('sidebar-two-scrollers-end');
  // Folded now, Active goes to the end of the panel and the Bots take its half; open again, both are where you left them.
  await js(activeToggle+'.click()');await foldSettled();
  const foldedAgain=await box(drawer);
  assert.ok(near(foldedAgain.bottom,await js(panelEnd))&&foldedAgain.height<40&&near((await box(scroller)).bottom,foldedAgain.y),'folded under long Bots: the heading alone at the end of the panel: '+JSON.stringify(foldedAgain));
  assert.equal(await js('(()=>{const s='+scroller+'.getBoundingClientRect(),b='+botMore+'.getBoundingClientRect();return b.bottom<=s.bottom+1})()'),true,'the end of the Bots is still in view over it');
  await shot('sidebar-two-scrollers-folded');
  await js(activeToggle+'.click()');await foldSettled();
  assert.deepEqual(await box(drawer),sharedDrawer,'open again at half');
  assert.ok(near(await js(activeScroller+'.scrollTop'),await js(activeScroller+'.scrollHeight-'+activeScroller+'.clientHeight')),'Active is where you left it');
  // A shorter window, then the first one again: the drawer keeps to the end of the panel and to its half.
  win.setSize(1280,420);await until('innerHeight<400');
  const smallDrawer=await box(drawer);
  assert.ok(near(smallDrawer.bottom,await js(panelEnd))&&near(smallDrawer.height,(await box(lists)).height/2)&&near((await box(scroller)).bottom,smallDrawer.y),'in a short window: '+JSON.stringify([smallDrawer,await box(lists)]));
  assert.ok((await box(heading)).y>=(await box(lists)).y,'its heading is in view');
  await shot('sidebar-two-scrollers-short-window');
  win.setSize(1280,640);await until('innerHeight>600');
  assert.deepEqual(await box(drawer),sharedDrawer,'back in the first window, back in place');
  await activeScrollTo(0);await scrollTo(0);
  // Dark.
  await js('qa.store.getState().setTheme("dark")');await js(nav('My Tasks')+'.click()');await until('!!document.querySelector("[data-task-list] [data-session-id]")');await shot('page-dark');
  assert.deepEqual(errors,[]);console.log('PASS: sidebar actions, the Bots scroller, the Active drawer and its Show more, Change status, the Project filter, the My Tasks page, its task numbers and its breadcrumb');app.exit(0);
 }catch(e){console.error(e,errors);await shot('failure');app.exit(1)}
});
`;
try{
 await mkdir(path.join(root,'output/sidebar-my-tasks'),{recursive:true});
 await writeFile(path.join(dir,'index.html'),'<html><body style="margin:0"><div id="root"></div><script type="module" src="./probe.tsx"></script></body></html>');
 await writeFile(path.join(dir,'probe.tsx'),harness);await writeFile(path.join(dir,'main.cjs'),main);
 // Own dep cache: sharing node_modules/.vite breaks a running dev server.
 server=await createServer({root,configFile:path.join(root,'vite.config.ts'),cacheDir:path.join(dir,'vite-cache'),server:{host:'127.0.0.1',port:0}});await server.listen();
 const env={...process.env,QA_URL:new URL(path.relative(root,dir)+'/index.html',server.resolvedUrls.local[0]).href,QA_CAPTURE:path.join(root,'output/sidebar-my-tasks')};delete env.ELECTRON_RUN_AS_NODE;
 await new Promise((resolve,reject)=>{const child=spawn(path.join(root,'node_modules/.bin/electron'),[path.join(dir,'main.cjs')],{env,stdio:'inherit'});const timer=setTimeout(()=>{child.kill();reject(Error('timeout'))},60000);child.on('error',reject);child.on('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error('exit '+code))})});
}finally{await server?.close();await rm(dir,{recursive:true,force:true})}
