// Run after compiling Electron and building the secure channel. No live accounts or Aegis profiles.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { createRelay } from '../../services/relay/server.mjs';
const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');
const root = process.cwd();
const out = process.env.PICTURE_EVIDENCE;
if (out) mkdirSync(out, {recursive:true});
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'pictures-pair-')));
const qa = join(root, 'dev-fixtures');
mkdirSync(qa, {recursive:true});
const web = mkdtempSync(join(qa, 'pictures-pair-'));
const relay = createRelay({host:'127.0.0.1',port:0});
const bytes = readFileSync('docs/images/aegis-new-chat.png');
const digest = b => createHash('sha256').update(b).digest('hex');
const errors = [];
let server, source, control, page;
const until = async (check, why) => {
  for(let i=0;i<200;i++){const value=await check(); if(value)return value; await delay(75);}
  throw Error('Timeout: '+why);
};
const capture = async name => {
  if(!out) return;
  await page.evaluate(() => document.fonts.ready.then(()=>true));
  await delay(250);
  await page.screenshot({path:join(out,name+'.png')});
};
const renderer = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {Tooltip} from '@base-ui-components/react/tooltip';
import {Toaster} from 'sonner';
import {ChatPane} from '/src/ui/components/ChatPane';
import {useAppStore} from '/src/ui/store/useAppStore';
import '/src/ui/index.css';
const draft=useAppStore.getState().createDraftSession('');
const base=useAppStore.getState().sessions[draft];
const tree=createRoot(document.getElementById('root'));
window.removeDevice=()=>useAppStore.getState().handleServerEvent({type:'session.list',payload:{sessions:[useAppStore.getState().sessions.main]}});
window.showQA=({info,history,prompt,online,reply,localRoot,update,priorReport})=>{
 const remote={...base,...info,isDraft:false,device:{...info.device,online},messages:[],historyLoaded:true};
 const main={...base,cwd:localRoot||base.cwd,projectCwd:localRoot||base.projectCwd,id:'main',isDraft:false,isChat:true,title:'Aegis',status:'idle',provider:'codex',messages:[],historyLoaded:true};
 const id=prompt?'main':info.id;
 useAppStore.setState({mainBotSessionId:'main',activeSessionId:id,sessions:{[info.id]:remote,main}});
 const a=useAppStore.getState();
 a.handleServerEvent(history);
 if(prompt){
   a.handleServerEvent({type:'session.history',payload:{sessionId:'main',status:'idle',messages:[
    {type:'user_prompt',prompt:'侧栏回归结果怎么样？',createdAt:prompt.createdAt-3000},
    ...(priorReport ? [priorReport,{type:'assistant',uuid:'original',createdAt:priorReport.createdAt+1,
      message:{content:[{type:'text',text:'已收到远端报告。'}]}}] : []),
    prompt,
    {type:'assistant',uuid:'rewrite',createdAt:prompt.createdAt+1,message:{content:[{type:'text',text:reply||'首次检查发现侧栏问题，复测记录已返回。'}]}}
   ]}});
   if(update)a.handleServerEvent({type:'stream.task_pictures',payload:{...update,sessionId:'main'}});
 }
 tree.render(<Tooltip.Provider><div style={{display:'flex',height:'100vh',flexDirection:'column',background:'var(--bg-primary)'}}>
 <div style={{padding:'14px 30px',borderBottom:'1px solid var(--border)',fontSize:14}}>Aegis　/　{prompt?(prompt.workflowPrompt?'主 Bot · 任务报告':'主 Bot · 普通追问'):'远程任务 · 侧栏回归验证'}　·　{info.device.name}　·　{online?'在线':'离线'}　　<small>Electron 双端测试</small></div>
 <div style={{display:'flex',flex:1,minHeight:0}}><ChatPane key={id+String(online)+Boolean(prompt?.reportSources)} paneId="primary" sessionId={id} isActive onActivate={()=>{}} codexModelConfig={{}} showHeader={false}/></div>
 <Toaster/></div></Tooltip.Provider>);
};
`;
try {
  const {port} = await relay.listen();
  const launch = async role => {
    const profile = join(tmp,role);
    mkdirSync(profile);
    writeFileSync(join(profile,'.fixture'),'');
    const env={...process.env,HOME:profile,CODEX_HOME:join(profile,'.codex'),CODEX_SQLITE_HOME:join(profile,'.codex'),PICTURE_PROFILE:profile,PICTURE_ROLE:role,PICTURE_RELAY:'ws://127.0.0.1:'+port};
    delete env.ELECTRON_RUN_AS_NODE;
    return _electron.launch({executablePath:require('electron'),env,timeout:20000,
      args:['--user-data-dir='+profile,resolve('scripts/tests/remote-pictures-paired.cjs')]});
  };
  source=await launch('source');
  source.process().stderr.on('data',d=>{ if(/Error:/.test(d))console.error(String(d).slice(0,450)); });
  await source.firstWindow({timeout:15000});
  await until(()=>source.evaluate(()=>global.qa.gateway.status==='waiting'),'source');
  control=await launch('controller');
  control.process().stderr.on('data',d=>{ if(/Error:/.test(d)&&!/No handler registered/.test(d))console.error(String(d).slice(0,450)); });
  page=await control.firstWindow({timeout:15000});
  assert.notEqual(source.process().pid,control.process().pid);
  console.log('Electron',await control.evaluate(()=>process.versions.electron),'two isolated profiles');
  const invite=await source.evaluate(()=>JSON.stringify(global.qa.gateway.pairing()));
  await control.evaluate((_,link)=>global.qa.bridge.add(link),invite);
  const info=await until(()=>control.evaluate(()=>global.qa.bridge.sessions().find(s=>s.title==='侧栏回归验证')),'session');
  assert.equal(info.device.name,'Test Mac Mini');
  assert.equal(info.device.online,true);
  assert.equal(await source.evaluate(()=>global.qa.confirmed),'Test controller');
  assert.equal(await source.evaluate(()=>global.qa.gateway.describe().devices[0].kind),'desktop');
  console.log('PASS: paired desktop through real encrypted loopback relay');
  await control.evaluate((_,sessionId)=>global.qa.bridge.handleClientEvent({type:'session.history',payload:{sessionId}}),info.id);
  const history=await until(()=>control.evaluate(()=>global.qa.events.find(e=>e.type==='session.history')),'history');
  assert.equal(history.payload.messages.at(-1).remotePictures.length,2);
  const [long,legacy]=await control.evaluate(()=>global.qa.longTurn());
  const firstHash=await source.evaluate(()=>global.qa.firstHash);
  for (const refs of [long,legacy]) {
    assert(refs.some(p=>p.attachmentId==='cu:'+firstHash));
    assert.equal(refs.length,40);
    assert.equal(refs.filter(p=>p.attachmentId?.startsWith('cu:')).length,39);
    assert.equal(refs.filter(p=>p.messageId==='last' && p.name==='Critical').length,1);
  }
  console.log('PASS N2/N6/N7: repeated first frame, steer, 50 mentions, 45 CU frames with inline duplicates, final link preserved in report and legacy catalog');
  const {current,previous}=await control.evaluate((_,id)=>global.qa.report(id),info.id);
  assert.deepEqual(current.reportPictures,history.payload.messages.at(-1).remotePictures);
  assert.equal(previous.reportSources[0].sessionId,info.id);
  console.log('PASS: real subscription, main bot service, dispatch lookup, SQLite queue');
  writeFileSync(join(web,'index.html'),'<html><body style="margin:0"><div id="root"></div><script type="module" src="./view.tsx"></script></body></html>');
  writeFileSync(join(web,'view.tsx'),renderer);
  server=await createServer({root,configFile:join(root,'vite.config.ts'),cacheDir:join(web,'vite-cache'),
    server:{host:'127.0.0.1',port:0,strictPort:false,hmr:false}});
  await server.listen();
  const url=new URL(relative(root,web)+'/index.html',server.resolvedUrls.local[0]).href;
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>{errors.push(error.message);console.log('page error',error.message.slice(0,300));});
  page.on('console',m=>{if(m.type()==='error')console.log('renderer:',m.text().slice(0,250));});
  await page.goto(url);
  await page.waitForFunction(()=>window.showQA!==undefined,null,{timeout:45000});
  const show=async(prompt,online=true)=>page.evaluate(input=>window.showQA(input),{info,history,prompt,online});
  const lookup=await control.evaluate((_,id)=>global.qa.lookup(id),info.id);
  assert.deepEqual(lookup.saved.reportPictures,current.reportPictures);
  const localPrompt=await control.evaluate(()=>{global.qa.allowLocal=true;return global.qa.localReport();});
  const localFile=join(tmp,'controller','Downloads','sidebar-first','failure.png');
  const localRoot=join(tmp,'controller','project');
  mkdirSync(localRoot);
  writeFileSync(localFile+'.txt','Local file');
  await page.evaluate(input=>window.showQA(input),{info,history,prompt:localPrompt,online:true,localRoot,
    reply:'[Local file](<'+localFile+'.txt>) ![Local image](<'+localFile+'>) `'+localFile+'`'});
  await page.locator('a.md-file-link').filter({hasText:'Local file'}).waitFor();
  await page.locator('img[alt="Local image"]').waitFor();
  assert.equal(await page.locator('[data-remote-picture]').count(),0);
  await page.locator('.md-inline-code-path').click();
  assert.equal(await control.evaluate(()=>global.qa.localReveal),localFile);
  await capture('00-local-reload');
  await control.evaluate(()=>{global.qa.allowLocal=false;});
  console.log('PASS: repeated local delivery and reload, local file anchor and inline image');
  await show();
  const link=page.locator('button[data-remote-picture]').filter({hasText:'首次失败截图'});
  const auto=page.locator('button[data-remote-picture]').filter({hasText:'复测截图'});
  const dialog=page.getByRole('dialog');
  const selection=choice=>source.evaluate((_,choice)=>{global.qa.choice=choice;},choice);
  await link.getByText(/Request import on/).waitFor();
  await auto.locator('img').waitFor();
  assert.match(await auto.locator('img').getAttribute('src'),/^data:image\/jpeg;base64,/);
  assert.equal(await source.evaluate(()=>global.qa.selections.length),0);
  await capture('01-task');
  await link.click();
  await until(()=>control.evaluate(()=>global.qa.attempts.some(a=>a[1]==='IMPORT_CANCELLED')),'denial');
  await link.getByText(/Request import on/).waitFor();
  assert.equal(await dialog.count(),0);
  assert.equal(await link.locator('img').count(),0);
  assert.deepEqual(await control.evaluate(()=>global.qa.reads),[]);
  await link.getByText(/Import cancelled/).waitFor();
  await capture('01-denied');
  console.log('PASS: no prompt until requested, denial, no local fallback');
  await selection('wrong');
  await link.click();
  await until(()=>control.evaluate(()=>global.qa.attempts.some(a=>a[0]==='import'&&a[1]==='SCOPE_DENIED')),'wrong path');
  assert.equal(await dialog.count(),0);
  assert.deepEqual(await control.evaluate(()=>global.qa.reads),[]);
  await capture('01-wrong-file');
  await link.click();
  await link.getByText(/Request import on/).waitFor();
  await selection('allow');
  const second = readFileSync(await source.evaluate(()=>global.qa.automatic));
  assert(!second.equals(bytes));
  const open=async (button,file,expected=bytes)=> {
    await button.click();
    await dialog.waitFor();
    const img=dialog.locator('img');
    const actual=await img.getAttribute('src');
    assert.equal(digest(Buffer.from(actual.split(',')[1],'base64')),digest(expected));
    await img.evaluate(i=>i.decode());
    await capture(file);
    await img.click();
    assert.match(await img.getAttribute('class'),/cursor-zoom-out/);
    assert(await img.evaluate(i=>i.clientWidth===i.naturalWidth));
    await capture(file+'-zoom');
  };
  const save=async (file,expected=bytes)=>{
    await dialog.getByRole('button',{name:'Download image'}).click();
    const path=join(tmp,'controller','Downloads',file);
    await until(()=>existsSync(path),'saved '+file);
    const saved=readFileSync(path);
    assert(saved.equals(expected),'exact original bytes');
    console.log('PASS: saved',file,saved.length,digest(saved));
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
  };
  await open(link,'02-task-original');
  await save('failure.png');
  assert.deepEqual(await source.evaluate(()=>global.qa.selections),Array(3).fill(['Test controller','侧栏回归验证',true]));
  await show(current);
  await page.getByText('首次检查发现侧栏问题，复测记录已返回。').waitFor();
  await link.locator('img').waitFor();
  await auto.locator('img').waitFor();
  assert.equal(await page.locator('[data-remote-picture]').count(),2);
  await capture('03-rewritten-report');
  await open(link,'04-report-original');
  await save('failure (2).png');
  const remotePath=current.reportPictures[0].path;
  const checkFollowup = async online => {
    const prompt={type:'user_prompt',prompt:'那张图再看一下',createdAt:current.createdAt+1000};
    for(const marker of [undefined,[]]) {
      await page.evaluate(input=>window.showQA(input),{info,history,priorReport:current,online,
        prompt:{...prompt,reportPictures:marker},localRoot,
        reply:'![失败截图](<'+remotePath+'>)\n\n原图 `'+remotePath+'`，未登记 `~/secret.png`'});
      const code=page.locator('button.md-file-link[data-remote-picture]').filter({hasText:remotePath});
      await code.waitFor();
      await page.getByRole('button',{name:/^失败截图 ·/}).locator('img').waitFor();
      assert.equal(await page.locator('.md-inline-code-path').count(),0);
      await code.click();
      await dialog.waitFor();
      assert(Buffer.from((await dialog.locator('img').getAttribute('src')).split(',')[1],'base64').equals(bytes));
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(await control.evaluate(()=>global.qa.reads),[]);
    }
    await capture(online?'04-followup':'07-followup-offline');
    console.log('PASS F1: context and text-only lookup, inline + Markdown, original bytes, no local IPC',online?'online':'offline with same-path decoy');
  };
  await checkFollowup(true);
  for(const live of [true,false]) {
    await page.evaluate(input=>window.showQA(input),{info,history,prompt:live?lookup.prompt:lookup.saved,
      update:live?lookup.update:null,online:true,reply:'行内原图 `'+remotePath+'`，未登记 `~/secret.png`'});
    const inlineLink=page.locator('[data-remote-picture]').filter({hasText:remotePath});
    await inlineLink.waitFor();
    assert.equal(await page.locator('.md-inline-code-path').count(),0);
    await inlineLink.click();
    await dialog.waitFor();
    assert(Buffer.from((await dialog.locator('img').getAttribute('src')).split(',')[1],'base64').equals(bytes));
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    if(!live)await capture('04-lookup');
  }
  console.log('PASS N4: remote get_task by title, SQLite prompt binding, live renderer and reload, stale lookup rejected');
  await show(previous);
  await page.getByText(/View task images/).click();
  await link.locator('img').waitFor();
  await capture('05-legacy');
  await open(auto,'06-outbox',second);
  await save('automatic.png',second);
  const media = await control.evaluate(async ()=>{
    const bridge = global.qa.bridge;
    const id = bridge.sessions().find(s=>s.title==='Tool images').id;
    return (await bridge.read(id)).flatMap(m=>m.pictures??[]);
  });
  assert.equal(media.length,3);
  assert.deepEqual(media.map(p=>p.name),['tool.png','Screenshot','Image.png']);
  const inline=readFileSync(join(tmp,'source','inline.png'));
  assert(!inline.equals(second) && !inline.equals(bytes));
  assert.equal(media[2].attachmentId,'pic:'+digest(inline)+'.png');
  for (const [i,ref] of media.entries()) {
    const expected=[readFileSync('build/icon.png'),bytes,inline][i];
    const get=async (action,sessionId=ref.sessionId)=>page.evaluate(([action,picture])=>
      window.electron.remoteHosts('picture',{action,picture}),[action,{...ref,sessionId}]);
    assert.equal((await get('open',info.id)).error,'FILE_UNAVAILABLE');
    const preview=await get('preview');
    assert.match(preview.url,/^data:image\/jpeg;base64,/);
    const full=await get('open');
    assert(Buffer.from(full.url.split(',')[1],'base64').equals(expected));
  }
  console.log('PASS: tool attachment, Computer Use artifact, inline image, wrong-session denial for all three');
  for (const title of ['Fork','Handoff']) {
    const original=await control.evaluate(async (_,title)=>{
      const bridge=global.qa.bridge;
      const id=bridge.sessions().find(s=>s.title===title).id;
      const frames=(await bridge.read(id)).flatMap(m=>m.pictures??[]).filter(p=>p.attachmentId?.startsWith('cu:'));
      if(frames.length!==1 || frames[0].sessionId!==id)throw Error('bad copied scope');
      return (await bridge.picture(frames[0],'open')).url;
    },title);
    assert(Buffer.from(original.split(',')[1],'base64').equals(bytes));
  }
  console.log('PASS N3: SQLite fork + handoff copies read through paired gateway, forged and missing references excluded');
  const inlineInfo=await control.evaluate(()=>global.qa.bridge.sessions().find(s=>s.title==='Inline paths'));
  await control.evaluate((_,sessionId)=>global.qa.bridge.handleClientEvent({type:'session.history',payload:{sessionId}}),inlineInfo.id);
  const inlineHistory=await until(()=>control.evaluate((_,id)=>global.qa.events.find(e=>e.type==='session.history'&&e.payload.sessionId===id),inlineInfo.id),'inline history');
  const inlineReport=await control.evaluate(async (_,id)=>(await global.qa.report(id)).current,inlineInfo.id);
  const checkInline = async online => {
    for (const prompt of [undefined,inlineReport]) {
      await page.evaluate(input=>window.showQA(input),{info:inlineInfo,history:inlineHistory,prompt,online,
        reply:'复核原图 '+inlineReport.reportPictures.map(p=>'`'+p.path+'`').join(' 和 ')});
      const paths=page.locator('button.md-file-link[data-remote-picture]');
      await paths.nth(1).waitFor();
      assert.equal(await paths.count(),2);
      assert.equal(await page.locator('.md-inline-code-path').count(),0);
      for(const p of inlineReport.reportPictures){
        const code=paths.filter({hasText:p.path});
        await code.getByText(online?/Request import/:/Device offline/).waitFor();
        await code.click();
        await code.getByText(online?/Import cancelled/:/Device offline/).waitFor();
        assert.equal(await dialog.count(),0);
        assert(await code.evaluate(el=>el.scrollWidth <= el.clientWidth+1),'path and retry status must fit inside the inline button');
      }
      assert.deepEqual(await control.evaluate(()=>global.qa.reads),[]);
      if (prompt) await capture(online?'06-inline-denied':'07-inline-offline');
    }
  };
  await selection('deny');
  await checkInline(true);
  console.log('PASS N1: declined inline absolute and ~/ in remote task + report, no reveal or local reads');
  const requests=await source.evaluate(()=>global.qa.requests);
  console.log('Gateway requests',JSON.stringify(requests));
  assert(requests.some(([method])=>method==='attachment.catalog'));
  assert(requests.some(([method])=>method==='attachment.preview'));
  assert(requests.filter(([method])=>method==='attachment.read').length>=6);
  await source.close(); source=null;
  await until(()=>control.evaluate(()=>global.qa.bridge.list()[0].status!=='connected'),'offline');
  // A same-absolute-path decoy now exists even for a renderer leaking into local file handling.
  writeFileSync(join(tmp,'source','Downloads','sidebar-first','failure.png'),readFileSync('build/icon.png'));
  await page.reload();
  await page.waitForFunction(()=>window.showQA!==undefined);
  await checkInline(false);
  await checkFollowup(false);
  console.log('PASS N1: offline retries with same-path decoys and no cache, no local IPC');
  await show(current,false);
  await link.getByText(/Cached/).waitFor();
  await capture('07-offline');
  await open(link,'08-offline-original');
  await save('failure (3).png');
  assert(readFileSync(join(tmp,'controller','Downloads','sidebar-first','failure.png')).equals(readFileSync('build/icon.png')));
  assert.deepEqual(await control.evaluate(()=>global.qa.reads),[]);
  await control.evaluate((_,key)=>global.qa.bridge.remove(key),info.device.id);
  await page.evaluate(()=>window.removeDevice());
  await link.getByText(/Device unpaired/).waitFor();
  await auto.getByText(/Device unpaired/).waitFor();
  assert.equal(await page.locator('[data-remote-picture] img').count(),0);
  await capture('09-unpaired');
  await link.click();
  await link.getByText(/Device unpaired/).waitFor();
  assert.equal(await link.locator('img').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS: real Electron ChatPane, rewritten report, legacy catalog, disconnected cache, unpair, local reads=0');
} catch(e) {
  if(page&&!page.isClosed()){
    console.log('body:',(await page.locator('body').innerText({timeout:1500}).catch(()=>'' )).slice(0,800));
    console.log('attempts:',await control.evaluate(()=>global.qa.attempts).catch(()=>[]));
    await capture('failure').catch(()=>{});
  }
  throw e;
} finally {
  await control?.close().catch(()=>{});
  await source?.close().catch(()=>{});
  await server?.close();
  await relay.close();
  rmSync(tmp,{recursive:true,force:true});
  rmSync(web,{recursive:true,force:true});
}
