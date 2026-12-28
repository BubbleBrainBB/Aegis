import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { existsSync, readFileSync, copyFileSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { MainBotStore, type MainBotDb } from '../../src/electron/libs/main-bot/store';
import { MainBotService, type MainBotHost } from '../../src/electron/libs/main-bot/service';
import { recoverReportSources, reportedTurn, scopeReportPage } from '../../src/electron/libs/main-bot/report-images';
import { PictureFiles, digest, offerPictureOutbox, removeTaskPictures } from '../../src/electron/remote/picture-files';
import { pictureScopes } from '../../src/ui/utils/picture-scopes';
import { uniquePictures, messagePictures, pictureLinks, type TaskPicture } from '../../src/shared/remote/pictures';
import { projectMessages } from '../../src/shared/remote/projection';
import type { StreamMessage } from '../../src/shared/types';

import { PictureClient, type PictureConnection } from '../../src/electron/remote/picture-client';
import { extractGeneratedMediaFromMessages } from '../../src/ui/utils/generated-media';

const id = 'rh-abcdef123456-22222222-2222-4222-8222-222222222222';
const old = { type:'user_prompt', prompt:'Task report: Local', workflowPrompt:'follow-up', createdAt:10 } as const;
const answer = {type:'assistant', message:{content:[{type:'text', text:'[image](</tmp/failure.png>) [file](</tmp/result.txt>)'}]}} as StreamMessage;
const database = () => {
  const db = new DatabaseSync(':memory:');
  const store = new MainBotStore(db as unknown as MainBotDb);
  return {db, store};
};
test('B1 old local report after another delivery and rename still renders local links and gallery', () => {
  const {db,store}=database();
  db.prepare('INSERT INTO main_bot_dispatches(task_id,title,device,report_at,report_read_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
    .run('local','Local','Mac',8,11,1,11);
  store.setDispatchReport('local',{status:'completed',gist:'again',at:20});
  db.exec("UPDATE main_bot_dispatches SET title='Renamed'");
  const loaded = recoverReportSources(db as unknown as MainBotDb,[old,answer]);
  assert(!pictureScopes(loaded).has(1));
  assert(!pictureScopes(scopeReportPage(db as unknown as MainBotDb,[answer],old)).has(0));
  db.close();
});
test('B1 local delivery carries explicit origin even if a remote task shares the title', async () => {
  const {db,store}=database();
  db.prepare('INSERT INTO main_bot_dispatches(task_id,title,device,report_at,report_read_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
    .run(id,'Local','Paired',8,11,1,11);
  store.arm({taskId:'local',title:'Local',device:'Mac',at:1});
  store.setReport('local',{status:'completed',text:'Done',at:9});
  let sent: StreamMessage | undefined;
  const svc = new MainBotService(store, {main:()=>({id:'main',busy:false}), tasks:()=>[],devices:()=>[],now:()=>10,
    tellMain: async (prompt:string,_text:string,reportPictures?:TaskPicture[]|null)=>{
      sent=JSON.parse(JSON.stringify({...old,prompt,reportPictures}));return true;
    }} as unknown as MainBotHost,{} as never);
  assert(await svc.deliver());
  assert.equal(sent?.reportPictures,null);
  assert(!pictureScopes(recoverReportSources(db as unknown as MainBotDb,[sent!,answer])).has(1));
  assert(pictureScopes(recoverReportSources(db as unknown as MainBotDb,[old,answer])).has(1));
  db.close();
});
const base = {sessionId:id,device:'Mac',name:'Frame'};
const hash = (i:number)=>i.toString(16).padStart(64,'0');
const frames = Array.from({length:60},(_,i)=>({...base,attachmentId:'cu:'+hash(i)}));
const final = {...base,path:'/tmp/failure.png',messageId:'final',name:'Failure'};
test('B2 retain final answer and newest screenshots, including combined deliveries', () => {
  const {pictures}=reportedTurn([{role:'tool',text:'',pictures:frames},{role:'assistant',text:'Done',pictures:[final]}]);
  assert.equal(pictures.length,40);
  assert(pictures.some(p=>p.path===final.path));
  assert(pictures.some(p=>p.attachmentId===frames[59].attachmentId));
  assert(!pictures.some(p=>p.attachmentId===frames[0].attachmentId));
  const second=id.replace('abcdef','111111');
  const combined=uniquePictures([...pictures,...pictures.map(p=>({...p,sessionId:second}))]);
  assert.equal(combined.length,40);
  for(const task of [id,second]) {
    assert(combined.some(p=>p.sessionId===task && p.path===final.path));
    assert.equal(combined.filter(p=>p.sessionId===task).length,20);
  }
});
test('B2 CU and inline copy deduplicate only within one task', () => {
  const both=frames.slice(0,21).flatMap((f,i)=>[f,{...base,attachmentId:'pic:'+hash(i)+'.png'}]);
  assert.equal(uniquePictures(both).length,21);
  assert.equal(uniquePictures([both[0],{...both[1],sessionId:'another'}]).length,2);
});
for (const dir of new Set(['/tmp',tmpdir()])) test('B3 picker accepts both directory spellings under '+dir, async () => {
  const root=mkdtempSync(join(dir,'picture-qa-'));
  try {
    const file=join(root,'failure.png');
    copyFileSync('build/icon.png',file);
    const real=realpathSync(file);
    let selected=file;
    const files=new PictureFiles(join(realpathSync(root),'private'),async()=>selected);
    for (const hint of [file,real]) for(const path of [file,real]) {
      selected=path;
      assert.match(await files.approve('task',hint+path,hint,'','peer','task',()=>true),/^pic:/);
    }
    selected=join(root,'alias.png');
    symlinkSync(file,selected);
    await assert.rejects(files.approve('task','fake',selected,'','peer','task',()=>true),/INVALID_IMAGE/);
    await assert.rejects(files.approve('task','other',file,'','peer','task',()=>true),/SCOPE_DENIED/);
  } finally {rmSync(root,{recursive:true,force:true});}
});

test('A1 mixed queues deliver separately and retain the other group until next idle', async () => {
  const {store,db}=database();
  for (const taskId of ['local',id]) {
    store.arm({taskId,title:'Same title',device:'Mac',at:1});
    store.setReport(taskId,{status:'completed',text:'Done',at:2,pictures:taskId===id?[final]:undefined});
  }
  const deliveries: (TaskPicture[]|null)[]=[];
  const svc = new MainBotService(store, {main:()=>({id:'main',busy:false}),tasks:()=>[],devices:()=>[],now:()=>10,
    tellMain: async (_prompt:string,_text:string,pictures:TaskPicture[]|null)=>{deliveries.push(pictures);return true;}
  } as unknown as MainBotHost,{} as never);
  assert(await svc.deliver());
  assert.equal(store.all().length,1);
  assert(await svc.deliver());
  assert.equal(store.all().length,0);
  assert.equal(deliveries.length,2);
  assert(deliveries.includes(null));
  assert.deepEqual(deliveries.find(Array.isArray),[final]);
  db.close();
});

test('A2 only known unrestricted execution modes get an external outbox suggestion', () => {
  for(const provider of ['claude','codex']) {
    assert(offerPictureOutbox(provider,'fullAccess','execute'));
    for(const access of ['default','auto','defaultPermissions',undefined]) assert(!offerPictureOutbox(provider,access,'execute'));
    assert(!offerPictureOutbox(provider,'fullAccess','plan'));
  }
  assert(!offerPictureOutbox('unknown','fullAccess','execute'));
});

test('A3 delivered image, parentheses, inline path, home expansion and cancellation', async () => {
  const paths=pictureLinks('[x](/tmp/output(2).png) `~/shot.jpg`\n<deliver-assets>\n<media type="image" src="/tmp/a b.png" />\n</deliver-assets>');
  assert.deepEqual(paths.map(p=>p.path),['/tmp/output(2).png','~/shot.jpg','/tmp/a b.png']);
  const files=new PictureFiles('unused',async (_,__,expected)=>{
    assert.equal(expected,join(homedir(),'shot.jpg'));
    return undefined;
  });
  await assert.rejects(files.approve('task','m','~/shot.jpg','/different','peer','title',()=>true),/IMPORT_CANCELLED/);
  assert.equal(pictureLinks('[secret](</etc/passwd>) ![web](https://example.org/img.png)').length,0);
});

test('A4 generated gallery preserves the producing message, even with an identical answer link',()=>{
  const generated = {type:'assistant',uuid:'generated',message:{content:[{type:'tool_use',name:'image_gen',id:'t',
    input:{__aegisGeneratedMedia:[{path:final.path,kind:'image'}]}}]}} as StreamMessage;
  const turn=projectMessages([generated,answer]).map(m=>({...m.raw as StreamMessage,remotePictures:messagePictures(m,id,'Mac')}));
  assert.equal(turn[1].remotePictures[0].path,final.path);
  const [item]=extractGeneratedMediaFromMessages(turn,{identity:'path'});
  assert.equal(item.remotePicture?.messageId,'generated');
  assert.equal(item.remotePicture?.sessionId,id);
});

test('A5 catalog uses source time, offline key stays stable and excessive offset fails closed',async()=>{
  const root=mkdtempSync(join(tmpdir(),'catalog-'));
  try {
    const client=new PictureClient(root,()=>root);
    const conn:PictureConnection={host:'abcdef123456',session:'task',status:()=> 'online',serverOffsetMs:5000,
      request:async request=>{ assert.equal(request.before,15000);return [final]; }};
    const online=await client.catalog(conn,10000,'Mac');
    assert.equal(online.length,1);
    assert.deepEqual(await client.catalog({...conn,serverOffsetMs:0,status:()=> 'offline'},10000,'Mac'),online);
    await assert.rejects(client.catalog({...conn,serverOffsetMs:600000},10000,'Mac'),/CLOCK_SKEW/);
  } finally {rmSync(root,{recursive:true,force:true});}
});

test('A6 delete only the target task, never traverse a redirected folder',()=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'delete-pictures-')));
  try {
    const files=new PictureFiles(root,async()=>undefined);
    const data=readFileSync('build/icon.png','base64');
    const pic=files.inline('one',data,'image/png')!;
    files.inline('two',data,'image/png');
    removeTaskPictures(root,'one');
    assert(!files.lookup('one',pic.id));
    symlinkSync(join(root,digest('two')),join(root,digest('one')));
    removeTaskPictures(root,'one');
    assert(files.lookup('two',pic.id));
  } finally {rmSync(root,{recursive:true,force:true});}
});

test('A7 projecting CU with duplicate inline frame produces a single reference and no extra file',()=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'duplicate-')));
  try {
    const files=new PictureFiles(root,async()=>undefined);
    const bytes=readFileSync('build/icon.png'),sha256=digest(bytes);
    const raw={type:'user',message:{content:[{type:'tool_result',tool_use_id:'tool',mediaRefs:[{sessionId:'task',sha256}],
      content:[{type:'image',source:{media_type:'image/png',data:bytes.toString('base64')}}]}]}} as unknown as StreamMessage;
    for(let i=0;i<2;i++) {
      const [message]=projectMessages([raw],(data,mime,frames)=>files.inline('task',data,mime,frames));
      assert.equal(message.inlinePictures,undefined);
      assert.deepEqual(messagePictures(message,id,'Mac').map(p=>p.attachmentId),['cu:'+sha256]);
      assert(!existsSync(join(root,digest('task'))));
    }
    const inline=files.inline('task',bytes.toString('base64'),'image/png');
    assert(inline && files.lookup('task',inline.id));
  } finally {rmSync(root,{recursive:true,force:true});}
});

test('A8 never offer import of another device’s path through a forwarded report',()=>{
  for(const prompt of [old,{...old,reportPictures:[final]},{...old,reportPictures:[]}]) {
    const projected=projectMessages([prompt,answer,{type:'user_prompt',prompt:'next'},answer]);
    assert.equal(projected[1].foreignPictures,true);
    assert.deepEqual(messagePictures(projected[1],id,'Relay'),[]);
    assert.equal(messagePictures(projected[3],id,'Relay').length,1);
    assert(!JSON.stringify(projected).includes(id));
  }
  assert.equal(messagePictures(projectMessages([{...old,reportPictures:null},answer])[1],id,'Mac').length,1);
});

test('N2 repeated final CU frame survives 40 slots with original CU identity', () => {
  const last = {...base, attachmentId:'pic:'+hash(0)+'.png'};
  for (const repeated of [[frames[0]], [frames[0], last], [last]]) {
    const kept = uniquePictures([...frames, ...repeated]);
    assert.equal(kept.length, 40);
    assert.equal(kept.at(-1)?.attachmentId, frames[0].attachmentId);
    assert(!kept.some(p => p.attachmentId === frames[1].attachmentId));
  }
});

test('N5 a page beginning with steer inherits report scope only until the next real opener', () => {
  const {db} = database();
  const steer = {type:'user_prompt',prompt:'also check',steer:true} as const;
  for (const refs of [[final], []]) {
    const opener = {...old, reportPictures:refs};
    const page = scopeReportPage(db as unknown as MainBotDb,
      [steer,answer,{type:'user_prompt',prompt:'local'},answer],opener);
    const scopes = pictureScopes(page);
    assert.deepEqual(scopes.get(0), refs);
    assert.deepEqual(scopes.get(1), refs);
    assert(!scopes.has(3));
    assert.deepEqual(pictureScopes([opener,...page]).get(2),refs);
  }
  db.close();
});

test('N6 steers do not cut off earlier frames or replace original request', () => {
  const summary = reportedTurn([
    {role:'tool',text:'',pictures:[frames[0]]},
    {role:'user',text:'original'},
    {role:'tool',text:'',pictures:[frames[1]]},
    {role:'user',text:'check more',steer:true},
    {role:'assistant',text:'done',pictures:[final]},
  ]);
  assert.equal(summary.asked,'original');
  assert.deepEqual(summary.pictures,[frames[1],final]);
  assert.equal(summary.reply,'done');
});

test('N7 incidental code names yield to actual frames, tool attachments and Markdown links', () => {
  const text = '[critical](</tmp/failure.png>) ' + frames.map((_,i)=>'`/tmp/name'+i+'.png`').join(' ');
  const mentions = messagePictures({role:'assistant',id:'answer',text},id,'Mac');
  const tool = {...base,path:'/tmp/name0.png',attachmentId:'tool'};
  const kept = uniquePictures([...frames.slice(0,5),tool,...mentions]);
  assert.equal(kept.length,40);
  assert.equal(kept.filter(p=>p.attachmentId?.startsWith('cu:')).length,5);
  assert.equal(kept.filter(p=>p.attachmentId==='tool').length,1);
  assert(kept.some(p=>p.name==='critical'));
  assert(kept.some(p=>p.path==='/tmp/name59.png'));
  assert.equal(mentions.filter(p=>p.referenced).length,1);
});

test('N4 legacy get_task evidence only disables local access, never grants a path or device', () => {
  const {db} = database();
  const opener = {type:'user_prompt',prompt:'which screenshot?'} as const;
  const result = (task: string) => ({type:'user',message:{content:[{
    type:'tool_result',tool_use_id:'get',content:JSON.stringify({id:task,lastReply:'`/tmp/failure.png`'}),
  }]}} as StreamMessage);
  const call = {type:'assistant',message:{content:[
    {type:'tool_use',name:'mcp__aegis-sessions__get_task',input:{task:'aegis://sessions/'+id},id:'get'},
  ]}} as StreamMessage;
  for (const evidence of [call,result(id)]) {
    const page = scopeReportPage(db as unknown as MainBotDb,[opener,evidence,answer,opener,result('#1'),answer]);
    assert.deepEqual(pictureScopes(page).get(2),[]);
    assert.equal(projectMessages(page)[2].foreignPictures,true);
    assert(!pictureScopes(page).has(5));
  }
  db.close();
});

test('N4 get_task binds only the resolved remote session, including empty results and stale calls',async()=>{
  const {db,store}=database();
  const seen: TaskPicture[][]=[];
  const host = {
    tasks:()=>[{id,title:'Remote',deviceId:'host'},{id:'local',title:'Local',deviceId:null}],
    now:Date.now,
    pictureSink:()=> (pictures:TaskPicture[])=>{seen.push(pictures);return true;},
    lastTurn:async()=>({reply:'done',asked:'check',pictures:[final,{...final,sessionId:'wrong'}]}),
  };
  const service = new MainBotService(store,host as unknown as MainBotHost,{} as never);
  assert((await service.getTask({task:'Local'})).ok);
  assert.deepEqual(seen,[]);
  assert((await service.getTask({task:'Remote'})).ok);
  assert.deepEqual(seen,[[final]]);
  host.lastTurn=async()=>{throw Error('offline');};
  assert((await service.getTask({task:id})).ok);
  assert.deepEqual(seen,[[final],[]]);
  host.pictureSink=()=>()=>false;
  assert(!(await service.getTask({task:id})).ok);
  db.close();
});

test('F1 main bot retains only unambiguous report paths across ordinary turns and recap', () => {
  const local = {type:'user_prompt',prompt:'Show a local picture'} as const;
  const ask = {type:'user_prompt',prompt:'Show it again'} as const;
  const report = {...old,reportPictures:[final]};
  const other = {...final,sessionId:id.replace('abcdef','111111')};
  const scopes = pictureScopes([local, answer, report, answer, ask, answer,
    {...ask,reportPictures:[]}, answer, {...old,reportPictures:null}, answer,
    {...report,reportPictures:[other]}, answer, ask, answer, {...ask,reportPictures:[final]}, answer],true);
  assert(!scopes.has(1),'pure local chat');
  assert.deepEqual(scopes.get(5),[final],'context-only follow-up');
  assert.deepEqual(scopes.get(7),[final],'a lookup returning no new references keeps known scope');
  assert(!scopes.has(9),'explicit local report');
  assert.deepEqual(scopes.get(13),[],'never choose between same paths on different devices');
  assert.deepEqual(scopes.get(15),[final],'explicit get_task result wins');
  assert.deepEqual(pictureScopes([{...report,reportPictures:[]},ask,answer],true).get(2),[]);
  assert.deepEqual(pictureScopes([report,{type:'system',subtype:'context_refreshed'},ask,answer] as StreamMessage[],true).get(3),[final]);
});

test('F1 list_handed_out and read_conversation fence remote text without granting any attachment', () => {
  const {db,store}=database();
  store.record({taskId:id,title:'Remote',device:'Remote',agent:'codex',goal:'check',project:null,origin:'started',at:1});
  store.setDispatchReport(id,{status:'completed',gist:final.path,at:2});
  const seen: TaskPicture[][]=[];
  const host = {
    tasks:()=>[],now:()=>5,pictureSink:()=> (pictures:TaskPicture[])=>{seen.push(pictures);return true;},
    conversation:()=>[{who:'you',at:3,seq:1,text:final.path,remote:true}],
  };
  const svc=new MainBotService(store,host as unknown as MainBotHost,{} as never);
  assert(svc.listHandedOut().ok);
  assert(svc.readConversation({query:'failure'}).ok);
  assert(svc.readConversation({around:1}).ok);
  assert(svc.readConversation().ok);
  assert.deepEqual(seen,[[],[],[],[]]);
  assert(svc.listHandedOut({goal:'missing'}).ok);
  assert(svc.readConversation({query:'missing'}).ok);
  assert.equal(seen.length,4);
  db.close();
});
