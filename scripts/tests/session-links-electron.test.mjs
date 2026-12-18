import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const qaRoot = path.join(root, 'dev-fixtures');
await mkdir(qaRoot, { recursive: true });
const tmp = await mkdtemp(path.join(qaRoot, 'session-links-'));
const harness = `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Tooltip} from '@base-ui-components/react/tooltip';
import {Toaster} from 'sonner';
import {TextInputDialogHost} from '/src/ui/components/ui/text-input-dialog.tsx';
import {ConfirmDialogHost} from '/src/ui/components/ui/confirm-dialog.tsx';
import {SessionTitleActions} from '/src/ui/components/SessionTitleActions.tsx';
import {TasksView} from '/src/ui/components/TasksView.tsx';
import {ComposerPromptEditor} from '/src/ui/components/ComposerPromptEditor.tsx';
import {useAppStore} from '/src/ui/store/useAppStore.ts';
import { useSidebarViewStore } from '/src/ui/store/useSidebarViewStore.ts';
import '/src/ui/index.css';
const ids=new URLSearchParams(location.search).get('ids').split(',');
const a=useAppStore.getState();const draft=a.createDraftSession('/projects/test');const base=useAppStore.getState().sessions[draft];
useAppStore.setState({sessions:Object.fromEntries(ids.map((id,i)=>[id,{...base,id,isDraft:false,title:i?'Target conversation':'Source conversation',cwd:'/projects/test',status:'idle',messages:[]}]))});
a.setActiveSession(ids[1]);window.electron.onServerEvent(e=>a.handleServerEvent(e));
useSidebarViewStore.setState({groupBy:'project'});
window.qa={store:useAppStore,ids};
function Harness(){
 const s=useAppStore();const active=s.sessions[s.activeSessionId];
 const [value,setValue]=useState('');const [cursor,setCursor]=useState(0);
 window.qa.value=value;window.qa.setValue=text=>{setValue(text);setCursor(text.length)};
 return <Tooltip.Provider><div style={{display:'flex',height:'100vh',background:'var(--bg-primary)'}}>
 <aside style={{width:520,flexShrink:0,display:'flex',background:'var(--sidebar-bg)'}}><TasksView/></aside>
 <main style={{flex:1,padding:24}}><header style={{display:'flex',alignItems:'center',justifyContent:'space-between'}}>{active && <SessionTitleActions session={active} className="text-[13px] font-medium"/>}</header>
 <div style={{marginTop:180,border:'1px solid var(--border)',borderRadius:16,padding:20}}><ComposerPromptEditor value={value} cursorIndex={cursor} onChange={(v,c)=>{setValue(v);setCursor(c)}} placeholder="Paste a conversation link" /></div>
 <button id="outside">Outside</button></main><Toaster/><TextInputDialogHost/><ConfirmDialogHost/></div></Tooltip.Provider>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
`;
const main = `
const {app,BrowserWindow,ipcMain,clipboard,Menu}=require('electron');
// CI runners have Reduce Motion on; tests expect the default motion preference.
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const {createServer}=require('node:http');
app.setPath('userData',path.join(__dirname,'profile'));fs.mkdirSync(app.getPath('userData'),{recursive:true});
const root=process.env.QA_ROOT;
// Keep automated runs off the user's system clipboard. The QA_NATIVE preview
// retains the real OS clipboard for manual native-menu copy/paste validation.
if(!process.env.QA_NATIVE){let clipboardText='';clipboard.writeText=text=>{clipboardText=text};clipboard.readText=()=>clipboardText;}
const sessions=require(path.join(root,'dist-electron/electron/libs/session-store.js'));
const links=require(path.join(root,'dist-electron/shared/session-links.js'));
const refs=require(path.join(root,'dist-electron/electron/libs/session-reference.js'));
const ipc=require(path.join(root,'dist-electron/electron/ipc/session-links.js'));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 sessions.initialize();
 const source=sessions.createSession({title:'Source conversation',cwd:'/projects/test/worktree',provider:'claude'});
 const target=sessions.createSession({title:'Target conversation',cwd:'/projects/test',provider:'codex'});
 const url=links.createSessionLink(source.id);
 const win=new BrowserWindow({width:1060,height:700,show:true,webPreferences:{backgroundThrottling:false,preload:path.join(root,'dist-electron/electron/preload.cjs')}});
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 ipc.setupSessionLinksIPC(e=>win.webContents.send('server-event',JSON.stringify(e)));
 require(path.join(root,'dist-electron/electron/ipc/session-title.js')).setupSessionTitleIPC(e=>win.webContents.send('server-event',JSON.stringify(e)));
 ipcMain.on('get-ui-resume-state-sync',e=>{e.returnValue=null});ipcMain.on('renderer-state:get-all-sync',e=>{e.returnValue={}});ipcMain.on('save-ui-resume-state-sync',e=>{e.returnValue=true});ipcMain.handle('set-theme',()=>{});ipcMain.handle('get-environment-editor-launchers',()=>[]);
 const moveCalls=[];const destination=path.join(__dirname,'destination');fs.mkdirSync(destination);
 require(path.join(root,'dist-electron/electron/ipc/session-project.js')).setupSessionProjectIPC({isMoving:()=>false,retireRunner:id=>moveCalls.push(id),changed:()=>{}});
 ipcMain.handle('select-directory',()=>destination);
 const js=code=>win.webContents.executeJavaScript(code,true);
 const click=async(selector,button='left')=>{win.focus();win.webContents.focus();const p=await js('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');if(!e)throw Error("Missing selector");const r=e.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()');win.webContents.sendInputEvent({type:'mouseDown',button,clickCount:1,...p});win.webContents.sendInputEvent({type:'mouseUp',button,clickCount:1,...p});await delay(150)};
 const originalPopup=Menu.prototype.popup;
 let openedMenu=null;let popupOptions=null;
 Menu.prototype.popup=function(options){openedMenu=this;popupOptions=options;if(process.env.QA_NATIVE)return originalPopup.call(this,options)};
 const dismiss=async()=>{const callback=popupOptions?.callback;openedMenu=null;popupOptions=null;callback?.();await delay(120)};
 const key=async keyCode=>{win.focus();win.webContents.focus();win.webContents.sendInputEvent({type:'keyDown',keyCode});if(keyCode==='Enter')win.webContents.sendInputEvent({type:'char',keyCode:String.fromCharCode(13)});win.webContents.sendInputEvent({type:'keyUp',keyCode});await delay(120);if(keyCode==='Escape')await dismiss()};
 const flatten=menu=>menu.items.flatMap(item=>[item,...item.submenu?flatten(item.submenu):[]]);
 const select=async label=>{const item=flatten(openedMenu).find(item=>item.label===label);assert.ok(item,'Missing native menu item: '+label);assert.equal(item.enabled,true);item.click();await dismiss();await delay(170)};
 const shape=menu=>menu.items.map(item=>({label:item.label,type:item.type,enabled:item.enabled,submenu:item.submenu?shape(item.submenu):undefined}));
 const screenshot=async name=>{if(process.env.QA_CAPTURE){fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});try{fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG())}catch(error){console.warn('Optional screenshot unavailable: '+error.message)}}};
 let http;
 try {
  // URI roundtrips, malformed links and prompt metadata boundaries.
  assert.equal(links.parseSessionLink(url),source.id);
  for(const suffix of ['?x=1','#x','/extra'])assert.equal(links.parseSessionLink(url+suffix),null);
  assert.equal(links.parseSessionLink('aegis://evil@sessions/'+source.id),null);
  assert.equal(links.extractSessionLinks('继续 '+url+'。 '+url).length,2);
  const augmented=refs.appendSessionReferences('continue',url+' '+url,target.id);
  assert.ok(augmented.includes('read_session'));assert.equal(augmented.split(source.id).length-1,1);
  assert.equal(refs.appendSessionReferences('continue',url,source.id),'continue');
  assert.throws(()=>refs.appendSessionReferences('continue','aegis://sessions/00000000-0000-0000-0000-000000000000'),/no longer available/);
  for(let i=0;i<26;i++)sessions.addMessage(source.id,{type:'user_prompt',prompt:'message-'+i,createdAt:10000+i});
  const first=refs.readReferencedSession(source.id,undefined,5);assert.equal(first.messages[0].text,'message-25');
  assert.equal(first.session.cwd,'/projects/test/worktree');
  sessions.addMessage(source.id,{type:'user_prompt',prompt:'new arrival',createdAt:20000});
  let cursor=first.page.nextCursor;const seen=first.messages.map(m=>m.text);
  while(cursor){const p=refs.readReferencedSession(source.id,cursor,5);seen.push(...p.messages.map(m=>m.text));cursor=p.page.nextCursor}
  assert.equal(seen.length,26);assert.equal(new Set(seen).size,26);assert.equal(seen.at(-1),'message-0');
  assert.throws(()=>refs.readReferencedSession(target.id,first.page.nextCursor,5),/cursor/);
  sessions.addMessage(source.id,{type:'assistant',uuid:'bounded',message:{role:'assistant',content:[{type:'text',text:'x'.repeat(10000)}]},createdAt:30000});
  assert.equal(refs.readReferencedSession(source.id,undefined,1).messages[0].truncated,true);
  assert.equal(refs.readReferencedSession(source.id,undefined,1,12000).messages[0].text.length,10000);
  // Exercise the actual MCP tool registration and transport against the real test DB.
  const {handleSessionMcpRequest}=require(path.join(root,'dist-electron/electron/libs/session-http-server.js'));
  const bubbleReader=require(path.join(root,'dist-electron/electron/libs/bubble-session-reader.js'));
  const token='isolated-session-reader-test-token';

  http=createServer((req,res)=>{void handleSessionMcpRequest(req,res,token).catch(e=>{console.error(e);res.writeHead(500).end()})});
  await new Promise(r=>http.listen(0,'127.0.0.1',r));
  const rpc=async(method,params)=>{const r=await fetch('http://127.0.0.1:'+http.address().port+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});assert.equal(r.status,200);return r.json()};
  assert.deepEqual((await rpc('tools/list',{})).result.tools.map(t=>t.name),['read_session','start_workflow','show_widget','widget_guide','page_list','page_read','page_create','page_update','page_comments','page_reply','design_create','design_read','design_update','design_preview','design_comments','design_reply','design_guide','design_resources','design_starter','design_system_check','design_verify','design_icons','design_add_image','design_logos','design_backgrounds','design_photos','design_generate_image','design_extract_style','design_project_create','design_show','design_ready','design_skill','design_starter_copy','design_versions','design_version']);
  const result=await rpc('tools/call',{name:'read_session',arguments:{sessionId:source.id,limit:2}});
  assert.equal(JSON.parse(result.result.content[0].text).session.id,source.id);
  const missing=await rpc('tools/call',{name:'read_session',arguments:{sessionId:'missing'}});assert.equal(missing.result.isError,true);
  // Claude SDK catalog is independent of delegation, with read-only annotations.
  const {createSessionSdkMcpServer}=require(path.join(root,'dist-electron/electron/libs/session-mcp.js'));
  const claudeReader=await createSessionSdkMcpServer();
  const {InMemoryTransport}=require(path.join(root,'node_modules/@modelcontextprotocol/sdk/dist/cjs/inMemory.js'));
  const {Client}=require(path.join(root,'node_modules/@modelcontextprotocol/sdk/dist/cjs/client/index.js'));
  const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair();
  const client=new Client({name:'session-reader-qa',version:'1'});
  await claudeReader.instance.connect(serverTransport);await client.connect(clientTransport);
  const claudeTools=await client.listTools();assert.deepEqual(claudeTools.tools.map(t=>t.name),['read_session','show_widget','widget_guide','page_list','page_read','page_create','page_update','page_comments','page_reply']);
  // Looking at pages asks nobody; changing one is a write.
  assert.deepEqual(claudeTools.tools.slice(3).map(t=>t.annotations.readOnlyHint),[true,true,false,false,true,false]);
  assert.equal(claudeTools.tools[0].annotations.readOnlyHint,true);
  // Chat sessions also get the workflow entry; member sessions (workflows:false) never do.
  const chatServer=await createSessionSdkMcpServer({callerSessionId:'chat-1',workflows:true});
  const [chatClientTransport,chatServerTransport]=InMemoryTransport.createLinkedPair();
  const chatClient=new Client({name:'session-reader-qa-chat',version:'1'});
  await chatServer.instance.connect(chatServerTransport);await chatClient.connect(chatClientTransport);
  assert.deepEqual((await chatClient.listTools()).tools.map(t=>t.name),['read_session','start_workflow','show_widget','widget_guide','page_list','page_read','page_create','page_update','page_comments','page_reply','design_create','design_read','design_update','design_preview','design_comments','design_reply','design_guide','design_resources','design_starter','design_system_check','design_verify','design_icons','design_add_image','design_logos','design_backgrounds','design_photos','design_generate_image','design_extract_style','design_project_create','design_show','design_ready','design_skill','design_starter_copy','design_versions','design_version']);
  const claudeRead=await client.callTool({name:'read_session',arguments:{sessionId:source.id}});
  assert.equal(JSON.parse(claudeRead.content[0].text).session.id,source.id);
  await client.close();await claudeReader.instance.close();
  // Native Bubble tool assembly: real SDK and agent loop, deterministic model
  // transport only. No global MCP registration or paid model requests.
  process.env.BUBBLE_HOME=path.join(__dirname,'bubble-home');
  fs.mkdirSync(process.env.BUBBLE_HOME,{recursive:true});
  const bubbleSettings=path.join(process.env.BUBBLE_HOME,'settings.json');
  const originalSettings=JSON.stringify({theme:'dark',mcpServers:{}});
  fs.writeFileSync(bubbleSettings,originalSettings);
  const {BubbleSdk}=await import('@bubblebrain-ai/bubble');
  const cwd=path.join(__dirname,'bubble-cwd');fs.mkdirSync(cwd,{recursive:true});
  const sdk=new BubbleSdk({defaultCwd:cwd,mcp:false});
  // Since Bubble 0.0.60 Aegis tools are turn-scoped host tools, not registered on the SDK.
  const hostTools=bubbleReader.bubbleHostTools();
  let steps=0;let olderRead=false;
  const fakeProvider={async *streamChat(messages,options){
    assert.ok(options.tools.some(t=>t.name==='read_session'));
    steps++;
    if(steps<=2){
      const args={sessionId:source.id,limit:1};
      if(steps===2){
        const result=JSON.parse(messages.filter(m=>m.role==='tool').at(-1).content);
        assert.equal(result.session.id,source.id);assert.ok(result.page.nextCursor);
        args.cursor=result.page.nextCursor;olderRead=true;
      }
      yield {type:'tool_call',id:'read-'+steps,name:'read_session',arguments:JSON.stringify(args),isStart:true,isEnd:true};
    }else{yield {type:'text',content:'Read referenced conversation successfully.'}}
    yield {type:'done'};
  }};
  sdk.resolveProvider=()=>({provider:fakeProvider,providerId:'test',model:'test:fixture'});
  const id=sdk.createSession({cwd}).id;let catalog;const events=[];
  for await(const e of sdk.runTurn(id,{prompt:refs.appendSessionReferences('',url,target.id,'bubble'),mode:'plan',hostTools,onApproval:async request=>{
    assert.fail('Native read_session must not require MCP approval in Plan mode');
  },onStart:info=>{
    catalog=info.tools;bubbleReader.assertBubbleSessionReader(url,info.tools,target.id);
  }}))events.push(e);
  assert.equal(catalog.filter(t=>t==='read_session').length,1);assert.equal(steps,3);assert.equal(olderRead,true);
  assert.equal(events.filter(e=>e.type==='tool_end').length,2);
  assert.equal(events.some(e=>e.type==='tool_start'&&e.name==='bash'),false);
  assert.equal(fs.readFileSync(bubbleSettings,'utf8'),originalSettings);
  assert.throws(()=>bubbleReader.assertBubbleSessionReader(url,[],target.id),/Conversation reader is unavailable/);
  bubbleReader.assertBubbleSessionReader(url,[],source.id);
  bubbleReader.assertBubbleSessionReader('ordinary prompt',[],target.id);
  // Pi's explicit allowlist must include the custom tool as well as registering it.
  const pi=await import('@earendil-works/pi-coding-agent');
  const {createPiSessionReader}=require(path.join(root,'dist-electron/electron/libs/session-native-tool.js'));
  const piReader=createPiSessionReader();
  const {session:piSession}=await pi.createAgentSession({cwd,agentDir:path.join(__dirname,'pi-home'),sessionManager:pi.SessionManager.inMemory(cwd),tools:['read_session'],customTools:[piReader]});
  assert.ok(piSession.getActiveToolNames().includes('read_session'));
  const piRead=await piReader.execute('qa',{sessionId:source.id});
  assert.equal(JSON.parse(piRead.content[0].text).session.id,source.id);piSession.dispose();
  // Runtime descriptor / CLI arguments do not call config persistence helpers.
  const sessionHttp=require(path.join(root,'dist-electron/electron/libs/session-http-server.js'));
  const codexConfig=require(path.join(root,'dist-electron/electron/libs/codex-mcp-settings.js'));
  const kimiConfig=require(path.join(root,'dist-electron/electron/libs/kimi-mcp-settings.js'));
  const originalCodex=codexConfig.upsertCodexMcpServer,originalKimi=kimiConfig.upsertKimiMcpServerRaw;
  codexConfig.upsertCodexMcpServer=()=>{throw Error('Unexpected user config write')};
  kimiConfig.upsertKimiMcpServerRaw=()=>{throw Error('Unexpected user config write')};
  try {
    const {args,env}=await sessionHttp.getSessionReaderCodexArgs();
    assert.equal(args[0],'-c');assert.ok(args[1].startsWith('mcp_servers.aegis-sessions='));assert.deepEqual(env,{});
    const config=await sessionHttp.getSessionReaderHttpConfig();
    assert.equal(config.type,'http');assert.ok(config.url.startsWith('http://127.0.0.1:'));
    const denied=await fetch(config.url,{method:'POST'});assert.equal(denied.status,401);
  } finally {
    codexConfig.upsertCodexMcpServer=originalCodex;kimiConfig.upsertKimiMcpServerRaw=originalKimi;
    sessionHttp.disposeSessionHttpServer();
  }
  for(const provider of ['claude','codex','bubble','opencode','grok','pi','qoder','deepseek','devin','mimo','minimax']){
    const context=refs.appendSessionReferences('',url,target.id,provider);
    assert.ok(context.includes('read_session'));assert.ok(!context.includes('delegate'));assert.ok(!context.includes('xxxxxxxx'));
  }
  assert.throws(()=>refs.appendSessionReferences('',url,target.id,'kimi'),/not available/);
  assert.equal(refs.appendSessionReferences('ordinary prompt','ordinary prompt',target.id,'kimi'),'ordinary prompt');
  await win.loadURL(process.env.QA_URL+'?ids='+source.id+','+target.id);
  for(let i=0;i<100;i++){if(await js('!!window.qa && !!document.querySelector("[aria-label=\\\\"Conversation actions\\\\"]")'))break;await delay(100)}
  win.focus();
  if(process.env.QA_CAPTURE){
    console.log('Title/menu layout: '+JSON.stringify(await js('(()=>{const group=document.querySelector("[data-session-title-actions]");return [...group.children].map(e=>({label:e.getAttribute("aria-label"),x:e.getBoundingClientRect().x,width:e.getBoundingClientRect().width}))})()')));
    await screenshot('header-title-actions');
  }
  if(process.env.QA_NATIVE){
    console.log('Native menu preview ready');
    await new Promise(r=>setTimeout(r,process.env.QA_NATIVE==='1'?90000:Number(process.env.QA_NATIVE)));
    console.log(JSON.stringify({ok:true,preview:true}));http.close();sessions.close();app.exit(0);return;
  }
  await click('[aria-label="Conversation actions"]');const headerShape=shape(openedMenu);assert.equal(openedMenu.items.filter(i=>i.type==='separator').length,5);assert.ok(openedMenu.items.find(i=>i.label==='Copy')?.submenu);for(const item of flatten(openedMenu).filter(i=>i.type!=='separator')){if(process.platform==='darwin')assert.equal(item.icon.isEmpty(),false,item.label+' missing icon')}
  await select('Conversation link');assert.equal(clipboard.readText(),links.createSessionLink(target.id));
  // Right click the source while a different conversation is active.
  await js('(()=>{const e=[...document.querySelectorAll("[data-session-id]")].find(e=>e.dataset.sessionId===qa.ids[0]);if(!e)throw Error("Source row missing");e.dataset.qaSource="true"})()');
  await click('[data-qa-source]','right');assert.deepEqual(shape(openedMenu),headerShape);await select('Conversation link');assert.equal(clipboard.readText(),url);
  assert.equal(await js('qa.store.getState().activeSessionId'),target.id);
  await click('[data-qa-source]','right');await select('Working directory');assert.equal(clipboard.readText(),'/projects/test/worktree');
  await click('[aria-label="Conversation actions"]');await key('Escape');assert.equal(openedMenu,null);assert.equal(await js('[...document.querySelectorAll("button")].find(e=>e.title==="Conversation actions").getAttribute("aria-expanded")'),'false');
  await click('[aria-label="Conversation actions"]');await click('#outside');await dismiss();assert.equal(openedMenu,null);assert.equal(await js('[...document.querySelectorAll("button")].find(e=>e.title==="Conversation actions").getAttribute("aria-expanded")'),'false');
  clipboard.writeText(url);await click('[contenteditable=true]');
  await js('(()=>{const data=new DataTransfer();data.setData("text/plain",'+JSON.stringify(clipboard.readText())+');document.querySelector("[contenteditable=true]").dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}))})()');await delay(300);
  assert.equal(await js('qa.value'),url);assert.equal(await js('document.querySelector("[data-session-reference]")?.textContent.includes("Source conversation")'),true);
  assert.equal(await js('document.querySelector("[data-session-reference] img")'),null,'local reference must not request a favicon');
  await screenshot('pasted-reference');await key('Backspace');assert.equal(await js('qa.value'),'');
  ipc.queueSessionLink(url);ipc.flushSessionLink();await delay(150);assert.equal(await js('qa.store.getState().activeSessionId'),source.id);
  // The id this Mac keeps for a task on another Mac is no session link: nothing is queued or opened for it.
  const away='aegis://sessions/rh-aaaaaaaaaaaa-'+target.id;
  assert.equal(ipc.queueSessionLink(away),false);assert.equal(ipc.openSessionLink(away),false);ipc.flushSessionLink();await delay(150);
  assert.equal(await js('qa.store.getState().activeSessionId'),source.id);
  // Provider/running guards are shared; no real worktree is mutated.
  await js('qa.store.setState(s=>({sessions:{...s.sessions,[qa.ids[0]]:{...s.sessions[qa.ids[0]],provider:"kimi",status:"running"}}}))');
  await click('[aria-label="Conversation actions"]');
  assert.equal(flatten(openedMenu).find(i=>i.id==='fork').enabled,false);
  assert.equal(flatten(openedMenu).find(i=>i.id==='move-worktree').enabled,false);await dismiss();
  // MiniMax Code forks too (ACP session/fork), with the same running guard as Kimi.
  await js('qa.store.setState(s=>({sessions:{...s.sessions,[qa.ids[0]]:{...s.sessions[qa.ids[0]],provider:"minimax",status:"running"}}}))');
  await click('[aria-label="Conversation actions"]');
  assert.equal(flatten(openedMenu).find(i=>i.id==='fork').enabled,false);await dismiss();
  await js('qa.store.setState(s=>({sessions:{...s.sessions,[qa.ids[0]]:{...s.sessions[qa.ids[0]],provider:"minimax",status:"idle"}}}))');
  await click('[aria-label="Conversation actions"]');
  assert.equal(flatten(openedMenu).find(i=>i.id==='fork').enabled,true);await dismiss();
  await js('qa.store.setState(s=>({sessions:{...s.sessions,[qa.ids[0]]:{...s.sessions[qa.ids[0]],provider:"bubble",status:"idle"}}}))');
  await click('[aria-label="Conversation actions"]');assert.equal(flatten(openedMenu).some(i=>i.id==='fork'),false);await dismiss();
  // Persistent read state and archive/restore are renderer actions on the target row.
  const beforeUnread = await js('JSON.stringify({activeSessionId:qa.store.getState().activeSessionId,showNewSession:qa.store.getState().showNewSession,workspaceLayout:qa.store.getState().workspaceLayout,sessionIds:Object.keys(qa.store.getState().sessions)})');
  await click('[aria-label="Conversation actions"]');await select('Mark as unread');
  assert.equal(sessions.getSessionOrganization().sessions[source.id].unread,true);
  assert.equal(await js('JSON.stringify({activeSessionId:qa.store.getState().activeSessionId,showNewSession:qa.store.getState().showNewSession,workspaceLayout:qa.store.getState().workspaceLayout,sessionIds:Object.keys(qa.store.getState().sessions)})'),beforeUnread,'Mark unread must preserve the current conversation, layout and drafts');
  assert.equal(await js('[...document.querySelectorAll("[aria-label]")].filter(e=>e.getAttribute("aria-label")==="Unread conversation").length'),1);
  await click('[data-qa-source]','right');await select('Mark as read');
  assert.equal(sessions.getSessionOrganization().sessions[source.id].unread,false);
  await click('[data-qa-source]','right');await select('Mark as unread');
  assert.equal(await js('qa.store.getState().activeSessionId'),source.id);
  await click('[aria-label="Conversation actions"]');await select('Mark as read');
  await click('[data-session-id="'+target.id+'"]','right');await select('Mark as unread');
  assert.equal(sessions.getSessionOrganization().sessions[target.id].unread,true);
  assert.equal(await js('qa.store.getState().activeSessionId'),source.id,'Marking another row unread must not navigate');
  await click('[data-session-id="'+target.id+'"]','right');await select('Mark as read');
  await click('[data-qa-source]','right');await select('Mark as unread');
  await click('[data-qa-source]');await delay(100);
  assert.equal(sessions.getSessionOrganization().sessions[source.id].unread,false);
  await click('[aria-label="Conversation actions"]');await select('Archive');
  assert.equal(sessions.getSessionOrganization().sessions[source.id].archived,true);
  assert.equal(await js('document.querySelector("[data-qa-source]")'),null);
  await js('(()=>{[...document.querySelectorAll("button")].find(e=>e.textContent==="Archived").click()})()');await delay(100);
  await click('[data-session-id="'+source.id+'"]','right');await select('Unarchive');
  assert.equal(sessions.getSessionOrganization().sessions[source.id].archived,false);
  await js('(()=>{[...document.querySelectorAll("button")].find(e=>e.textContent==="Back to active tasks").click()})()');await delay(100);
  await click('[data-session-id="'+source.id+'"]','right');await select('Conversation as Markdown');
  assert.ok(clipboard.readText().includes('message-0'));assert.ok(clipboard.readText().includes('new arrival'));
  await click('[data-session-id="'+source.id+'"]','right');await select('New section…');await screenshot('new-section-dialog');
  await js('(()=>{const input=document.querySelector("input[aria-label]");const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;setter.call(input,"Research");input.dispatchEvent(new Event("input",{bubbles:true}))})()');await delay(100);
  await js('(()=>{document.querySelector("form").requestSubmit()})()');await delay(200);
  await screenshot('custom-section');
  const section=sessions.getSessionOrganization().sections.find(s=>s.name==='Research');assert.ok(section);
  assert.equal(sessions.getSessionOrganization().sessions[source.id].sectionId,section.id);
  assert.equal(await js('[...document.querySelectorAll("[data-session-id]")].filter(e=>e.dataset.sessionId===qa.ids[0]).length'),1);
  await click('[data-session-id="'+source.id+'"]','right');await select('None');
  assert.equal(sessions.getSessionOrganization().sessions[source.id].sectionId,null);
  await click('[data-session-id="'+source.id+'"]');
  await click('[aria-label="Conversation actions"]');await select('Rename…');
  assert.equal(await js('document.querySelector("input[aria-label]").value'),'Source conversation');
  await js('(()=>{const input=document.querySelector("input[aria-label]");const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;setter.call(input,"Renamed conversation");input.dispatchEvent(new Event("input",{bubbles:true}))})()');await delay(100);
  await js('(()=>{document.querySelector("form").requestSubmit()})()');await delay(200);
  assert.equal(sessions.getSession(source.id).title,'Renamed conversation');
  assert.equal(await js('qa.store.getState().sessions[qa.ids[0]].title'),'Renamed conversation');
  // Only adding missing project folders requires confirmation, from either menu.
  const originalCwd=path.join(__dirname,'source-project');fs.mkdirSync(originalCwd);
  sessions.updateSessionWorkspace(source.id,{projectCwd:originalCwd});
  await js('qa.store.setState(s=>({sessions:{...s.sessions,[qa.ids[0]]:{...s.sessions[qa.ids[0]],cwd:'+JSON.stringify(originalCwd)+',projectCwd:'+JSON.stringify(originalCwd)+'}}}))');
  await js('qa.store.getState().setProjectCwd('+JSON.stringify(destination)+');true');await delay(100);
  const waitForDialogClose=async()=>{for(let i=0;i<100;i++){if(!await js('Boolean(document.querySelector("[role=dialog]"))'))return;await delay(30)}throw Error('Confirmation dialog did not close: '+await js('JSON.stringify({dialogs:[...document.querySelectorAll("[role=dialog]")].map(e=>({html:e.outerHTML.slice(0,900),text:e.textContent})),focus:document.activeElement?.outerHTML,visibility:document.visibilityState})'))};
  const chooseProject=async()=>{await waitForDialogClose();await click('[data-session-id="'+source.id+'"]','right');for(let i=0;i<100&&!openedMenu;i++)await delay(30);assert.ok(openedMenu,'Project menu should open after dialog dismissal');await select(flatten(openedMenu).find(i=>i.id==='project:0').label)};
  await chooseProject();
  assert.equal(moveCalls.length,0);assert.equal(sessions.getSession(source.id).cwd,originalCwd);
  assert.ok(await js('document.querySelector("[role=dialog]").textContent.includes("Add folders to destination?")'));
  assert.ok(await js('document.querySelector("[role=dialog]").textContent.includes("source-project")'));
  await screenshot('move-project-confirmation');
  await js('(()=>{[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent==="Cancel").click()})()');await delay(200);
  assert.equal(moveCalls.length,0);
  await chooseProject();await key('Escape');assert.equal(moveCalls.length,0);
  await chooseProject();await click('[role=dialog] [aria-label=Close]');assert.equal(moveCalls.length,0);
  await chooseProject();
  await js('(()=>{[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent==="Cancel").focus()})()');await key('Enter');
  await waitForDialogClose();assert.equal(moveCalls.length,0,'Enter on Cancel must cancel');
  await click('[aria-label="Conversation actions"]');await select('Choose folder…');
  assert.equal(moveCalls.length,0);
  await js('(()=>{[...document.querySelectorAll("[role=dialog] button")].find(b=>b.textContent==="Continue").click()})()');await delay(200);
  assert.deepEqual(moveCalls,[source.id]);assert.equal(sessions.getSession(source.id).cwd,fs.realpathSync(destination));
  assert.equal(await js('qa.store.getState().activeSessionId'),source.id);
  assert.deepEqual(sessions.getProjectSources(destination),[fs.realpathSync(destination),fs.realpathSync(originalCwd)]);
  // Another chat from the same source project moves immediately, without a modal.
  sessions.updateSessionWorkspace(target.id,{projectCwd:originalCwd});
  await js('qa.store.setState(s=>({sessions:{...s.sessions,[qa.ids[1]]:{...s.sessions[qa.ids[1]],cwd:'+JSON.stringify(originalCwd)+',projectCwd:'+JSON.stringify(originalCwd)+'}}}))');
  await waitForDialogClose();
  await click('[data-session-id="'+target.id+'"]','right');await select('Choose folder…');
  assert.deepEqual(moveCalls,[source.id,target.id]);
  assert.equal(await js('Boolean(document.querySelector("[role=dialog]"))'),false);
  assert.equal(await js('qa.store.getState().activeSessionId'),source.id);
  // Drafts have no stable persisted link.
  await js('qa.store.setState(s=>({sessions:{...s.sessions,[qa.ids[0]]:{...s.sessions[qa.ids[0]],isDraft:true}}}))');
  await click('[aria-label="Conversation actions"]');assert.equal(flatten(openedMenu).find(i=>i.id==='copy-link').enabled,false);await key('Escape');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,checks:['identical native menu entry points and SF icons','clipboard identity and cwd','menu dismissal','paste chip and deletion','reference validation','keyset pagination during writes','bounded content','real MCP read_session','Bubble actual native tool loop and older history','Pi native tool catalog','no user config writes','all provider prompt contracts','deep-link navigation','draft disabled','read and unread persistence','archive and restore','full Markdown copy','create and leave sections','menu rename dialog','missing project folders require confirmation; covered folders move immediately','Cancel Escape close and keyboard cancellation']}));
  http.close();sessions.close();app.exit(0);
 }catch(e){console.error(e);console.error(errors);await screenshot('failure');http?.close();app.exit(1)}
});
`;
let server;
try {
  await writeFile(path.join(tmp,'index.html'),'<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="./harness.tsx"></script></body></html>');
  await writeFile(path.join(tmp,'harness.tsx'),harness);
  await writeFile(path.join(tmp,'main.cjs'),main);
  server=await createServer({root,configFile:path.join(root,'vite.config.ts'),server:{host:'127.0.0.1',port:0,strictPort:false}});
  await server.listen();
  const url=new URL(path.relative(root,tmp)+'/index.html',server.resolvedUrls.local[0]).href;
  await new Promise((resolve,reject)=>{
    const env={...process.env,QA_ROOT:root,QA_URL:url,DEV_SERVER_URL:server.resolvedUrls.local[0]};delete env.ELECTRON_RUN_AS_NODE;
    const child=spawn(process.env.QA_ELECTRON_EXECUTABLE || path.join(root,'node_modules/.bin/electron'),[path.join(tmp,'main.cjs')],{cwd:root,env,stdio:['ignore','pipe','pipe']});
    let out='',err='';child.stdout.on('data',c=>{out+=c;process.stdout.write(c);});child.stderr.on('data',c=>{err+=c;process.stderr.write(c);});
    const timeout=setTimeout(()=>{child.kill();reject(new Error('Timed out\n'+out+'\n'+err));},process.env.QA_NATIVE ? 300000 : 120000);
    child.on('error',reject);child.on('exit',code=>{clearTimeout(timeout);if(code===0 && out.includes('\"ok\":true')){resolve();}else reject(new Error(out+'\n'+err));});
  });
  console.log('Session links Electron regression passed');
} finally {await server?.close();await rm(tmp,{recursive:true,force:true});}
