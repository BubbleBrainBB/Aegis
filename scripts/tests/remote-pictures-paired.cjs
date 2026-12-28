// The two processes launched by remote-pictures-paired.test.mjs use separate, disposable profiles.
const { app, BrowserWindow, ipcMain } = require('electron');
const { join } = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const root = process.env.PICTURE_PROFILE;
assert(root && fs.existsSync(join(root, '.fixture')));
app.setPath('userData', root);
const downloads = join(root, 'Downloads');
fs.mkdirSync(downloads);
app.setPath('downloads', downloads);
const dist = join(__dirname, '../../dist-electron');
const remote = name => require(join(dist, 'electron/remote', name));
const shared = name => require(join(dist, 'shared/remote', name));
const task = '22222222-2222-4222-8222-222222222222';
const inlineTask = '55555555-5555-4555-8555-555555555555';
const longTask = '44444444-4444-4444-8444-444444444444';
const sessions = require(join(dist, 'electron/libs/session-store'));
const qa = global.qa = { root, downloads, events: [], reads: [], attempts: [], requests: [], selections: [] };
const name = 'Test Mac Mini';
const load = file => fs.readFileSync(join(__dirname, '../..', file));
const bytes = load('docs/images/aegis-new-chat.png');
const icon = load('build/icon.png');
const shot = join(downloads, 'sidebar-first', 'failure.png');
fs.mkdirSync(join(downloads, 'sidebar-first'));
fs.writeFileSync(shot, process.env.PICTURE_ROLE === 'source' ? bytes : icon);

async function source() {
  remote('relay-auth').machineName = () => name;
  const { RemoteGateway } = remote('gateway');
  const { RemoteJournal } = remote('journal');
  const { PictureFiles, pictureOutbox } = remote('picture-files');
  const { attachmentPreview } = remote('attachment-preview');
  const { projectMessages } = shared('projection');
  const folder = join(root, 'pictures');
  const outbox = pictureOutbox(folder, task);
  fs.mkdirSync(outbox, { recursive: true });
  const automatic = join(outbox, 'automatic.png');
  // A distinct, valid PNG so mixing up two authorized images also fails the byte comparison.
  const { nativeImage } = require('electron');
  const original = nativeImage.createFromBuffer(bytes);
  const pixels = original.toBitmap();
  for (let i=0; i<pixels.length; i+=4) {
    for (let c=0; c<3; c++) pixels[i+c] = 255-pixels[i+c];
  }
  const other = nativeImage.createFromBitmap(pixels, original.getSize()).toPNG();
  fs.writeFileSync(automatic, other);
  qa.automatic = automatic;
  const { importAttachmentBytes } = require(join(dist, 'electron/libs/file-attachments'));
  const { persistComputerUseMedia, resolveComputerUseArtifact } = require(join(dist, 'electron/libs/codex-computer-use'));
  const mediaTask = sessions.createSession({title:'Tool images',cwd:root}).id;
  const tool = await importAttachmentBytes('tool.png', icon);
  const { mediaRefs } = persistComputerUseMedia({userDataDir: root, sessionId: mediaTask,
    payload: 'data:image/png;base64,' + bytes.toString('base64')});
  assert.equal(mediaRefs.length, 1);
  const hint = process.platform === 'darwin' ? shot.replace(/^\/private\/(var|tmp)\//,'/$1/') : shot;
  assert.equal(fs.realpathSync(hint),shot);
  const files = new PictureFiles(folder, async (requester, title, expected) => {
    qa.selections.push([requester, title, expected === hint]);
    return qa.choice === 'allow' ? shot : qa.choice === 'wrong' ? automatic : undefined;
  });
  const now = Date.now();
  const transcript = [
    { type: 'user_prompt', prompt: '检查侧栏抽屉，返回首次失败截图和复测截图。', createdAt: now - 2000 },
    { type: 'assistant', uuid: 'answer', createdAt: now - 1000, message: { content: [{ type: 'text',
      text: '首次测试未通过。[首次失败截图](<' + hint + '>)\n\n复测记录\n\n![复测截图](<' + automatic + '>)' }] } },
  ];
  // Content IDs are hashes. Give this inline image bytes absent from the first task.
  const inline = original.resize({width: 850}).toPNG();
  fs.writeFileSync(join(root,'inline.png'), inline);
  const media = [
    { type: 'user_prompt', prompt: 'Verify images', createdAt: now - 3000 },
    { type: 'user', uuid: 'tool', createdAt: now - 2000, message: {content: [
      {type:'tool_result', tool_use_id:'t', content:'', images:[tool], mediaRefs},
    ]}},
    { type: 'assistant', uuid: 'image', createdAt: now - 1000, message: {content: [
      {type:'image', source:{type:'base64',media_type:'image/png',data:inline.toString('base64')}},
    ]}},
  ];
  // Exercise the real SQLite copy path twice. A foreign frame present in a
  // different session must not be imported by a forged transcript entry.
  const foreign = persistComputerUseMedia({userDataDir:root,sessionId:task,
    payload:'data:image/png;base64,'+other.toString('base64')}).mediaRefs[0];
  sessions.addMessage(mediaTask, {...media[1],message:{content:[{...media[1].message.content[0],
    mediaRefs:[...mediaRefs,foreign,{...mediaRefs[0],sha256:'a'.repeat(64)}]}]}});
  const fork = sessions.createSession({title:'Fork',cwd:root}).id;
  const handoff = sessions.createSession({title:'Handoff',cwd:root}).id;
  sessions.copySessionHistory(mediaTask,fork);
  sessions.copySessionHistory(fork,handoff);
  sessions.setSessionHandoff(handoff,'claude',fork);
  const copies = new Map();
  for (const id of [fork,handoff]) {
    const history=sessions.getSessionHistory(id);
    const refs=history[0].message.content[0].mediaRefs;
    assert.deepEqual(refs,[{...mediaRefs[0],sessionId:id}]);
    assert(resolveComputerUseArtifact(root,id,refs[0].sha256).bytes.equals(bytes));
    assert.equal(resolveComputerUseArtifact(root,id,foreign.sha256),null);
    copies.set(id,history);
  }
  const inlineTurn = [transcript[0],{type:'assistant',uuid:'inline-paths',createdAt:now-1000,message:{content:[
    {type:'text',text:'未授权的原图 `'+hint+'` 和 `~/Downloads/sidebar-first/failure.png`。'},
  ]}}];
  const many = [transcript[0]];
  const baseIcon = nativeImage.createFromBuffer(icon);
  for (let n = 0; n < 45; n++) {
    const data = baseIcon.resize({width:64+n}).toPNG().toString('base64');
    const { mediaRefs } = persistComputerUseMedia({userDataDir: root, sessionId: longTask, payload:'data:image/png;base64,'+data});
    many.push({type:'user',uuid:'cu'+n,createdAt:now-1900+n,message:{content:[
      {type:'tool_result',tool_use_id:'tool'+n,mediaRefs,content:[{type:'image',source:{media_type:'image/png',data}}]},
    ]}});
  }
  qa.firstHash = many[1].message.content[0].mediaRefs[0].sha256;
  many.push({...many[1],uuid:'repeat',createdAt:now-1500});
  many.push({type:'user_prompt',prompt:'Also check this',steer:true,createdAt:now-1300});
  many.push({type:'assistant',uuid:'last',createdAt:now-1000,message:{content:[
    {type:'text',text:'[Critical](<'+hint+'>) '+Array.from({length:50},(_,i)=>'`file'+i+'.png`').join(' ')},
  ]}});
  const journal = new RemoteJournal(join(root, 'qa-journal'), x => x, x => x);
  const gateway = qa.gateway = new RemoteGateway(journal, {
    environment: 'fixture', lan: false,
    projects: () => [{ id: 'p', name: 'QA', path: join(root, 'project'), isRepo: false }],
    sessions: () => [{ id: task, projectId: 'p', title: '侧栏回归验证', provider: 'codex', status: 'idle', updatedAt: now, runId: null },
      ...[fork,handoff].map(id=>({id,title:id===fork?'Fork':'Handoff',projectId:'p',provider:'codex',status:'idle',updatedAt:now-3,runId:null})),
      { id: inlineTask, projectId:'p', title:'Inline paths', provider:'codex', status:'idle', updatedAt:now-4, runId:null },
      { id: longTask, projectId:'p', title:'Long CU', provider:'codex', status:'idle', updatedAt:now-2, runId:null },
      { id: mediaTask, projectId:'p', title:'Tool images', provider:'codex', status:'idle', updatedAt: now-1, runId:null }],
    imageReadable: (path, id) => path === tool.path && id === tool.id,
    computerUseFrame: (id, hash) => resolveComputerUseArtifact(root, id, hash),
    history: id => projectMessages(id === task ? transcript : id === inlineTask ? inlineTurn : id === mediaTask ? media : id === longTask ? many : copies.get(id) ?? [], (data, mime, frames) => files.inline(id, data, mime, frames)),
    pictures: files, attachmentPreview,
    confirm: async (peer, id) => { qa.confirmed = peer; return peer === 'Test controller' && Boolean(id); },
  });
  const dispatch = gateway.dispatch.bind(gateway);
  gateway.dispatch = async (request, ...args) => {
    const response = await dispatch(request, ...args);
    if (request.method.startsWith('attachment.')) qa.requests.push([request.method, request.offset, response.error || 'ok']);
    return response;
  };
  await gateway.configure(process.env.PICTURE_RELAY);
}

function controller() {
  const { RemoteHostBridge } = remote('host-bridge');
  const crypto = remote('secure-channel.cjs');
  const { PictureClient } = remote('picture-client');
  const { MainBotService } = require(join(dist, 'electron/libs/main-bot/service'));
  const { MainBotStore } = require(join(dist, 'electron/libs/main-bot/store'));
  const { reportedTurn, recoverReportSources } = require(join(dist, 'electron/libs/main-bot/report-images'));
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(join(root, 'reports.db'));
  const store = new MainBotStore(db);
  const bridge = qa.bridge = new RemoteHostBridge({
    load: () => ({ hosts: [] }), save() {}, environment: 'fixture', crypto, createIdentity: crypto.createIdentity,
    name: 'Test controller', emit: e => qa.events.push(e), listChanged() {},
    pictures: new PictureClient(join(root, 'cache'), () => app.getPath('downloads')),
  });
  qa.lookup = async id => {
    const main = sessions.createSession({title:'Test main',cwd:root}).id;
    assert.equal(sessions.mainBotPictureSink(main),null);
    sessions.setSessionRole(main,'main');
    const prompt={type:'user_prompt',prompt:'再给我看一下失败截图',createdAt:Date.now()};
    sessions.addMessage(main,prompt);
    sessions.addMessage(main,{type:'user_prompt',steer:true,prompt:'原图',createdAt:prompt.createdAt+1});
    let update;
    const service = new MainBotService(store, {
      tasks:()=>[{id,title:'Sidebar',deviceId:'host',device:name,agent:'Codex',updatedAt:Date.now(),state:'idle'}],
      now:Date.now, lastTurn:async key=>reportedTurn(await bridge.read(key)),
      pictureSink:()=>{
        const bind=sessions.mainBotPictureSink(main);
        return pictures=>Boolean(update=bind(pictures));
      }
    },{});
    const lookup=await service.getTask({task:'Sidebar'});
    assert(lookup.ok && JSON.parse(lookup.text).lastReply.includes('failure.png'));
    const [saved,steer]=sessions.getSessionHistory(main);
    assert.deepEqual(saved.reportPictures,update.reportPictures);
    assert(!steer.reportPictures);
    const delayed=sessions.mainBotPictureSink(main);
    sessions.addMessage(main,{type:'user_prompt',prompt:'local',createdAt:prompt.createdAt+2});
    assert.equal(delayed([]),null);
    assert.equal(sessions.getSessionHistory(main).at(-1).reportPictures,undefined);
    return {prompt,saved,update};
  };
  qa.localReport = () => {
    db.prepare('INSERT INTO main_bot_dispatches(task_id,title,device,report_at,report_read_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
      .run('local','Local','Mac',1,2,1,2);
    const prompt = {type:'user_prompt',workflowPrompt:'follow-up',prompt:'Task report: Local',createdAt:Date.now(),reportPictures:null};
    store.setDispatchReport('local',{status:'completed',gist:'again',at:3});
    return recoverReportSources(db, [JSON.parse(JSON.stringify(prompt))])[0];
  };
  qa.longTurn = async () => {
    const id=bridge.sessions().find(s=>s.title==='Long CU').id;
    const turn=reportedTurn(await bridge.read(id));
    const catalog=await bridge.catalog(id,Date.now());
    return [turn.pictures,catalog];
  };
  qa.report = async id => {
    const at = Date.now(), title = '侧栏回归验证';
    const service = new MainBotService(store, {
      main: () => ({ id: 'main', busy: false }), tasks: () => [], devices: () => [], now: () => at,
      lastTurn: async key => reportedTurn(await bridge.read(key)),
      tellMain: async (prompt, text, reportPictures) => {
        qa.prompt = { type: 'user_prompt', workflowPrompt: 'follow-up', prompt, createdAt: at, reportPictures };
        return true;
      },
    }, {});
    store.arm({ taskId: id, title, device: name, at });
    await service.onTaskTurnEnded(id, 'completed');
    assert.equal(qa.prompt.reportPictures.length, 2);
    db.prepare('INSERT INTO main_bot_dispatches(task_id,title,device,report_at,report_read_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
      .run(id, title, name, at, at, at, at);
    const { reportPictures, ...legacy } = qa.prompt;
    const [previous] = recoverReportSources(db, [legacy]);
    return { current: qa.prompt, previous };
  };
  ipcMain.handle('remote-hosts', async (_, action, payload) => {
    if (action === 'picture-catalog') return bridge.catalog(payload.sessionId, payload.before);
    if (action === 'picture') {
      const result = await bridge.picture(payload.picture, payload.action);
      qa.attempts.push([payload.action, result.error || (result.cached ? 'cache' : 'ok')]);
      return result;
    }
    if (action === 'agents') return [];
    if (action === 'list') return bridge.list();
    throw Error('Unexpected action ' + action);
  });
  ipcMain.handle('reveal-path', (_,path) => {
    if (qa.allowLocal && path===shot) { qa.localReveal=path; return {ok:true}; }
    qa.reads.push(['reveal-path',path]);
    throw Error('Unexpected local reveal');
  });
  ipcMain.handle('get-project-tree', () => null);
  ipcMain.handle('read-project-file-preview', (_, cwd, path) => {
    if (qa.allowLocal && path===shot) return {kind:'image',dataUrl:'data:image/png;base64,'+icon.toString('base64')};
    qa.reads.push(path);
    throw Error('Unexpected local image');
  });
  for (const key of ['read-attachment-preview', 'read-markdown-image-asset', 'resolve-markdown-image-asset-url',
    'read-project-file', 'resolve-grok-session-file', 'open-path', 'open-external']) {
    ipcMain.handle(key, () => { qa.reads.push(key); throw Error('Unexpected local file access'); });
  }
  for (const [key, value] of Object.entries({'renderer-state:get-all-sync': {}, 'get-ui-resume-state-sync': null,
    'get-window-glass-sync': {supported:false,active:false}, 'save-ui-resume-state-sync': true})) {
    ipcMain.on(key, event => { event.returnValue = value; });
  }
  for (const provider of ['claude','codex','kimi','grok','opencode','pi','bubble','qoder','deepseek','devin','mimo','minimax','antigravity']) {
    ipcMain.handle('get-' + provider + '-model-config', () => ({defaultModel:null,options:[],availableModels:[]}));
  }
  for (const key of ['get-session-user-prompts','get-recent-cwds','list-settled-worktree-sessions','follow-up-list','main-bot-waits']) {
    ipcMain.handle(key, () => []);
  }
  for (const key of ['get-app-preferences','get-session-organization','get-devin-thought-levels','get-minimax-thinking-efforts',
    'get-antigravity-thought-levels','main-bot-workflow-cards','list-sidebar-pull-requests']) {
    ipcMain.handle(key, () => ({sessions:{},sections:[],projectSources:{},levels:[],tasks:[]}));
  }
}
app.whenReady().then(async () => {
  sessions.initialize();
  const sourceRole = process.env.PICTURE_ROLE === 'source';
  if (sourceRole) await source();
  else controller();
  const win = qa.win = new BrowserWindow({width: 1050, height: 820, useContentSize: true, show: false,
    webPreferences: { backgroundThrottling: false, ...sourceRole ? {} : {preload: join(dist,'electron/preload.cjs')} } });
  await win.loadURL('about:blank');
}).catch(e => { console.error(e); app.exit(1); });
