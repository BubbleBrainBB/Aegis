import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';

// Settings → Providers and the composer's agent menu, in the whole app on
// made-up data (providers-settings.browser.tsx). The behaviour is checked at
// three window sizes, then the window itself is: resizing with a row open, page
// zoom, both themes, real clicks on the last row's menu, and a restart of the
// page. Screenshots go to output/playwright/providers-settings.
const root = process.cwd();
await mkdir(path.join(root, '.aegis-design-qa'), { recursive: true });
const tmp = await mkdtemp(path.join(root, '.aegis-design-qa/providers-'));

const main = String.raw`
const {app,BrowserWindow,nativeTheme}=require('electron');
// CI runners have Reduce Motion on; tests expect the default motion preference.
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
app.setPath('userData',path.join(__dirname,'profile'));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({webPreferences:{backgroundThrottling:false},useContentSize:true,width:1280,height:740,show:true});
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const delay=ms=>new Promise(r=>setTimeout(r,ms));
 const js=async code=>{try{return await win.webContents.executeJavaScript(code,true)}catch(error){console.error('Failed evaluation:',code);throw error}};
 const until=async(code,label,tries=200)=>{for(let i=0;i<tries;i++){if(await js(code))return;await delay(50)}throw Error('Timed out: '+(label||code))};
 const shot=async name=>{await delay(250);fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage()).toPNG())};
 const size=async(width,height)=>{win.setContentSize(width,height);await until('innerWidth==='+width,'a window '+width+' wide');await delay(150)};
 // The first load builds the whole app from a cold cache, which takes a slow runner well over ten seconds.
 const open=async query=>{nativeTheme.themeSource=query.includes('dark')?'dark':'light';await win.loadURL(process.env.QA_URL+'?'+query);await until('document.documentElement.dataset.qaReady==="true"','the app',1200);await until('document.querySelector("[data-agent=claude] .agent-status")?.textContent==="Ready"||!document.querySelector(".agents-table")','the directory')};
 // A real click, where the element is on screen.
 const click=async selector=>{
  const at=await js('(()=>{const e='+selector+';e.scrollIntoView({block:"nearest"});const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()');
  win.webContents.sendInputEvent({type:'mouseMove',...at});
  win.webContents.sendInputEvent({type:'mouseDown',...at,button:'left',clickCount:1});
  win.webContents.sendInputEvent({type:'mouseUp',...at,button:'left',clickCount:1});
  await delay(150);
 };
 const row=id=>'document.querySelector("[data-agent='+id+']")';
 const box=id=>row(id)+'.querySelector("[role=checkbox]")';
 const act=id=>row(id)+'.querySelector(".agent-connection button")';
 const withText=(selector,text)=>'[...document.querySelectorAll('+JSON.stringify(selector)+')].find(e=>e.textContent.trim().endsWith('+JSON.stringify(text)+'))';
 const layout=()=>js('(()=>{const pane=document.querySelector(".aegis-settings-panel"),row=document.querySelector("[data-agent=grok]"),name=row.querySelector(".agent-name").getBoundingClientRect(),status=row.querySelector(".agent-status").getBoundingClientRect();return {fits:pane.scrollWidth<=pane.clientWidth&&document.documentElement.scrollWidth<=innerWidth,stacked:status.top>=name.bottom-2,rows:document.querySelectorAll("[data-agent]").length,overlaps:[...document.querySelectorAll(".agent-line")].filter(line=>{const [status,button]=[line.querySelector(".agent-status"),line.querySelector(".agent-connection .agent-btn")].map(e=>e?.getBoundingClientRect());return status?.width&&button&&status.right>button.left&&status.bottom>button.top&&status.top<button.bottom}).map(e=>e.textContent),cut:[...document.querySelectorAll(".agent-name,.agent-status,.agent-btn")].filter(e=>e.offsetWidth&&e.scrollWidth>e.clientWidth+1).map(e=>e.textContent)}})()');
 const open_=()=>js('document.querySelector(".agent-item.is-open")?.dataset.agent??null');
 const menuInWindow=()=>js('(()=>{const r=document.querySelector("[role=menu]").getBoundingClientRect();return r.top>=0&&r.left>=0&&r.bottom<=innerHeight+1&&r.right<=innerWidth+1})()');
 const HIDE=['opencode','grok','pi','qoder','devin','mimo','minimax'];
 try{
  // A window without a page never answers executeJavaScript.
  await win.loadURL('about:blank');
  // The same behaviour at every size.
  for(const [width,height,theme] of [[1280,740,'light'],[760,640,'dark'],[560,600,'light']]){
   await size(width,height);await open('fresh&theme='+theme);
   const lines=await js('runChecks()');
   assert.equal(lines.at(-1),'DONE',width+'x'+height+': '+lines.slice(-2).join(' / '));
   assert(lines.length>50,'every check ran');
   console.log(width+'x'+height+' '+theme+': '+(lines.length-1)+' checks');
  }

  // What each size and theme looks like.
  for(const [name,width,height] of [['wide',1280,780],['narrow',760,640],['smallest',560,600]])for(const theme of ['light','dark']){
   await size(width,height);await open('fresh&theme='+theme);
   const found=await layout();
   assert.deepEqual(found,{fits:true,stacked:width===560,rows:13,overlaps:[],cut:[]},name+' '+theme);
   for(const id of HIDE)await js(box(id)+'.click()');
   await shot(name+'-'+theme+'-1-list');
   await js('qa.installResult={ok:false,reason:"permission_denied",message:"npm could not write to its global folder. Run the install command in your terminal instead."}');
   await click(act('opencode'));await until(row('opencode')+'.classList.contains("is-open")','the failed install');
   await shot(name+'-'+theme+'-2-install-failed');
   await click(act('bubble'));await until('!!document.querySelector("[data-settings-id=\'Bubble:OpenAI\']")','the model providers');
   await shot(name+'-'+theme+'-3-bubble');
   await js('qa.openNewTask()');await until('!!document.querySelector("[data-composer-control=model]")','the composer');
   await click('document.querySelector("[data-composer-control=model]")');await until('!!document.querySelector("[role=menu]")','the agent menu');
   const names=await js('[...document.querySelectorAll("[role=menu] [role=menuitem] .font-medium")].map(e=>e.textContent)');
   assert(names.includes('Claude Code')&&names.includes('Bubble')&&!names.includes('OpenCode')&&!names.includes('Qoder'),'the menu lists the checked agents: '+names);
   assert.equal(await menuInWindow(),true,name+': the agent menu stays inside the window');
   await shot(name+'-'+theme+'-4-composer');
  }

  // Resizing with a row open: the row stays open, the columns fold and unfold.
  await size(1280,780);await open('fresh');await click(act('bubble'));await until('!!document.querySelector("[data-settings-id=\'Bubble:OpenAI\']")');
  for(const [width,stacked] of [[1100,false],[900,false],[760,false],[730,true],[700,true],[640,true],[560,true],[770,false],[980,false],[1280,false]]){
   await size(width,width<700?600:780);
   const found=await layout();
   assert.equal(found.fits,true,width+' wide: nothing sticks out');assert.deepEqual([...found.cut,...found.overlaps],[],width+' wide: nothing is cut off or covered');
   assert.equal(found.stacked,stacked,width+' wide: the layout');
   assert.equal(await open_(),'bubble',width+' wide: the row stays open');
  }
  for(const zoom of [1.25,1.5,0.8]){
   win.webContents.setZoomFactor(zoom);await delay(250);
   const found=await layout();assert.equal(found.fits,true,'zoom '+zoom);assert.deepEqual([...found.cut,...found.overlaps],[],'zoom '+zoom);
   if(zoom===1.5)await shot('zoom-150');
  }
  win.webContents.setZoomFactor(1);await delay(200);

  // Changing the theme with a row open.
  const colors=()=>js('JSON.stringify([getComputedStyle(document.querySelector(".agent-name")).color,getComputedStyle(document.querySelector(".agent-item.is-open")).backgroundColor])');
  const light=await colors();
  nativeTheme.themeSource='dark';await js('qa.store.getState().setTheme("dark")');await delay(300);
  assert.notEqual(await colors(),light,'the page follows the theme');assert.equal(await open_(),'bubble');

  // Real clicks: the last row's menu, in the smallest window.
  await size(560,600);await open('fresh');await click(act('bubble'));await until('!!document.querySelector(".agent-more")','the model providers');
  await js('document.querySelectorAll(".agent-fold").forEach(e=>e.click())');await delay(150);
  await js('[...document.querySelectorAll(".agent-more")].at(-1).scrollIntoView({block:"end"})');await delay(150);
  await click('[...document.querySelectorAll(".agent-more")].at(-1)');await until('!!document.querySelector("[role=menu]")','the last row\'s menu');
  assert.equal(await menuInWindow(),true,'the last row\'s menu stays inside the window');
  await shot('smallest-last-menu');
  await click(withText('[role=menuitem]','Edit configuration'));await until('!!document.querySelector(".agent-config input[aria-label$=\'API key for Bubble\']")','the key editor');

  // Real clicks on the checkboxes, and a restart.
  await size(1280,740);await open('fresh');
  await click(box('claude'));await click(box('grok'));
  assert.deepEqual(JSON.parse(await js('qa.hidden()')),['claude','grok']);
  await open('view=providers');
  assert.equal(await js(box('claude')+'.getAttribute("aria-checked")+'+box('grok')+'.getAttribute("aria-checked")+'+box('codex')+'.getAttribute("aria-checked")'),'falsefalsetrue','the choice is there after a restart');
  await open('view=new');await until('document.querySelector("[data-composer-control=model]")?.title.startsWith("Codex")','a new task on the first agent shown');
  await open('view=task');await until('document.querySelector("[data-composer-control=model]")?.title.startsWith("Claude Code")','the conversation on its hidden agent');
  await open('view=providers');await click(withText('button','Show all'));
  assert.equal(await js('document.querySelectorAll(".agent-pick[aria-checked=true]").length'),13);

  assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,captures:process.env.QA_CAPTURE}));app.exit(0);
 }catch(error){console.error(error,errors);await shot('failure');app.exit(1)}
});
`;

let server;
try {
  await writeFile(path.join(tmp, 'index.html'), '<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="/scripts/tests/providers-settings.browser.tsx"></script></body></html>');
  await writeFile(path.join(tmp, 'main.cjs'), main);
  // Own dep cache: sharing node_modules/.vite breaks a running dev server.
  server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), cacheDir: path.join(tmp, 'vite-cache'), server: { host: '127.0.0.1', port: 0, strictPort: false, watch: { ignored: ['**/.aegis-design-qa/**', '**/output/**'] } } });
  await server.listen();
  const url = new URL(`${path.relative(root, tmp)}/index.html`, server.resolvedUrls.local[0]).href;
  const env = { ...process.env, QA_URL: url, QA_CAPTURE: path.join(root, 'output/playwright/providers-settings') };
  delete env.ELECTRON_RUN_AS_NODE;
  await new Promise((resolve, reject) => {
    const child = spawn(path.join(root, 'node_modules/.bin/electron'), [path.join(tmp, 'main.cjs')], { cwd: root, env, stdio: 'inherit' });
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Providers test timed out')); }, 240_000);
    child.on('error', reject);
    child.on('exit', (code) => { clearTimeout(timeout); if (code === 0) resolve(); else reject(new Error('Providers Electron regression failed')); });
  });
} finally {
  await server?.close();
  await rm(tmp, { recursive: true, force: true });
}
