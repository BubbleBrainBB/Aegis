// What is typed and not sent belongs to its conversation: the real workspace
// pane (rebound from one session to the next without remounting) and the New
// Task page, driven with real input, undo and redo.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';

const root = process.cwd();
await mkdir(path.join(root, '.aegis-design-qa'), { recursive: true });
const tmp = await mkdtemp(path.join(root, '.aegis-design-qa/composer-drafts-'));
const harness = String.raw`
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {Tooltip} from '@base-ui-components/react/tooltip';
import {Toaster} from 'sonner';
import '/src/ui/index.css';
const Alpha='/projects/Alpha';
localStorage.setItem('cowork.preferredProvider','deepseek');
localStorage.setItem('cowork.preferredDeepseekModel','deepseek-flash');
const FILES=[
 {id:'att-a',path:'/tmp/aegis-attachments/notes.txt',name:'notes.txt',size:2190,mimeType:'text/plain',kind:'file'},
 {id:'att-b',path:'/tmp/aegis-attachments/plan.txt',name:'plan.txt',size:812,mimeType:'text/plain',kind:'file'},
];
const qa={calls:[],log:[],hold:false,held:[]};window.qa=qa;
const model=async()=>({defaultModel:null,options:[],availableModels:[]});
const own={
 rendererState:localStorage,onServerEvent:()=>()=>{},
 getRecentCwds:async()=>[Alpha],selectDirectory:async()=>null,
 getSessionUserPrompts:async()=>[],sendClientEvent:e=>{qa.calls.push(e);},
 getGitBranches:async()=>({ok:true,entries:[{name:'main',current:true,remote:false}]}),
 getProjectGitSummary:async()=>({isGitRepository:true}),getProjectTree:async()=>null,
 getAgentRuntimeDirectory:async()=>({checkedAt:Date.now(),entries:[]}),
 getSessionGoal:async id=>({sessionId:id,supported:false,goal:null,revision:0}),onSessionGoalChanged:()=>()=>{},
 getDevinThoughtLevels:async()=>({model:null,levels:[],defaultLevel:null}),
 getMinimaxThinkingEfforts:async()=>({model:null,levels:[],defaultLevel:null}),
 getAntigravityThoughtLevels:async()=>({model:null,levels:[],defaultLevel:null}),
 getDeepseekModelConfig:async()=>({defaultModel:'deepseek-flash',options:['deepseek-flash'],availableModels:[{id:'deepseek-flash',name:'DeepSeek V4.1 Flash',reasoningEfforts:['none','high','max']}]}),
 readAttachmentPreview:async()=>null,readComposerDocumentThumbnail:async()=>null,getClipboardFilePaths:()=>[],
 chooseAttachments:async()=>({attachments:FILES,errors:[]}),
 // A file a message mentions is read before the message goes out: held while qa.hold is set.
 readProjectFilePreview:()=>new Promise(resolve=>{const done=()=>resolve({kind:'text',content:'notes',truncated:false});if(qa.hold)qa.held.push(done);else done();}),
};
for(const p of ['Claude','Codex','Kimi','Grok','Opencode','Pi','Bubble','Qoder','Devin','Mimo','Minimax','Antigravity'])own['get'+p+'ModelConfig']=model;
// Every other bridge call answers with an empty list, so the real components load.
const blank=()=>new Proxy([],{get:(t,k)=>(k in t?t[k]:undefined)});
const thenable=()=>{const f=()=>thenable();f.then=r=>Promise.resolve(blank()).then(r);f.catch=()=>f;f.finally=()=>f;return f;};
const bridge=p=>new Proxy(function(){},{get(_t,k){if(typeof k==='symbol'||k==='then')return undefined;if(!p&&k in own)return own[k];return bridge(p+'.'+String(k));},apply(){return thenable();}});
window.electron=bridge('');
const {useAppStore}=await import('/src/ui/store/useAppStore.ts');
const {useBotStore}=await import('/src/ui/store/useBotStore.ts');
const {NewSessionView}=await import('/src/ui/components/NewSessionView.tsx');
const {WorkspaceHost}=await import('/src/ui/components/WorkspaceHost.tsx');
const a=useAppStore.getState();a.setProjectCwd(Alpha);
// A and B are two tasks of one bot on one agent; C is a task on another agent.
const ID={A:'11111111-aaaa-4aaa-8aaa-000000000001',B:'11111111-aaaa-4aaa-8aaa-000000000002',C:'11111111-aaaa-4aaa-8aaa-000000000003',
 MAIN:'22222222-bbbb-4bbb-8bbb-000000000001',BOB:'33333333-cccc-4ccc-8ccc-000000000001',HANO:'33333333-cccc-4ccc-8ccc-000000000002'};
const now=Date.now();
const row=(id,title,provider)=>({id,title,status:'idle',cwd:Alpha,provider,model:provider==='deepseek'?'deepseek-flash':null,createdAt:now,updatedAt:now});
a.handleServerEvent({type:'session.list',payload:{sessions:[row(ID.A,'Fix the export file names','deepseek'),row(ID.B,'Add a retry to the upload','deepseek'),row(ID.C,'Write the release notes','claude'),row(ID.MAIN,'Aegis','deepseek'),row(ID.BOB,'Bob','deepseek'),row(ID.HANO,'Hano','deepseek')]}});
useAppStore.setState(s=>{const sessions={...s.sessions};
 for(const [id,text] of [[ID.A,'Rename the exported files.'],[ID.B,'Retry a failed upload.'],[ID.C,'Draft the notes.'],[ID.MAIN,'What is everyone working on?'],[ID.BOB,'You are Bob.'],[ID.HANO,'You are Hano.']])sessions[id]={...sessions[id],hydrated:true,messages:[{type:'user_prompt',prompt:text}]};
 return {sessions,mainBotSessionId:ID.MAIN,showNewSession:false};});
const bot=(id,sessionId,name,avatarShape,avatarColor)=>({id,sessionId,name,role:'Developer',instructions:'',avatarShape,avatarColor,folder:'/bots/'+id,defaultModel:null,defaultEffort:null,createdAt:now,updatedAt:now});
useBotStore.setState({loaded:true,bots:[bot('bob',ID.BOB,'Bob','cat','teal'),bot('hano',ID.HANO,'Hano','ghost','berry')],tasks:[{botId:'bob',sessionId:ID.A},{botId:'bob',sessionId:ID.B}]});
a.setActiveSession(ID.A);
function Harness(){
 const showNew=useAppStore(s=>s.showNewSession);const key=useAppStore(s=>s.newSessionKey);
 // The same choice App.tsx makes: the New Task page, or the workspace's panes.
 return <Tooltip.Provider><div style={{height:'100vh',display:'flex',flexDirection:'column',background:'var(--bg-primary)',color:'var(--text-primary)'}}>
  <div style={{flex:1,minHeight:0,display:'flex',flexDirection:'column',position:'relative'}}>{showNew?<NewSessionView key={key}/>:<WorkspaceHost codexModelConfig={{}}/>}</div>
  <Toaster/></div></Tooltip.Provider>;
}
// StrictMode as in src/ui/main.tsx.
createRoot(document.getElementById('root')).render(<StrictMode><Harness/></StrictMode>);
const zone=()=>document.querySelector('[data-composer-drop-zone]');
const editor=()=>document.querySelector('[data-composer-drop-zone] [contenteditable="true"]');
qa.on=()=>{const s=useAppStore.getState();return s.showNewSession?'NEW':(Object.entries(ID).find(([,v])=>v===s.activeSessionId)||['?'])[0];};
// A file mention is drawn as a chip, which puts line breaks into innerText.
qa.text=()=>{const e=editor();return e?e.innerText.replace(/[\u200b\n]/g,''):null;};
qa.files=()=>{const z=zone();return z?z.querySelectorAll('[aria-label^="Remove"]').length:0;};
qa.state=()=>({on:qa.on(),text:qa.text(),files:qa.files(),focused:!!editor()&&document.activeElement===editor()});
// Every distinct pairing of conversation and composer text that was drawn, so a one-frame leak is seen.
qa.record=()=>{qa.log=[];qa.stop&&qa.stop();const note=()=>{const t=qa.on()+'|'+qa.text();if(qa.log[qa.log.length-1]!==t)qa.log.push(t);};note();
 const m=new MutationObserver(note);m.observe(document.getElementById('root'),{subtree:true,childList:true,characterData:true});
 let on=true;const tick=()=>{if(!on)return;note();requestAnimationFrame(tick);};requestAnimationFrame(tick);qa.stop=()=>{on=false;m.disconnect();};};
qa.go=name=>{const s=useAppStore.getState();if(name==='NEW')s.setShowNewSession(true);else{s.setActiveSession(ID[name]);s.setShowNewSession(false);}};
qa.focus=()=>{const e=editor();e.focus();const r=document.createRange();r.selectNodeContents(e);r.collapse(false);const sel=getSelection();sel.removeAllRanges();sel.addRange(r);};
qa.selectAll=()=>{const e=editor();e.focus();const r=document.createRange();r.selectNodeContents(e);const sel=getSelection();sel.removeAllRanges();sel.addRange(r);};
qa.plus=()=>document.querySelector('[aria-label="Add files or photos"]').click();
qa.send=()=>Array.from(document.querySelectorAll('button')).find(b=>(b.getAttribute('aria-label')||b.title)==='Send').click();
qa.sent=()=>qa.calls.filter(c=>c&&c.type==='session.continue').map(c=>({to:(Object.entries(ID).find(([,v])=>v===c.payload.sessionId)||['?'])[0],prompt:c.payload.prompt,files:(c.payload.attachments||[]).length}));
qa.release=()=>{qa.hold=false;for(const done of qa.held.splice(0))done();};
qa.ready=true;
`;
const main = String.raw`
const {app,BrowserWindow}=require('electron');
// CI runners have Reduce Motion on; tests expect the default motion preference.
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
const assert=require('node:assert/strict');
const path=require('node:path');
app.setPath('userData',path.join(__dirname,'profile'));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({width:1100,height:700,show:true,webPreferences:{backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error'){errors.push(e.message);console.error(e.message);}});
 const js=code=>win.webContents.executeJavaScript('(()=>{try{return ('+code+')}catch(e){throw new Error(e.message+' + JSON.stringify(' in: '+code) + ')}})()',true);
 const until=async(code,label,tries=100)=>{for(let i=0;i<tries;i++){if(await js(code))return;await delay(100);}throw Error('Timed out: '+label+' '+JSON.stringify(await js('qa.state()')));};
 const state=()=>js('qa.state()');
 // Real text input into whatever has the keyboard, as typing does (it lands on the undo stack).
 const type=async text=>{await win.webContents.insertText(text);await delay(150);};
 const go=async name=>{await js('qa.go('+JSON.stringify(name)+')');await until('qa.on()==='+JSON.stringify(name)+'&&qa.text()!==null',name+' on screen');await delay(150);};
 const shows=async(name,text,label)=>{await until('qa.on()==='+JSON.stringify(name)+'&&qa.text()==='+JSON.stringify(text),label+' (wanted '+JSON.stringify(text)+')');};
 // What Edit > Undo and Redo (Cmd+Z, Shift+Cmd+Z) do in the app: the menu roles call these.
 const undo=async()=>{win.webContents.undo();await delay(150);};
 const redo=async()=>{win.webContents.redo();await delay(150);};
 const chord=process.platform==='darwin'?'meta':'control';
 const keyUndo=async()=>{win.webContents.sendInputEvent({type:'keyDown',keyCode:'z',modifiers:[chord]});win.webContents.sendInputEvent({type:'keyUp',keyCode:'z',modifiers:[chord]});await delay(150);};
 try{
  await win.loadURL(process.env.QA_URL);
  // The first load may build the app from a cold cache: a slow runner needs well over ten seconds.
  await until('!!window.qa&&qa.ready&&qa.text()!==null','composer',600);
  await delay(300);

  // Two tasks of one bot, on one agent: A -> B -> A.
  await js('qa.focus()');await type('draft for task A');await shows('A','draft for task A','A holds what was typed');
  await js('qa.record()');
  await go('B');await shows('B','','B opens blank');
  assert.equal((await state()).focused,true,'the keyboard stays in the composer across the switch');
  await type('words for B');await shows('B','words for B','typing right after the switch lands in B');
  await go('A');await shows('A','draft for task A','A is back with its own draft');
  await go('B');await shows('B','words for B','B is back with its own draft');
  const own={A:['','draft for task A'],B:['','words for B']};
  const seen=await js('(qa.stop(),qa.log)');
  const wrong=seen.filter(entry=>{const [on,text]=entry.split('|');return text!=='null'&&!(own[on]||[]).some(t=>t.startsWith(text));});
  assert.deepEqual(wrong,[],'no frame shows one task\'s text under the other: '+JSON.stringify(seen));

  // The main bot, a named bot's own conversation, another bot's, and that bot's tasks.
  await go('MAIN');await shows('MAIN','','the main bot opens blank');
  await type('ask Aegis something');
  await go('BOB');await shows('BOB','','a named bot opens blank');
  await type('note for Bob himself');
  await go('HANO');await shows('HANO','','another bot opens blank');
  await go('A');await shows('A','draft for task A','the bot\'s task keeps its own, not the bot conversation\'s');
  await go('MAIN');await shows('MAIN','ask Aegis something','the main bot is back with its draft');
  await go('BOB');await shows('BOB','note for Bob himself','the named bot is back with its draft');

  // Attachments go with their draft.
  await go('C');await shows('C','','a task on another agent opens blank');
  await type('notes with files');await js('qa.plus()');await until('qa.files()===2','two files attached');
  await go('HANO');await shows('HANO','','no text comes along');assert.equal((await state()).files,0,'no file comes along');
  await go('C');await shows('C','notes with files','C has its text back');await until('qa.files()===2','C has its files back');

  // The New Task page has no task behind it yet and keeps its own.
  await go('NEW');await shows('NEW','','New Task opens blank');
  await js('qa.focus()');await type('a brand new task');
  await go('B');await shows('B','words for B','B is unchanged by the New Task page');
  await go('NEW');await shows('NEW','a brand new task','New Task is back with what was typed');

  // Quick switching ends on the right conversation with the right draft.
  await js('(async()=>{for(const n of ["A","B","MAIN","BOB","A","C","B","A","MAIN","B"]){qa.go(n);await new Promise(r=>requestAnimationFrame(r));}})()');
  await shows('B','words for B','quick switching lands on B with B\'s draft');

  // Undo and redo never bring another conversation's text across.
  // 1. Text deleted in A does not come back in another conversation.
  await go('A');await js('qa.selectAll()');win.webContents.delete();await shows('A','','A was cleared by hand');
  await go('HANO');assert.equal((await state()).focused,true,'the composer has the keyboard after the switch');
  for(let i=0;i<3;i++){await undo();assert.deepEqual([(await state()).on,(await state()).text],['HANO',''],'undo '+(i+1)+' in Hano does not restore what was deleted in A');}
  await keyUndo();assert.equal((await state()).text,'','the undo key chord does not either');
  await redo();assert.equal((await state()).text,'','nor does redo');
  // 2. Text typed in B is not undone, or redone, from another conversation.
  await go('B');await type(' and more');await shows('B','words for B and more','B takes more words');
  await go('MAIN');
  await undo();await undo();await shows('MAIN','ask Aegis something','undo in the main bot leaves its own draft');
  await redo();await shows('MAIN','ask Aegis something','redo too');
  await go('B');await shows('B','words for B and more','B still has every word after undo elsewhere');
  await go('A');await shows('A','','A stays as it was left');
  // 3. Undo still works inside one conversation.
  await type('abc');await shows('A','abc','A takes new words');
  await undo();await until('qa.text()!=="abc"&&"abc".startsWith(qa.text())','undo in A takes back what was just typed there');
  await js('qa.selectAll()');win.webContents.delete();await shows('A','','A cleared again');

  // A send clears only its own conversation's draft.
  await type('send this from A');await shows('A','send this from A','A holds a message');
  await js('(qa.calls.length=0,qa.send())');await until('qa.sent().length===1','A sent');
  assert.deepEqual(await js('qa.sent()'),[{to:'A',prompt:'send this from A',files:0}]);
  await shows('A','','A is empty after its send');
  await go('B');await shows('B','words for B and more','B keeps its draft after A\'s send');
  await go('C');await shows('C','notes with files','C keeps its draft too');assert.equal((await state()).files,2);
  await go('A');await shows('A','','the sent message does not come back');

  // A send that finishes after the pane moved on does not clear what is on screen there.
  await type('review @notes.txt now');await shows('A','review @notes.txt now','A holds a message that reads a file first');
  await js('(qa.calls.length=0,qa.hold=true,qa.send())');await until('qa.held.length===1','the send waits on the file');
  await go('HANO');await shows('HANO','','Hano opens blank while A\'s send is on its way');
  await type('typed in Hano meanwhile');
  await js('qa.release()');await until('qa.sent().length===1','A\'s message went out');
  assert.deepEqual(await js('qa.sent()'),[{to:'A',prompt:'review @notes.txt now',files:0}],'it went to A, once');
  await delay(300);await shows('HANO','typed in Hano meanwhile','Hano keeps what was typed there');
  await go('A');await shows('A','','A is empty: its message was sent');
  await go('HANO');await shows('HANO','typed in Hano meanwhile','and Hano still has its own');

  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true}));app.exit(0);
 }catch(error){console.error(error);app.exit(1);}
});
`;
let server;
try {
  await writeFile(path.join(tmp, 'index.html'), '<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="./harness.tsx"></script></body></html>');
  await writeFile(path.join(tmp, 'harness.tsx'), harness);
  await writeFile(path.join(tmp, 'main.cjs'), main);
  server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 0, strictPort: false, watch: { ignored: ['**/.aegis-design-qa/**'] } } });
  await server.listen();
  const url = new URL(path.relative(root, tmp) + '/index.html', server.resolvedUrls.local[0]).href;
  await new Promise((resolve, reject) => {
    const env = { ...process.env, QA_URL: url };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(path.join(root, 'node_modules/.bin/electron'), [path.join(tmp, 'main.cjs')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; process.stdout.write(chunk); });
    child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    const timeout = setTimeout(() => { child.kill(); reject(Error('Composer drafts Electron test timed out')); }, 180000);
    child.on('error', reject);
    child.on('exit', (code) => { clearTimeout(timeout); code === 0 && out.includes('"ok":true') ? resolve() : reject(Error('Composer drafts Electron regression failed')); });
  });
} finally {
  await server?.close();
  await rm(tmp, { recursive: true, force: true });
}
