// Isolated component smoke test. No provider login, live pairing or application profile.
// Default Chrome. Set PICTURE_ELECTRON=1 for a separate, temporary Electron profile on the test Mac.
// PLAYWRIGHT_MODULE can point to an existing playwright package outside the checkout.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { build } from 'esbuild';
import { compile } from '@tailwindcss/node';
const require = createRequire(import.meta.url);
const { chromium, _electron } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const out = process.env.PICTURE_EVIDENCE;
const fixture = 'data:image/png;base64,' + readFileSync('docs/images/aegis-new-chat.png').toString('base64');
const mock = `
import {createContext} from 'react';
export const ImageStudioSessionContext = createContext(null);
export const useAppStore = fn => fn(window.state);
useAppStore.getState = () => window.state;
export const openImageStudio = () => { throw new Error("unexpected local image studio") };
export const openDesignLink = () => {};
export const openPageLink = () => {};
export const MarkdownSessionLink = () => null;
export const MermaidDiagramView = () => null;
export const useMermaidDiagram = () => null;
export const chatScrollerAtEnd = () => true;
export const HighlightedCode = () => null;
export const pickProjectFileMatch = () => {};
export const FileTypeIcon = () => null;
`;
const entry = `
import {createRoot} from 'react-dom/client';
import {ImageStudioSessionContext} from './src/ui/lib/image-studio';
import {RemotePictures, ReportPictures} from './src/ui/components/RemotePictures';
import {AttachmentPreviewGrid} from './src/ui/components/AttachmentPreviewGrid';
import {BrowserNativeOverlayContext} from './src/ui/components/browser/browser-native-overlay';
import {MDContent} from './src/ui/render/markdown';
const sessionId='rh-abcdef123456-22222222-2222-4222-8222-222222222222',device='Test Mac Mini';
const path='/Users/tester/Downloads/Aegis-example/sidebar-first/failure.png';
const items=[{name:'首次失败截图',path,sessionId,device,messageId:'answer'},
 {name:'复跑截图',sessionId,device,attachmentId:'tool',path:'/sibling/failure.png'},
 {name:'未登记的截图',sessionId,device,path:'/outside/example.png'}];
window.state={activeSessionId:'local',sessions:{local:{cwd:'/local',messages:[]},[sessionId]:{device:{name:device,online:true},messages:[]}}};
window.calls=[];
window.electron=new Proxy({
 remoteHosts:async(kind,{picture,action})=>{
   window.calls.push([kind,picture.sessionId,picture.path,action]);
   if(picture.path==='~/offline.png')return {error:'OFFLINE'};
   if(picture.path==='/tmp/denied.png')return {error:action==='import'?'IMPORT_CANCELLED':'NEEDS_APPROVAL'};
   if(picture.path==='/outside/example.png'&&action==='preview')return {error:'NEEDS_APPROVAL'};
   if(picture.name==='Missing.png')return {error:'FILE_UNAVAILABLE'};
   if(picture.name==='Offline.png')return {error:'OFFLINE'};
   if(action==='save')return {saved:'/Downloads/failure.png'};
   return {url:window.fixture};
 }
},{get:(target,key)=>target[key]??(()=>{window.calls.push(['local',key]);throw new Error('Unexpected local read '+String(key))})});
const codePaths=[path,'~/offline.png','/tmp/denied.png','/tmp/private.txt','~/unknown.png','/tmp/duplicate.png'];
const codeRefs=[items[0],...codePaths.slice(1,3).map(path=>({...items[0],path})),
 ...['a','b'].map(messageId=>({...items[0],path:codePaths[5],messageId}))];
const report='侧栏回归发现两处问题，截图已随任务报告返回。';
window.activeOverlays = new Set();
const overlay = {hidden:false, setOverlayOpen(id, open) {
  if (open) window.activeOverlays.add(id);
  else window.activeOverlays.delete(id);
}};
createRoot(document.querySelector('#root')).render(<BrowserNativeOverlayContext.Provider value={overlay}>
  <small>AEGIS　/　COMPONENT TEST　·　模拟设备与图片</small>
  <h1>侧栏 Active 抽屉回归验证</h1>
  <h2>远程任务　·　{device}</h2>
  <ImageStudioSessionContext.Provider value={sessionId}>
    <ReportPictures.Provider value={items}>
      <MDContent content={'[首次失败截图](<'+path+'>)'} />
      <MDContent content={'![复跑截图](</sibling/failure.png>)'} />
    </ReportPictures.Provider>
  </ImageStudioSessionContext.Provider>
  <h2>主 Bot　·　任务报告</h2>
  <ReportPictures.Provider value={items}>
    <RemotePictures items={items} />
    <MDContent content={report}/>
    <MDContent content={'[查看首次失败截图](<'+path+'>)'} />
  </ReportPictures.Provider>
  <h2>异常状态</h2>
  <ImageStudioSessionContext.Provider value={sessionId}>
    <AttachmentPreviewGrid attachments={['Missing.png','Offline.png'].map(name=>({name,kind:'image',path,id:name}))}/>
  </ImageStudioSessionContext.Provider>
  {['task','report'].map(scope=><section key={scope} data-inline={scope}>
    <ImageStudioSessionContext.Provider value={scope==='task'?sessionId:null}>
      <ReportPictures.Provider value={codeRefs}>
        <MDContent content={codePaths.map(p=>String.fromCharCode(96)+p+String.fromCharCode(96)).join(' ')} />
      </ReportPictures.Provider>
    </ImageStudioSessionContext.Provider>
  </section>)}
</BrowserNativeOverlayContext.Provider>);`;
const js = await build({ stdin: {contents:entry,resolveDir:process.cwd(),loader:'tsx'}, jsx:'automatic',
  define:{'process.env.NODE_ENV':'"production"'}, write:false, bundle:true, loader:{'.svg':'dataurl','.png':'dataurl','.css':'empty'},
  plugins:[{name:'mock-host',setup(b){
    b.onResolve({filter:/\/(useAppStore|useDesignStore|image-studio|MainBotTaskChip|page-actions|MermaidDiagram|HighlightedCode|ProjectFileMatchDialog|FileTypeIcon)$/},()=>({path:'mock',namespace:'test'}));
    b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:mock,resolveDir:process.cwd()}));
  }}] });
const compiler = await compile('@import "tailwindcss";',{base:process.cwd(),onDependency(){}});
const css = compiler.build(['RemotePictures','ImageLightbox'].flatMap(name=>readFileSync('src/ui/components/'+name+'.tsx','utf8').split(/[\s"'`]+/)));
const inElectron = process.env.PICTURE_ELECTRON === '1';
const temp = inElectron ? mkdtempSync(join(tmpdir(), 'aegis-pictures-ui-')) : null;
let browser;
try {
 let page;
 if (temp) {
   const main = join(temp, 'main.cjs');
   writeFileSync(main, `
     const {app, BrowserWindow} = require('electron');
     app.setPath('userData', __dirname);
     app.whenReady().then(() => {
       const win = new BrowserWindow({ width: 960, height: 842, useContentSize: true });
       global.testWindow = win;
       win.loadURL('about:blank');
     });
   `);
   browser = await _electron.launch({ executablePath: require('electron'), args: ['--user-data-dir=' + temp, main] });
   page = await browser.firstWindow();
   await page.waitForLoadState();
 } else {
   browser = await chromium.launch({channel:'chrome',headless:true});
   page = await browser.newPage({viewport:{width:960,height:842}});
 }
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 page.setDefaultTimeout(5000);
 await page.setContent('<style>'+css+`
 :root{--border:#dedede;--bg-secondary:#fafafa;--bg-tertiary:#eee;--text-muted:#767676;--accent:#2459aa}
 body{font:15px/1.55 system-ui;color:#252525}main{width:710px;margin:32px auto}
 h1{font-size:23px;font-weight:650;margin-top:6px}small{color:#777;letter-spacing:.08em}h2{font-weight:600;margin:20px 0 10px}
 .md-file-link{color:#2459aa;cursor:pointer}button{cursor:pointer}p{margin:6px 0}
 </style><main id="root"></main>`);
 await page.evaluate(data=>{window.fixture=data},fixture);
 await page.addScriptTag({content:js.outputFiles[0].text});
 await page.getByText('Device offline · Retry').first().waitFor();
 await page.getByText('File missing or unavailable · Retry').waitFor();
 assert.equal(await page.locator('[data-remote-picture] img').count(),3);
 if (out) {mkdirSync(out,{recursive:true});await page.screenshot({path:join(out,'report.png')});}
 await page.locator('button.md-file-link').first().click();
 const dialog=page.getByRole('dialog');
 await dialog.waitFor();
 assert.equal(await page.evaluate(()=>window.activeOverlays.size),2,'both ImageLightbox and DialogContent must register the overlay');
 assert.equal(await dialog.locator('img').getAttribute('src'),fixture);
 if (out) await page.screenshot({path:join(out,'original.png')});
 await dialog.locator('img').click();
 assert.match(await dialog.locator('img').getAttribute('class'),/cursor-zoom-out/);
 await page.getByRole('button',{name:'Download image'}).click();
 await page.getByRole('button',{name:'Close image preview'}).click();
 await dialog.waitFor({state:'hidden'});
 assert.equal(await page.evaluate(()=>window.activeOverlays.size),0,'closing must release the native browser view');
 await page.getByText('查看首次失败截图').click();
 await dialog.waitFor();
 await page.keyboard.press('Escape');
 await page.locator('[data-remote-gallery]').getByText('Request import on',{exact:false}).click();
 await dialog.waitFor();
 await page.keyboard.press('Escape');
 for (const scope of ['task','report']) {
   const section=page.locator('[data-inline="'+scope+'"]');
   assert.equal(await section.locator('.md-inline-code-path').count(),0);
   assert.equal(await section.locator('code').count(),3);
   assert.equal(await section.locator('button[data-remote-picture]').count(),3);
   await section.getByText(/Aegis-example/).click();
   await dialog.waitFor();
   await page.keyboard.press('Escape');
   const offline=section.locator('button').filter({hasText:'~/offline.png'});
   await offline.getByText(/Device offline/).waitFor();
   await offline.click();
   await offline.getByText(/Device offline/).waitFor();
   const denied=section.locator('button').filter({hasText:'/tmp/denied.png'});
   await denied.getByText(/Request import/).waitFor();
   await denied.click();
   await denied.getByText(/Import cancelled/).waitFor();
   assert.equal(await dialog.count(),0);
 }
 console.log('PASS N1: absolute, home, unknown, ambiguous, offline, cancelled inline paths on task + report, no local IPC');
 const calls=await page.evaluate(()=>window.calls);
 assert(calls.every(([kind,id])=>kind==='picture'&&id.startsWith('rh-abcdef123456-')));
 for(const action of ['preview','open','save','import'])assert(calls.some(c=>c[3]===action));
 assert.deepEqual(errors,[]);
 console.log('PASS: actual Markdown, attachment grid, gallery, zoom, download, import and fallback states. Mock device.',calls.length);
} finally {
 await browser?.close();
 if (temp) rmSync(temp, {recursive:true, force:true});
}
