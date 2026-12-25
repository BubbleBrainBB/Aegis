import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
await mkdir(path.join(root, 'dev-fixtures'), { recursive: true });
const tmp = await mkdtemp(path.join(root, 'dev-fixtures/environment-'));
const harness = `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import '/src/ui/index.css';
window.qa={calls:[],refreshes:0,branchReads:0,attached:[],listeners:new Set()};
window.rowButton=label=>[...document.querySelectorAll('button.environment-summary-row')].find(e=>e.querySelector('span')?.textContent.trim()===label);
Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{qa.copied=text}}});
window.electron={
 getUiResumeStateSync:()=>null, getRendererStateAllSync:()=>({}), saveUiResumeState:async()=>{},
 getGitBranches:async()=>{qa.branchReads++;await (qa.branchGate||new Promise(r=>setTimeout(r,350)));return {ok:true,entries:[{name:'feature/card',fullRef:'refs/heads/feature/card',current:true,remote:false}]}},
 getGitOverview:async()=>qa.overview,
 listSessionPullRequests:async(id,refresh)=>qa.attached.map(pr=>({...pr,lookupStatus:refresh?'found':'cached'})),
 onSessionPullRequestsChanged:callback=>{qa.listeners.add(callback);return()=>qa.listeners.delete(callback)},
 attachSessionPullRequest:async input=>{
   const pr={...(qa.overview.pr||{number:42,title:'Created PR',state:'open',url:input.url}),repoRoot:input.repoRoot,headBranch:input.headBranch,attachedAt:Date.now()};
   const created=!qa.attached.some(item=>item.url===pr.url);if(created)qa.attached.push(pr);qa.listeners.forEach(fn=>fn(input.sessionId));return {created,pr};
 },
 detachSessionPullRequest:async(id,url)=>{qa.attached=qa.attached.filter(pr=>pr.url!==url);qa.listeners.forEach(fn=>fn(id))},
 getGitChanges:async()=>({ok:true,entries:[]}),
 getGitPatch:async(cwd,scope)=>{qa.patchReads=(qa.patchReads||0)+1;return {ok:true,error:null,scope,patch:qa.patchText,repoRoot:cwd,baseRef:scope==='branch'?'origin/main':undefined,truncated:false}},
 getGitCommits:async()=>({ok:true,commits:[]}),
 gitGenerateCommitMessage:async()=>({ok:true,message:'style: update card'}),
 gitStageAll:async()=>{qa.calls.push('stage-all');return {ok:true}},
 gitStagePath:async()=>{qa.calls.push('stage-path');return {ok:true}},
 gitCommit:async()=>{qa.calls.push('commit');return {ok:true}},
 gitPush:async()=>{qa.calls.push('push');await new Promise(r=>setTimeout(r,400));qa.patch({aheadCount:0,hasUpstream:true});return {ok:true}},
 gitSync:async()=>{qa.calls.push('sync');return {ok:true}},
 gitCreatePr:async()=>{qa.calls.push('pr');return {ok:true,url:'https://github.com/aegis/desktop/pull/42'}},
 openExternalUrl:async url=>{qa.calls.push(['external',url]);return {ok:true}},
};
const {Toaster,toast}=await import('sonner');qa.dismissToasts=()=>toast.dismiss();
const {EnvironmentPanelProvider,EnvironmentChatSurface}=await import('/src/ui/components/environment/EnvironmentPanelLayout.tsx');
const {useAppPreferences}=await import('/src/ui/store/useAppPreferences.ts');
qa.preferences=useAppPreferences;qa.pinWrites=[];
window.electron.setAppPreferences=async patch=>{qa.pinWrites.push(patch);return {...useAppPreferences.getState(),...patch}};
const {EnvironmentHub}=await import('/src/ui/components/environment/EnvironmentHub.tsx');
const {useEnvironmentPanelStore}=await import('/src/ui/store/useEnvironmentPanelStore.ts');qa.panelStore=useEnvironmentPanelStore;
const {useGitEnvironment,gitSignature,gitSignaturesMatch}=await import('/src/ui/components/environment/useGitEnvironment.ts');qa.signaturesMatch=gitSignaturesMatch;
const {useAppStore}=await import('/src/ui/store/useAppStore.ts');
qa.app=useAppStore;
const {useSessionOrganizationStore}=await import('/src/ui/store/useSessionOrganizationStore.ts');
qa.organization=useSessionOrganizationStore;
const draft=useAppStore.getState().createDraftSession('/projects/podcast');
const base={...useAppStore.getState().sessions[draft],id:'fixture',isDraft:false,status:'idle',messages:[]};
function GitProbe(){
 const [cwd,setCwd]=useState('/repo/a');qa.setProbeCwd=setCwd;
 const [context,setContext]=useState('session-a');qa.setProbeContext=setContext;
 const git=useGitEnvironment(cwd,context);qa.probe=git;
 qa.secondProbe=useGitEnvironment(cwd,'second-pane');
 return <output id="probe-branch">{git.overview.branch||'unknown'}</output>;
}
const {useAegisDiffPanelData}=await import('/src/ui/hooks/useAegisDiffPanelData.ts');
const {buildWorkspaceReviewSelection}=await import('/src/ui/utils/review-diff-selection.ts');
const {AegisDiffPanel}=await import('/src/ui/components/AegisDiffPanel.tsx');
// The real panel, for what its source selector says about the diff on screen.
qa.selectPanelDiff=scope=>useAppStore.getState().setReviewDiffSelection(buildWorkspaceReviewSelection(scope));
qa.panelSource=()=>{const e=document.querySelector('.aegis-diff-toolbar button');return e?{text:e.textContent.trim(),title:e.getAttribute('title')}:null};
const patchOf=lines=>'diff --git a/a.txt b/a.txt\\nindex 1111111..2222222 100644\\n--- a/a.txt\\n+++ b/a.txt\\n@@ -1 +1,'+(lines.length+1)+' @@\\n one\\n'+lines.map(line=>'+'+line+'\\n').join('');
qa.patches={before:patchOf(['two']),after:patchOf(['two','three'])};
// The diff panel's data, driven the way the Changes row drives it.
function DiffProbe(){
 const [selection,setSelection]=useState(null);qa.selectDiff=scope=>setSelection(buildWorkspaceReviewSelection(scope));
 qa.diff=useAegisDiffPanelData({cwd:'/repo/diff',session:null,selection,active:true});
 return null;
}
function Harness(){
 const [sources,setSources]=useState([]);qa.setSources=setSources;
 const [layoutWidth,setLayoutWidth]=useState(0);qa.setLayoutWidth=setLayoutWidth;
 const [activePane,setActivePane]=useState(0);qa.setActivePane=setActivePane;
 const [mounted,setMounted]=useState(true);qa.setMounted=setMounted;
 const [probe,setProbe]=useState(false);qa.setProbe=setProbe;
 const [diffProbe,setDiffProbe]=useState(false);qa.setDiffProbe=setDiffProbe;
 const [diffPanel,setDiffPanel]=useState(false);qa.setDiffPanel=setDiffPanel;
 const [sessionId,setSessionId]=useState('fixture');qa.setSessionId=setSessionId;
 const [mode,setMode]=useState('local');const [patch,setPatch]=useState({});const [narrow,setNarrow]=useState(false);qa.setMode=value=>{setPatch({});setMode(value)};qa.patch=setPatch;qa.setNarrow=setNarrow;
 const repo=!['local','local-grant','local-live','loading','error','draft'].includes(mode);
 const session={...base,id:sessionId,cwd:repo?'/projects/aegis':'/projects/podcast',envMode:mode==='worktree'?'worktree':'local',worktreePath:mode==='worktree'?'/projects/aegis-wt':null,status:mode==='running'?'running':'idle',associatedWorktreeBranch:'stale/session-branch'};
 if(mode==='local-grant')session.computerUseGrants=[{app:'Test app'}];
 if(mode==='local-live'){
   session.status='running';
   session.computerUseLive={threadId:sessionId,toolUseId:'observe',label:'Reading window',app:'Test app',tool:'get_app_state',mutating:false,
     media:{sessionId,sha256:'1'.repeat(64),mimeType:'image/png',sizeBytes:100},hasFreshMedia:true,at:Date.now()};
 }
 const context={paneId:'main',paneLabel:'Main',sessionId,session,title:'Fixture',projectCwd:session.cwd,effectiveCwd:session.worktreePath||session.cwd,envMode:session.envMode,worktreePath:session.worktreePath,isRunning:session.status==='running',isDraft:false,isDm:false,contextKey:mode,unavailableReason:mode==='draft'?'Choose a workspace to inspect its environment.':null};
 const overview={ok:repo,error:mode==='error'?'git-error':repo?null:'not-a-repo',hasRepo:repo,repoRoot:repo?session.cwd:null,repository:repo?{fullName:'aegis/desktop',webUrl:'https://github.com/aegis/desktop',defaultBranch:'main'}:null,branch:repo?'feature/card':null,upstream:'origin/feature/card',hasUpstream:true,aheadCount:1,behindCount:0,hasOriginRemote:true,isGitHubRemote:true,isDefaultBranch:false,totalChanges:2,insertions:24,deletions:6,branchChanges:repo?{baseRef:'origin/main',files:5,insertions:120,deletions:30}:null,prStatus:'not_found',pr:null};
 if(mode==='loading')overview.error=null;
 if(mode==='branch-loading')overview.branch=null;
 if(mode==='detached')overview.branch='HEAD';
 const clean=['push','publish','published','default','behind','diverged','pr','closed','merged'].includes(mode);
 if(clean)Object.assign(overview,{totalChanges:0,insertions:0,deletions:0,aheadCount:0});
 if(mode==='push')overview.aheadCount=2;
 if(mode==='publish')Object.assign(overview,{hasUpstream:false,upstream:null});
 if(mode==='behind'||mode==='diverged')overview.behindCount=2;
 if(mode==='diverged')overview.aheadCount=1;
 if(mode==='default')overview.isDefaultBranch=true;
 if(mode==='unknown')overview.prStatus='unknown';
 if(mode==='pr'||mode==='closed'||mode==='merged')Object.assign(overview,{prStatus:'found',pr:{number:42,title:'Improve environment content',url:'https://github.com/aegis/desktop/pull/42',state:mode==='pr'?'open':mode}});
 if(mode==='non-github')overview.isGitHubRemote=false;
 Object.assign(overview,patch);
 qa.overview=overview;
 const git={overview,loading:mode==='loading'||mode==='pr-loading',lastUpdatedAt:Date.now(),refresh:async()=>{qa.refreshes++},getSnapshot:()=>({contextKey:mode,cwd:context.effectiveCwd,repoRoot:overview.repoRoot,branch:overview.branch,signature:gitSignature(overview)})};
 return <EnvironmentPanelProvider><Toaster/><div hidden>{probe?<GitProbe/>:null}{diffProbe?<DiffProbe/>:null}{diffPanel?<div style={{position:'relative',width:480,height:320}}><AegisDiffPanel collapsed={false} cwd="/repo/diff" session={null} onClose={()=>{}} isFullscreen={false} onToggleFullscreen={()=>{}}/></div>:null}</div><main style={{display:'flex',height:'100vh',background:'var(--bg-primary)'}}><div style={{width:layoutWidth|| (narrow?420:720),padding:layoutWidth?0:20,flexShrink:0,display:'flex',flexDirection:'column'}}><header style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><span>Environment preview</span><>{mounted?<EnvironmentHub context={context} git={git} onOpenProjectPanel={(view,scope)=>{qa.view=view;qa.scope=scope}} sources={sources} onOpenSources={path=>qa.sourcePath=path}/>:null}</></header>{layoutWidth?<div style={{display:'flex',flex:1,minHeight:0}}>{[0,1].map(index=><div key={index} style={{display:'flex',flexDirection:'column',width:index===0?'100%':600,flexShrink:0}}><EnvironmentChatSurface active={activePane===index}><div data-chat-scroll-container style={{flex:1,paddingBlock:16,paddingLeft:16,overflow:'auto'}}><div className="message-container" style={{background:'var(--bg-secondary)',height:1600}}>Chat messages</div></div><div data-composer-home="fixture"><div><div className="aegis-chat-composer px-8 pb-4"><div style={{background:'var(--bg-secondary)',height:100}}>Composer</div></div></div></div></EnvironmentChatSurface></div>)}</div>:<button id="outside" style={{marginTop:480}}>Outside</button>}</div><aside style={{flex:1,borderLeft:'1px solid var(--border)',padding:20}}>Files</aside></main></EnvironmentPanelProvider>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
`;
const main = `
const {app,BrowserWindow}=require('electron');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
// CI runners have Reduce Motion on; tests expect the default motion preference.
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
app.setPath('userData',path.join(__dirname,'profile'));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({width:1050,height:740,show:false,webPreferences:{backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const click=async label=>{await js('(()=>{const e=[...document.querySelectorAll("button, [role=menuitem]")].find(e=>e.getAttribute("aria-label")==='+JSON.stringify(label)+'||e.textContent.trim()==='+JSON.stringify(label)+'||e.querySelector("span")?.textContent.trim()==='+JSON.stringify(label)+');if(!e)throw Error("Missing button: '+label+'");e.click()})()');await delay(150)};
 const visible=()=>js('document.body.innerText');
 // A card row's text with its trailing detail, or null when the row is absent.
 const row=label=>js('(()=>{const e=rowButton('+JSON.stringify(label)+');return e?[...e.querySelectorAll("span")].filter(s=>!s.children.length).map(s=>s.textContent.trim()).join(" "):null})()');
 // PR rows show their state as a colored glyph only; the label carries it in words.
 const prRows=()=>js('[...document.querySelectorAll("button")].map(e=>e.getAttribute("aria-label")||"").filter(l=>l.startsWith("PR #")).join(" | ")');
 const mode=async value=>{await js('qa.setMode('+JSON.stringify(value)+')');await delay(200)};
 const snap=async name=>{if(process.env.QA_CAPTURE){fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG())}};
 try{
 await win.loadURL(process.env.QA_URL);
 for(let i=0;i<100;i++){if(await js('!!window.qa?.setMode'))break;await delay(100)}
 assert.equal(await js('!!document.querySelector("button[title=Environment]")'),false,'non-Git without other sections has no empty card');
 await js('qa.organization.setState({projectSources:{"/projects/podcast":["/projects/podcast","/projects/shared-assets"]}})');await delay(100);
 assert.equal(await js('!!document.querySelector("button[title=Environment]")'),false,'project folders alone do not create an Environment card');
 await mode('git');await click('Open environment panel');
 assert.match(await visible(),/Changes/);assert.doesNotMatch(await visible(),/Project folders|shared-assets/);await snap('git-without-project-folders');
 await click('Open environment panel');
 await js('qa.organization.setState({projectSources:{}})');await delay(100);
 await mode('local-grant');assert.equal(await js('!!document.querySelector("button[title=Environment]")'),false,'an idle grant alone does not show a preview');
 await mode('local-live');await click('Open environment panel');assert.match(await visible(),/Picture in Picture/);assert.doesNotMatch(await visible(),/Local|Changes|Commit or push/);await snap('non-git-extras');
 await mode('loading');assert.match(await visible(),/Checking environment/);assert.doesNotMatch(await visible(),/HEAD|stale/);
 await mode('branch-loading');assert.doesNotMatch(await visible(),/HEAD|stale|feature/);
 assert.equal(await js('[...document.querySelectorAll("button")].find(e=>e.textContent.trim()==="Commit or push").disabled'),true,'unknown branch cannot enable mutations');
 await js('qa.patch({branch:"master"})');await delay(100);assert.match(await visible(),/master/);assert.equal(await js('qa.branchReads'),0);
 await click('Open environment panel');await click('Open environment panel');assert.match(await visible(),/master/);assert.doesNotMatch(await visible(),/HEAD/);assert.equal(await js('qa.branchReads'),0,'reopening does not refetch branch list');
 await js('qa.branchGate=new Promise(r=>{qa.openBranchGate=r});0');
 await click('master');assert.match(await visible(),/Loading branches/);assert.equal(await js('!!document.querySelector("button[title=master]")'),true);
 await js('qa.openBranchGate();qa.branchGate=null');
 await delay(400);assert.equal(await js('!!document.querySelector("button[title=master]")'),true,'candidate list cannot overwrite the current branch');
 win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});await delay(200);
 await mode('detached');assert.match(await visible(),/Detached HEAD/);
 await mode('error');assert.match(await visible(),/Unable to read Git status/);
 await mode('draft');assert.match(await visible(),/Choose a workspace/);assert.doesNotMatch(await visible(),/Copy workspace path/);
 await mode('git');assert.match(await visible(),/feature\\/card/);assert.match(await visible(),/Changes/);await click('Changes');assert.equal(await js('qa.view'),'changes');
 // The Changes row counts the branch against its base, so committing does not
 // empty it, and it opens the panel on the scope it counted.
 assert.equal(await js('qa.scope'),'branch');assert.equal(await row('Changes'),'Changes +120 -30');assert.equal(await js('rowButton("Changes").title'),'Compared with origin/main');
 // Changes is the card's one row for the diff: uncommitted files get no row of their own.
 assert.equal(await js('qa.overview.totalChanges'),2);assert.equal(await row('Uncommitted'),null);assert.doesNotMatch(await visible(),/Uncommitted|2 files/);
 await js('qa.patch({totalChanges:0,insertions:0,deletions:0})');await delay(100);assert.equal(await row('Changes'),'Changes +120 -30','committed work stays counted');
 await js('qa.patch({totalChanges:0,insertions:0,deletions:0,branchChanges:{baseRef:"origin/main",files:0,insertions:0,deletions:0}})');await delay(100);assert.equal(await row('Changes'),'Changes','nothing to count shows no numbers');
 await js('qa.patch({branchChanges:null})');await delay(100);assert.equal(await row('Changes'),'Changes +24 -6','without a base the row counts uncommitted work');
 await click('Changes');assert.equal(await js('qa.scope'),'working-tree');assert.equal(await js('rowButton("Changes").title'),'Uncommitted changes');
 // Untracked files the scan could not count make the added lines a lower bound, and the row says so.
 await js('qa.patch({changesIncomplete:true})');await delay(100);assert.equal(await row('Changes'),'Changes at least +120 -30');assert.equal(await js('rowButton("Changes").title'),'Compared with origin/main. Some untracked files were not counted.');
 await js('qa.patch({changesIncomplete:true,branchChanges:null,insertions:0,deletions:0})');await delay(100);assert.equal(await row('Changes'),'Changes at least +0 -0','an uncounted total is not shown as no changes');
 await js('qa.patch({})');await delay(100);
 assert.match(await visible(),/Commit or push/);assert.doesNotMatch(await visible(),/Copy workspace path|Open repository|Create pull request|Sync/);await snap('git');
 await click('Environment options');assert.match(await visible(),/Copy workspace path/);assert.match(await visible(),/Open repository/);
 await js('document.querySelector("[data-environment-hub-layer]").dispatchEvent(new MouseEvent("mousedown",{bubbles:true}))');
 assert.equal(await js('document.querySelector("button[title=Environment]").getAttribute("aria-expanded")'),'true');
 await click('Copy workspace path');assert.equal(await js('qa.copied'),'/projects/aegis');
 await click('Commit or push');assert.match(await visible(),/Commit all changes/);assert.match(await visible(),/Commit only/);assert.match(await visible(),/Commit and push/);
 await js('document.querySelector("textarea").dispatchEvent(new MouseEvent("mousedown",{bubbles:true}))');
 assert.equal(await js('document.querySelector("button[title=Environment]").getAttribute("aria-expanded")'),'true');
 await click('Cancel');await delay(450);assert.deepEqual(await js('qa.calls'),[]);
 // "Commit all changes" stages with one call, never one per file. A scan that
 // ran out of time after the dialog opened is not a changed repository; a
 // different file count is.
 await js('qa.originalOverview=window.electron.getGitOverview;0');
 await click('Commit or push');await delay(600);
 await js('window.electron.getGitOverview=async()=>({...qa.overview,totalChanges:3});0');
 await click('Commit');await delay(300);assert.deepEqual(await js('qa.calls'),[],'a changed repository is not committed');assert.match(await visible(),/Git state changed/);
 // Lines added to a tracked file are measured by git: they make it a changed
 // repository however the untracked count went, cut by the file cap or by time.
 await js('qa.calls=[];qa.dismissToasts();window.electron.getGitOverview=async()=>({...qa.overview,changesIncomplete:true,insertions:30});0');
 await click('Commit');await delay(300);assert.deepEqual(await js('qa.calls'),[],'a capped untracked count does not hide lines added to a tracked file');
 await js('window.electron.getGitOverview=async()=>({...qa.overview,changesIncomplete:true,untrackedInsertionsUnsettled:true,untrackedInsertions:7,insertions:37});0');
 await click('Commit');await delay(300);assert.deepEqual(await js('qa.calls'),[],'an untracked count out of time does not hide them either');
 await js('window.electron.getGitOverview=async()=>({...qa.overview,changesIncomplete:true,untrackedInsertionsUnsettled:true,untrackedInsertions:7,insertions:qa.overview.insertions+7});0');
 await click('Commit');await delay(300);assert.deepEqual(await js('qa.calls'),['stage-all','commit']);assert.doesNotMatch(await visible(),/Commit all changes/);
 await js('window.electron.getGitOverview=qa.originalOverview;qa.calls=[];qa.dismissToasts();0');await delay(450);
 await click('feature/card');assert.equal(await js('!!document.querySelector("[data-environment-hub-layer]")'),true);
 win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});await delay(200);
 await mode('running');assert.doesNotMatch(await visible(),/active task is running/);
 assert.equal(await js('[...document.querySelectorAll("button")].find(e=>e.textContent.trim()==="Commit or push").disabled'),true);
 assert.match(await js('[...document.querySelectorAll("button")].find(e=>e.textContent.trim()==="Commit or push").title'),/active task is running/);await snap('running');
 await mode('unknown');assert.match(await visible(),/Pull request status unavailable/);assert.doesNotMatch(await visible(),/PR unknown|Create pull request/);await snap('pr-unavailable');
 const refreshBefore=await js('qa.refreshes');await click('Pull request status unavailable');assert.equal(await js('qa.refreshes'),refreshBefore+1);
 await mode('pr-loading');assert.doesNotMatch(await visible(),/Checking pull request|status unavailable|Create pull request/);await snap('silent-pr-check');
 assert.equal(await js('[...document.querySelectorAll("button")].find(e=>e.textContent.trim()==="Commit or push").disabled'),false,'cached changes stay actionable during refresh');
 await click('Open environment panel');await click('Open environment panel');
 assert.equal(await js('[...document.querySelectorAll("button")].find(e=>e.textContent.trim()==="Commit or push").disabled'),false,'reopening during refresh keeps eligibility');
 await click('Commit or push');assert.match(await visible(),/Commit all changes/);await click('Cancel');await delay(450);
 // Cached push eligibility is usable, but fresh validation must reject a changed branch.
 await js('qa.patch({totalChanges:0,aheadCount:2});qa.originalOverview=window.electron.getGitOverview;window.electron.getGitOverview=async()=>({...qa.overview,branch:"changed-externally"});true');await delay(100);
 await click('Commit or push');assert.deepEqual(await js('qa.calls'),[],'stale branch must not reach a Git mutation');
 await js('window.electron.getGitOverview=qa.originalOverview;qa.patch({totalChanges:0,aheadCount:0})');await delay(100);
 assert.equal(await js('[...document.querySelectorAll("button")].find(e=>e.textContent.trim()==="Commit or push").disabled'),true,'clean synchronized branch stays disabled during refresh');
 await js('qa.patch({prStatus:"found",pr:{number:42,title:"Cached PR",state:"open",url:"https://github.com/aegis/desktop/pull/42"}})');await delay(100);
 assert.match(await visible(),/Existing pull request/,'keep known PR visible during background checks');assert.doesNotMatch(await visible(),/Checking pull request/);
 await js('qa.patch({totalChanges:0,aheadCount:0})');await delay(100);assert.match(await visible(),/Create pull request/);
 assert.equal(await js('[...document.querySelectorAll("button")].find(e=>e.textContent.trim()==="Create pull request").disabled'),false,'known published branch retains PR creation eligibility during refresh');
 await mode('pr');assert.match(await visible(),/Existing pull request/);assert.match(await visible(),/Attach/);await snap('discovered-pr');
 await click('Attach');assert.match(await prRows(),/PR #42: .*\(Open\)/);assert.match(await visible(),/Improve environment content/);assert.doesNotMatch(await visible(),/Existing pull request/);await snap('attached-pr');
 await click('Undo');assert.match(await visible(),/Existing pull request/);assert.equal(await js('qa.attached.length'),0);
 await click('Attach');await mode('default');assert.match(await prRows(),/PR #42/,'association survives branch change');
 await mode('local');assert.match(await prRows(),/PR #42/,'association survives switching to a non-Git directory');assert.doesNotMatch(await visible(),/Commit or push/);
 await click('PR #42 options');await click('Remove from task');assert.equal(await js('qa.attached.length'),0);
 await mode('pr');
 await mode('closed');await click('Attach');assert.match(await prRows(),/PR #42: .*\(Closed\)/);
 await click('PR #42 options');await click('Remove from task');
 await mode('merged');await click('Attach');assert.match(await prRows(),/PR #42: .*\(Merged\)/);
 await click('PR #42 options');await click('Remove from task');
 await mode('non-github');assert.doesNotMatch(await visible(),/pull request/);assert.equal(await prRows(),'');
 await mode('default');assert.doesNotMatch(await visible(),/Create pull request/);
 await mode('behind');assert.match(await visible(),/Sync/);assert.match(await visible(),/2 behind/);
 await mode('diverged');assert.match(await visible(),/Branch has diverged/);
 assert.equal(await js('[...document.querySelectorAll("button")].find(e=>e.querySelector("span")?.textContent==="Sync").disabled'),true);
 await mode('worktree');assert.doesNotMatch(await visible(),/Squash-merge|Discard worktree/);
 await click('Worktree');assert.match(await visible(),/Squash-merge into project/);assert.match(await visible(),/Discard worktree/);
 win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});await delay(200);
 // Exercise the combined row against isolated action spies, including the
 // post-push PR transition. No real repository or system clipboard is used.
 await mode('push');assert.match(await visible(),/2 to push/);await click('Commit or push');assert.match(await visible(),/Pushing/);await delay(500);
 assert.deepEqual(await js('qa.calls'),['push']);assert.match(await visible(),/Create pull request/);
 await click('Create pull request');assert.equal(await js('qa.attached.length'),1,'created PR is associated with the task');assert.deepEqual(await js('qa.calls'),['push','pr',['external','https://github.com/aegis/desktop/pull/42']]);
 await mode('publish');await click('Commit or push');await delay(500);assert.equal(await js('qa.calls.filter(c=>c==="push").length'),2);
 await mode('git');await js('qa.setNarrow(true)');await delay(100);
 assert.equal(await js('(()=>{const trigger=document.querySelector("button[title=Environment]");const card=trigger.nextElementSibling;return Math.abs(card.getBoundingClientRect().right-trigger.getBoundingClientRect().right)<1&&card.getBoundingClientRect().left>=0})()'),true);
 await snap('git-narrow');
 await js('document.documentElement.removeAttribute("style");document.documentElement.classList.add("dark")');await delay(150);await snap('git-dark');
 await js('document.querySelector("#outside").dispatchEvent(new MouseEvent("mousedown",{bubbles:true}))');assert.equal(await js('document.querySelector("button[title=Environment]").getAttribute("aria-expanded")'),'false');
 await click('Open environment panel');await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');assert.equal(await js('document.querySelector("button[title=Environment]").getAttribute("aria-expanded")'),'false');
 // Delayed replies from a previous directory must not appear in a new one.
 await js('qa.pending=[];window.electron.getGitOverview=cwd=>new Promise((resolve,reject)=>qa.pending.push({cwd,resolve,reject}));qa.setProbe(true)');await delay(100);
 assert.equal(await js('qa.probe.overview.branch'),null);
 await js('qa.pending[0].resolve({...qa.overview,branch:"branch-a"})');await delay(100);assert.equal(await js('qa.probe.overview.branch'),'branch-a');
 await js('void qa.probe.refresh()');await delay(50);
 await js('qa.setProbeCwd("/repo/b")');await delay(100);assert.equal(await js('qa.probe.overview.branch'),null);
 await js('qa.pending[1].resolve({...qa.overview,branch:"stale-a"})');await delay(100);assert.equal(await js('qa.probe.overview.branch'),null);
 await js('qa.pending[2].resolve({...qa.overview,branch:"branch-b"})');await delay(100);assert.equal(await js('qa.probe.overview.branch'),'branch-b');
 // Session identity must not reset Git data, and shared panes deduplicate checks.
 assert.equal(await js('qa.pending.length'),3,'two panes share each automatic request');
 await js('qa.setProbeContext("session-b");window.dispatchEvent(new Event("focus"))');await delay(100);
 assert.equal(await js('qa.probe.overview.branch'),'branch-b');
 assert.equal(await js('qa.probe.loading'),false);
 assert.equal(await js('qa.probe.getSnapshot().contextKey'),'session-b');
 assert.equal(await js('qa.pending.length'),3,'fresh tab switches and focus reuse cache');
 await js('qa.setProbeCwd("/repo/a")');await delay(100);
 assert.equal(await js('qa.probe.overview.branch'),'stale-a','returning to a directory restores its latest result');
 assert.equal(await js('qa.probe.loading'),false);
 assert.equal(await js('qa.pending.length'),3);
 await js('qa.setProbe(false)');await delay(50);
 await js('qa.setProbe(true)');await delay(100);
 assert.equal(await js('qa.probe.overview.branch'),'stale-a','cache survives component remount');
 assert.equal(await js('qa.pending.length'),3);
 // Expiration revalidates in the background without losing the branch or flashing loading.
 await js('qa.realNow=Date.now;Date.now=()=>qa.realNow()+61000;window.dispatchEvent(new Event("focus"))');await delay(100);
 assert.equal(await js('qa.pending.length'),4);
 assert.equal(await js('qa.probe.loading'),false);
 assert.equal(await js('qa.probe.overview.branch'),'stale-a');
 await js('window.dispatchEvent(new Event("focus"));void qa.probe.refresh({force:false})');await delay(50);
 assert.equal(await js('qa.pending.length'),4,'automatic revalidations share the pending request');
 await js('qa.pending[3].resolve({...qa.overview,branch:"updated-a"})');await delay(100);
 assert.equal(await js('qa.probe.overview.branch'),'updated-a');
 assert.equal(await js('qa.secondProbe.overview.branch'),'updated-a','all panes receive refreshed data');
 // Explicit post-mutation refresh supersedes an older request.
 await js('void qa.probe.refresh()');await delay(50);
 await js('void qa.probe.refresh()');await delay(50);
 await js('qa.pending[5].resolve({...qa.overview,branch:"after-mutation"})');await delay(50);
 await js('qa.pending[4].resolve({...qa.overview,branch:"before-mutation"})');await delay(100);
 assert.equal(await js('qa.probe.overview.branch'),'after-mutation');
 const updatedAt=await js('qa.probe.lastUpdatedAt');
 await js('void qa.probe.refresh()');await delay(50);
 await js('qa.pending[6].reject(new Error("temporary failure"))');await delay(100);
 assert.equal(await js('qa.probe.overview.branch'),'after-mutation','background failure preserves usable content');
 assert.equal(await js('qa.probe.lastUpdatedAt'),updatedAt);
 // Non-Git directories are cached too; distinct worktrees start without another branch.
 await js('qa.setProbeCwd("/repo/worktree")');await delay(100);
 assert.equal(await js('qa.probe.overview.branch'),null);
 assert.equal(await js('qa.probe.loading'),true);
 await js('qa.pending[7].resolve({...qa.overview,ok:false,hasRepo:false,repoRoot:null,branch:null,error:"not-a-repo"})');await delay(100);
 assert.equal(await js('qa.probe.loading'),false);
 await js('qa.setProbeContext("non-git-session");window.dispatchEvent(new Event("focus"))');await delay(100);
 assert.equal(await js('qa.pending.length'),8);
 assert.equal(await js('qa.probe.overview.error'),'not-a-repo');
 // An untracked count cut short by time can move between two scans; that alone is not a changed repository.
 const scanned=async(index,patch)=>{await js('void qa.probe.refresh()');await delay(50);await js('qa.pending['+index+'].resolve({...qa.overview,...'+JSON.stringify(patch)+'})');await delay(100);return js('qa.probe.getSnapshot().signature')};
 const outOfTime=untracked=>({insertions:5+untracked,untrackedInsertions:untracked,untrackedInsertionsUnsettled:true,changesIncomplete:true});
 const unsettled=await scanned(8,outOfTime(10));
 assert.equal(await scanned(9,outOfTime(25)),unsettled);assert.equal(await js('qa.probe.overview.insertions'),30);
 assert.notEqual(await scanned(10,{...outOfTime(25),deletions:99}),unsettled,'everything else still counts');
 assert.notEqual(await scanned(11,{...outOfTime(25),insertions:31}),unsettled,'lines added to tracked files always count');
 const exact=await scanned(12,{insertions:15,untrackedInsertions:10});const grown=await scanned(13,{insertions:30,untrackedInsertions:25});assert.notEqual(grown,exact,'complete totals are compared in full');
 // Cut by the file cap, the count leaves the same files out every time, so it is compared like a complete one.
 assert.notEqual(await scanned(14,{insertions:30,untrackedInsertions:25,changesIncomplete:true}),await scanned(15,{insertions:15,untrackedInsertions:10,changesIncomplete:true}));
 // One scan that finished and one that ran out of time: still the same repository, unless something else moved.
 const matches=(a,b)=>js('qa.signaturesMatch('+JSON.stringify(a)+','+JSON.stringify(b)+')');
 assert.equal(await matches(exact,unsettled),true);assert.equal(await matches(unsettled,grown),true);assert.equal(await matches(exact,grown),false);
 assert.equal(await matches(exact,await scanned(16,{...outOfTime(10),deletions:99})),false);
 assert.equal(await matches(exact,await scanned(17,{...outOfTime(10),insertions:16})),false,'a tracked file that grew is a change even next to a count out of time');
 await js('Date.now=qa.realNow;qa.setProbe(false)');await delay(50);
 // A delayed association response from another task must never flash here.
 await click('Open environment panel');
 await js('qa.pendingPr=[];window.electron.listSessionPullRequests=id=>new Promise(resolve=>qa.pendingPr.push({id,resolve}));qa.listeners.forEach(fn=>fn("fixture"))');await delay(50);
 await js('qa.setSessionId("second-task")');await delay(100);
 assert.doesNotMatch(await prRows(),/PR #42/);
 await js('qa.pendingPr[0].resolve([{...qa.attached[0],number:999,lookupStatus:"found"}])');await delay(100);
 assert.doesNotMatch(await prRows(),/PR #999/,'ignore delayed results from previous task');
 await js('qa.pendingPr[1].resolve([])');await delay(100);
 await js('qa.pendingPr[2].resolve([])');await delay(100);
 // Real layout component: actual pane width, persistent pin, and session overlays.
 win.setContentSize(1800,800);await js('qa.dismissToasts()');await delay(250);
 await js('window.electron.listSessionPullRequests=async()=>[];qa.setMode("git");qa.setLayoutWidth(1536)');await delay(400);
 const panel=()=>js('document.querySelector("[data-environment-panel]")?.dataset.environmentPanel||null');
 const layoutMode=()=>js('document.querySelector(".environment-chat-surface").dataset.environmentMode');
 assert.equal(await panel(),'pinned');assert.equal(await layoutMode(),'gutter');
 const geometry=()=>js('(()=>{const s=document.querySelector(".environment-chat-surface"),p=s.querySelector("[data-environment-panel]"),m=s.querySelector(".message-container"),c=s.querySelector(".aegis-chat-composer > div");const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,clientWidth:e.clientWidth,top:r.top,bottom:r.bottom}};return {s:rect(s),p:rect(p),m:rect(m),c:rect(c),scroll:rect(s.querySelector("[data-chat-scroll-container]"))}})()');
 let g=await geometry();assert(Math.abs(g.scroll.right-g.s.right)<1,'gutter scrollbar sits at pane edge');assert.equal(g.m.width,736);assert(Math.abs((g.m.left+g.m.right)/2-(g.scroll.left+g.scroll.clientWidth/2))<1);assert(g.m.right<g.p.left);assert(g.c.right<g.p.left);
 await snap('pinned-gutter');
 await js('document.querySelector(".message-container").dispatchEvent(new MouseEvent("mousedown",{bubbles:true}));document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');assert.equal(await panel(),'pinned');
 await js('qa.setLayoutWidth(1535)');await delay(350);assert.equal(await layoutMode(),'shift');
 await js('qa.setLayoutWidth(1096)');await delay(400);assert.equal(await layoutMode(),'shift');g=await geometry();assert(Math.abs(g.scroll.right-g.s.right)<1,'shift scrollbar sits beyond the Environment card at the pane edge');assert(g.m.right<=g.p.left);assert(g.c.right<=g.p.left);assert(g.p.bottom<=g.s.bottom);await snap('pinned-shift');
 const pinnedTop=g.p.top;
 await js('document.querySelector("[data-chat-scroll-container]").scrollTop=400');await delay(80);
 assert.equal(await js('document.querySelector("[data-chat-scroll-container]").scrollTop'),400,'transcript actually scrolls');
 assert.equal((await geometry()).p.top,pinnedTop,'scrolling messages leaves Environment fixed');
 await click('Open environment panel');assert.equal(await panel(),null);assert.equal(await js('qa.pinWrites.length'),0,'closing writes no preference');
 assert.equal(await js('"dockedClosedBySession" in qa.panelStore.persist.getOptions().partialize(qa.panelStore.getState())'),false,'docked close is not persisted');
 await js('qa.patch({totalChanges:10})');await delay(200);assert.equal(await panel(),null,'Git updates respect explicit close');
 await js('qa.setSessionId("third-task");qa.setLayoutWidth(1600)');await delay(350);assert.equal(await panel(),'pinned','other sessions still start expanded');
 await js('qa.setSessionId("second-task")');await delay(200);assert.equal(await panel(),null,'closing only applies to that session');
 await js('qa.setMounted(false)');await delay(100);await js('qa.setMounted(true)');await delay(200);assert.equal(await panel(),null,'remount keeps the session closed');
 await click('Open environment panel');assert.equal(await panel(),'pinned');
 await js('qa.setSessionId("third-task")');await delay(200);assert.equal(await panel(),'pinned');
 await js('qa.setSessionId(null)');await delay(200);assert.equal(await panel(),null,'no session docks nothing');
 await click('Open environment panel');assert.equal(await panel(),null,'toggle without a session stays closed');
 await js('qa.setSessionId("third-task")');await delay(200);assert.equal(await panel(),'pinned');
 await js('qa.setLayoutWidth(1095)');await delay(350);assert.equal(await panel(),null);assert.equal(await layoutMode(),'overlay');g=await geometry();assert(Math.abs(g.scroll.right-g.s.right)<1,'overlay scrollbar also stays at pane edge');
 const writes=await js('qa.pinWrites.length');await click('Open environment panel');assert.equal(await panel(),'overlay');await snap('narrow-overlay');
 // Real navigation starts with a pointer event outside the chat surface.
 await js('document.querySelector("aside").dispatchEvent(new MouseEvent("mousedown",{bubbles:true}));qa.setSessionId("overlay-other")');await delay(150);
 assert.equal(await panel(),null,'another session starts collapsed in a narrow pane');
 await js('qa.setSessionId("third-task")');await delay(150);assert.equal(await panel(),'overlay','returning restores the expanded session');
 await js('qa.setMounted(false)');await delay(100);await js('qa.setMounted(true)');await delay(150);assert.equal(await panel(),'overlay','navigation remount retains expansion');
 await js('qa.setLayoutWidth(1600)');await delay(350);assert.equal(await panel(),'pinned');
 await js('qa.setLayoutWidth(1095)');await delay(350);assert.equal(await panel(),'overlay','resizing does not erase explicit expansion');
 await js('document.querySelector(".message-container").dispatchEvent(new MouseEvent("mousedown",{bubbles:true}))');assert.equal(await panel(),null);
 await js('qa.setSessionId("overlay-other")');await delay(100);await js('qa.setSessionId("third-task")');await delay(100);assert.equal(await panel(),null,'explicit dismissal also survives navigation');
 await click('Open environment panel');await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');assert.equal(await panel(),null);assert.equal(await js('qa.pinWrites.length'),writes);
 await js('qa.setLayoutWidth(1600)');await delay(350);assert.equal(await panel(),'pinned');
 await js('qa.setActivePane(1)');await delay(350);assert.equal(await panel(),null,'600px split pane uses overlay despite wide window');
 await js('qa.setActivePane(0)');await delay(350);assert.equal(await panel(),'pinned');
 await mode('local');assert.equal(await panel(),null);assert.equal(await layoutMode(),'overlay','no content reserves no space');
 await js('qa.setSources([{id:"reference",name:"reference.png",path:"/tmp/reference.png",kind:"image",mimeType:"image/png",size:12}])');await delay(350);
 assert.equal(await panel(),'pinned','attachments alone reserve the pinned Sources card');assert.equal(await layoutMode(),'gutter');
 assert.match(await visible(),/Sources/);await click('reference.png');assert.equal(await js('qa.sourcePath'),'/tmp/reference.png');assert.equal(await panel(),'pinned','opening a source retains the pinned card');
 await click('View all (1)');assert.equal(await js('qa.sourcePath'),null);
 await js('qa.setSources([])');await delay(350);assert.equal(await panel(),null);assert.equal(await layoutMode(),'overlay');
 await mode('git');assert.equal(await panel(),'pinned');
 await js('document.querySelector("main").style.height="160px"');await delay(100);g=await geometry();assert(g.p.bottom<=g.s.bottom,'short pane constrains card height');assert(await js('(()=>{const e=document.querySelector("[data-environment-panel] > div");return e.scrollHeight>e.clientHeight})()'),'short card scrolls internally');
 await js('document.querySelector("main").style.height="100vh"');
 await js('qa.preferences.setState({reduceMotion:"on"})');await delay(100);
 assert.equal(await js('getComputedStyle(document.querySelector("[data-chat-scroll-container]")).transitionDuration'),'0s');
 assert.equal(await js('getComputedStyle(document.querySelector("[data-environment-panel]")).animationName'),'none');
 // The main bot's conversation has no Environment button and no card, wide or narrow.
 const headerState=()=>js('(()=>{const h=document.querySelector("header");return {children:h.children.length,reachable:h.querySelectorAll("button,a,[tabindex],[title]").length}})()');
 assert.deepEqual(await headerState(),{children:2,reachable:1});
 await js('qa.app.setState({mainBotSessionId:"third-task"})');await delay(350);
 assert.deepEqual(await headerState(),{children:1,reachable:0},'the main bot header holds no button, wrapper or tooltip');
 assert.equal(await panel(),null);assert.equal(await layoutMode(),'overlay','the main bot reserves no card space');await snap('main-bot-wide');
 await js('qa.panelStore.getState().setOverlayOpen("third-task",true);qa.panelStore.getState().setDockedOpen("third-task",true)');await delay(200);
 assert.equal(await panel(),null,'a saved open card stays closed for the main bot');
 await js('qa.setLayoutWidth(1095)');await delay(350);assert.deepEqual(await headerState(),{children:1,reachable:0});assert.equal(await panel(),null,'a narrow pane shows none either');await snap('main-bot-narrow');
 await js('qa.setSessionId("second-task")');await delay(200);assert.deepEqual(await headerState(),{children:2,reachable:1},'other conversations keep the button');
 await js('qa.setSessionId("third-task");qa.app.setState({mainBotSessionId:null});qa.panelStore.getState().setOverlayOpen("third-task",false);qa.setLayoutWidth(1600)');await delay(350);assert.equal(await panel(),'pinned','and it is back once the conversation is not the main bot');
 // Clicking Changes again asks for the branch as it is now, not the patch
 // fetched for the first click.
 await js('qa.patchText=qa.patches.before;qa.setDiffProbe(true)');await delay(200);
 await js('qa.selectDiff("branch")');await delay(200);assert.equal(await js('qa.diff.summary.addedLines'),1);
 // The Branch diff names the ref it is compared with; other scopes have none.
 assert.equal(await js('qa.diff.baseRef'),'origin/main');
 await js('qa.selectDiff("working-tree")');assert.equal(await js('qa.diff.baseRef'),null,'another scope does not keep the branch base');await delay(200);assert.equal(await js('qa.diff.baseRef'),null);
 await js('qa.selectDiff("branch")');await delay(200);assert.equal(await js('qa.diff.baseRef'),'origin/main');
 await js('qa.selectPanelDiff("branch");qa.setDiffPanel(true)');await delay(300);
 assert.deepEqual(await js('qa.panelSource()'),{text:'Branch vs origin/main',title:'Compared with origin/main'});
 await js('qa.selectPanelDiff("working-tree")');await delay(300);assert.deepEqual(await js('qa.panelSource()'),{text:'Uncommitted',title:null});
 await js('qa.setDiffPanel(false)');
 const patchReads=await js('qa.patchReads');await delay(200);assert.equal(await js('qa.patchReads'),patchReads,'an unchanged selection is not fetched again');
 await js('qa.patchText=qa.patches.after;qa.selectDiff("branch")');await delay(200);
 assert.equal(await js('qa.patchReads'),patchReads+1,'the same scope chosen again is fetched again');assert.equal(await js('qa.diff.summary.addedLines'),2);
 assert.deepEqual(errors,[]);
 console.log('environment-summary: initial and cached branch, detached HEAD, non-Git sections, stale replies, combined commit/push, publish, PR states and creation, sync, worktree menu, clipboard menu, portals, running guards, anchor, dismissal, responsive layout and per-session open state passed');app.exit(0);
 }catch(e){console.error(e);console.error(errors);console.error(await visible());await snap('failure');app.exit(1)}
});
`;
let server;
try {
 await writeFile(path.join(tmp,'index.html'),'<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="./harness.tsx"></script></body></html>');
 await writeFile(path.join(tmp,'harness.tsx'),harness);
 await writeFile(path.join(tmp,'main.cjs'),main);
 server=await createServer({root,configFile:path.join(root,'vite.config.ts'),server:{host:'127.0.0.1',port:0,strictPort:false}});await server.listen();
 const url=new URL(path.relative(root,tmp)+'/index.html',server.resolvedUrls.local[0]).href;
 await new Promise((resolve,reject)=>{
  const env={...process.env,QA_URL:url,BUBBLE_HOME:path.join(tmp,"agent-home")};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(path.join(root,'node_modules/.bin/electron'),[path.join(tmp,'main.cjs')],{cwd:root,env,stdio:'inherit'});
  const timeout=setTimeout(()=>{child.kill();reject(new Error('Environment test timed out'));},60000);
  child.on('error',reject);child.on('exit',code=>{clearTimeout(timeout);code===0?resolve():reject(new Error('Electron exited '+code))});
 });
} finally {await server?.close();await rm(tmp,{recursive:true,force:true});}
