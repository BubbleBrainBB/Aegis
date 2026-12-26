import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

// The agents chosen for the composer, in the real app and across real restarts:
// three launches on one profile made for this run, which starts with settings
// saved before the choice existed. No task is started, nothing is installed and
// no key is read; agents are only asked for their version and sign-in state.
// Needs dist-electron (npm run transpile:electron). Results:
// output/playwright/composer-agents-restart (report.json and screenshots).
const root = process.cwd();
const out = path.join(root, 'output/playwright/composer-agents-restart');
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
const work = await mkdtemp(path.join(os.tmpdir(), 'aegis-composer-agents-'));
const profile = path.join(work, 'profile');
const project = path.join(work, 'project');
await mkdir(profile);
await mkdir(project);
const OLD_SETTINGS = { 'aegis-onboarding-complete': '1', 'cowork.preferredProvider': 'claude', 'cowork.preferredClaudeModel': 'sonnet', 'cowork.preferredCodexModel': 'kept-model' };
await writeFile(path.join(profile, 'renderer-state.json'), JSON.stringify(OLD_SETTINGS));

const driver = String.raw`
// NODE_OPTIONS reaches the launcher too; only Electron's main process runs this.
if(process.versions.electron&&process.type==='browser'){delete process.env.NODE_OPTIONS;setImmediate(drive)}
function drive(){
 const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
 const {app,BrowserWindow}=require('electron');
 const {QA_LAUNCH:launch,QA_OUT:out,QA_PROJECT:project,DEV_SERVER_URL:url,AEGIS_USER_DATA_DIR:profile}=process.env;
 const old=JSON.parse(process.env.QA_OLD_SETTINGS);
 const delay=ms=>new Promise(r=>setTimeout(r,ms));
 const stored=()=>JSON.parse(fs.readFileSync(path.join(profile,'renderer-state.json'),'utf8'));
 const report={launch};
 app.whenReady().then(async()=>{
  // The folder may be written with or without /private in front.
  assert.equal(fs.realpathSync(app.getPath('userData')),fs.realpathSync(profile),'the isolated profile');
  const find=async test=>{for(let i=0;i<600;i++){const win=BrowserWindow.getAllWindows().find(w=>!w.isDestroyed()&&w.webContents.getURL().startsWith(url)&&test(w));if(win)return win;await delay(100)}throw Error('The window never opened')};
  const on=win=>{
   const js=code=>win.webContents.executeJavaScript(code,true);
   const until=async(code,label)=>{for(let i=0;i<300;i++){if(await js(code).catch(()=>false))return;await delay(100)}await shot('failed-'+launch);throw Error('Timed out: '+label)};
   const shot=async name=>{await delay(300);fs.writeFileSync(path.join(out,name+'.png'),(await win.webContents.capturePage()).toPNG())};
   return {js,until,shot};
  };
  const win=await find(w=>!/sessionWindow|computer-use/.test(w.webContents.getURL()));
  win.setSize(1280,800);win.show();
  const {js,until,shot}=on(win);
  await until('!!window.electron&&document.querySelector("#root")?.childElementCount>0','the app');
  await js('import("/src/ui/store/useAppStore.ts").then(m=>{window.qaStore=m.useAppStore;return true})');
  await until('window.qaStore.getState().sessionsLoaded','the tasks');await delay(3000);
  const providers=async()=>{await js('qaStore.getState().setActiveSettingsTab("providers");qaStore.getState().setShowSettings(true)');await until('document.querySelectorAll("[data-agent]").length===13','the Providers table')};
  const checked=()=>js('[...document.querySelectorAll(".agent-pick[aria-checked=true]")].map(e=>e.closest("[data-agent]").dataset.agent)');
  const pick=id=>js('document.querySelector("[data-agent='+id+'] [role=checkbox]").click()');
  const newTask=()=>js('qaStore.getState().setShowSettings(false);qaStore.setState({activeWorkspace:"chat",activeSessionId:null,showNewSession:true})');
  const onAgent=(name,label,view={until})=>view.until('document.querySelector("[data-composer-control=model]")?.title.startsWith('+JSON.stringify(name)+')',label);

  if(launch==='1'){
   await providers();
   assert.equal((await checked()).length,13,'settings from before the choice show every agent');
   assert.equal('aegis.composerHiddenAgents' in stored(),false,'looking stores nothing');
   // Each row says what the app's own check says.
   await until('![...document.querySelectorAll(".agent-status")].some(e=>e.textContent==="Checking…")','the checks');
   const entries=(await js('window.electron.getAgentRuntimeDirectory()')).entries;
   const says={ready:['Ready'],login_required:['Not signed in','No API key'],not_installed:['Not installed'],error:['Check failed']};
   report.agents=await js('[...document.querySelectorAll("[data-agent]")].map(e=>[e.dataset.agent,e.querySelector(".agent-status").textContent])');
   for(const [id,status] of report.agents){const {state}=entries.find(e=>e.provider===id);assert(says[state].includes(status),id+' is '+state+' and says '+status)}
   await shot('1-first-launch');
   await pick('claude');await pick('grok');
   await newTask();await onAgent('Codex','a new task on the first agent shown');
   // A conversation on the agent now hidden, for the next launch.
   const db=new (require(process.env.QA_SQLITE))(path.join(profile,'sessions.db'));const now=Date.now();
   db.prepare('INSERT INTO sessions (id,title,provider,model,status,cwd,project_cwd,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run('qa-task','Rename the settings page','claude','sonnet','completed',project,project,now,now);
   db.prepare('INSERT INTO messages (id,session_id,message_type,source_origin,sort_key,data,created_at) VALUES (?,?,?,?,?,?,?)').run('qa-message','qa-task','user_prompt','aegis',now,JSON.stringify({type:'user_prompt',prompt:'Rename the settings page.',createdAt:now}),now);
   db.close();
  }
  if(launch==='2'){
   assert.deepEqual(JSON.parse(stored()['aegis.composerHiddenAgents']),['claude','grok'],'the choice is in the profile');
   assert.deepEqual(Object.fromEntries(Object.keys(old).map(key=>[key,stored()[key]])),old,'every older setting is as it was');
   await newTask();await onAgent('Codex','a new task on the first agent shown');
   await providers();
   const now=await checked();assert(now.length===11&&!now.includes('claude')&&!now.includes('grok'),'the choice is there after a restart');
   await shot('2-after-restart');
   await js('qaStore.getState().setShowSettings(false);qaStore.setState({showNewSession:false});qaStore.getState().setActiveSession("qa-task")');
   await onAgent('Claude Code','the conversation on its hidden agent');
   assert.equal(await js('qaStore.getState().sessions["qa-task"].model'),'sonnet','and on its model');
   await shot('2-conversation');
   // The same conversation in a window of its own follows a change made here.
   await js('window.electron.openSessionWindow("qa-task")');
   const other=on(await find(w=>w!==win&&w.webContents.getURL().includes('qa-task')));
   await onAgent('Claude Code','the conversation in its own window',other);
   assert.deepEqual(JSON.parse(await other.js('window.electron.rendererState.getItem("aegis.composerHiddenAgents")')),['claude','grok']);
   await providers();await js('document.querySelector(".agents-show-all").click()');
   assert.equal((await checked()).length,13);
   await other.until('window.electron.rendererState.getItem("aegis.composerHiddenAgents")==="[]"','the other window hearing of it');
  }
  if(launch==='3'){
   assert.equal(stored()['aegis.composerHiddenAgents'],'[]');
   await providers();assert.equal((await checked()).length,13,'every agent is back after a restart');
   await newTask();await onAgent('Claude Code','a new task on the last agent used');
   await shot('3-show-all');
  }
  report.ok=true;
 }).catch(error=>{report.ok=false;report.error=error.stack||String(error);console.error(error)}).finally(()=>{
  fs.writeFileSync(path.join(out,'launch-'+launch+'.json'),JSON.stringify(report,null,2));
  // Quitting the normal way, so this also checks that the choice is saved then.
  setTimeout(()=>app.exit(report.ok?0:1),8000);
  app.quit();
 });
}
`;

let server;
try {
  await writeFile(path.join(work, 'driver.cjs'), driver);
  // Own dep cache: sharing node_modules/.vite breaks a running dev server.
  server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), cacheDir: path.join(work, 'vite-cache'), server: { host: '127.0.0.1', port: 0, strictPort: false, watch: { ignored: ['**/.aegis-design-qa/**', '**/output/**'] } } });
  await server.listen();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(AEGIS_|CLAUDECODE$|CLAUDE_CODE_|CLAUDE_AGENT_SDK|ELECTRON_RUN_AS_NODE$)/.test(key)));
  Object.assign(env, {
    AEGIS_USER_DATA_DIR: profile,
    DEV_SERVER_URL: server.resolvedUrls.local[0],
    NODE_OPTIONS: `--require ${path.join(work, 'driver.cjs')}`,
    QA_OUT: out, QA_SQLITE: path.join(root, 'node_modules/better-sqlite3'), QA_PROJECT: project, QA_OLD_SETTINGS: JSON.stringify(OLD_SETTINGS),
    // Nothing is written to the agents' own settings, and no Kimi server starts.
    KIMI_CODE_HOME: path.join(work, 'kimi'), KIMI_CODE_PATH: '/usr/bin/false', AEGIS_KIMI_LEGACY_MCP_PATH: path.join(work, 'kimi-legacy.json'),
    AEGIS_CODEX_USER_CONFIG_PATH: path.join(work, 'codex-user.toml'), AEGIS_CODEX_MCP_CONFIG_PATH: path.join(work, 'codex-mcp.toml'),
    AEGIS_BROWSER_USE_TEST_MODE: '1',
  });
  for (const launch of ['1', '2', '3']) {
    await new Promise((resolve, reject) => {
      const child = spawn(path.join(root, 'node_modules/.bin/electron'), ['.'], { cwd: root, env: { ...env, QA_LAUNCH: launch }, stdio: 'inherit' });
      const timeout = setTimeout(() => { child.kill(); reject(new Error(`Launch ${launch} timed out`)); }, 150_000);
      child.on('error', reject);
      child.on('exit', () => { clearTimeout(timeout); resolve(); });
    });
    const report = JSON.parse(await readFile(path.join(out, `launch-${launch}.json`), 'utf8'));
    if (!report.ok) throw new Error(`Launch ${launch}: ${report.error}`);
    console.log(`Launch ${launch}: ok`);
  }
  console.log('PASS: the agents chosen for the composer are kept across restarts');
} finally {
  await server?.close();
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
