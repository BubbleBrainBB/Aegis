import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// Code blocks in the live preview of the real ProjectMarkdownEditor (the one
// Pages writes in): a block is a framed area with a head for its language and
// a way to copy it; the line the caret is on stays part of it; a fence shows
// as written only while the caret is on it; and the keys at the block's edges
// never take a fence apart unseen.
// QA_CAPTURE=<dir> saves screenshots.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const qaRoot = path.join(root, 'dev-fixtures');
await mkdir(qaRoot, { recursive: true });
const tmp = await mkdtemp(path.join(qaRoot, 'markdown-code-block-'));

const markdown = ['Before the block.', '', '```', 'const a = 1;', 'const b = 2;', '```', '', 'After the block.'].join('\n');

const harness = `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {EditorView} from '@codemirror/view';
import {EditorSelection} from '@codemirror/state';
import {ProjectMarkdownEditor} from '/src/ui/components/ProjectMarkdownEditor.tsx';
import '/src/ui/index.css';
// Copy goes to this, not to the clipboard of whoever runs the test.
window.copied=[];
Object.defineProperty(navigator,'clipboard',{value:{writeText:(text)=>{window.copied.push(text);return Promise.resolve()}}});
const view=()=>EditorView.findFromDOM(document.querySelector('.cm-editor'));
const codeLines=()=>[...document.querySelectorAll('.cm-line.bubble-md-code-line')];
window.qa={
  view,
  doc:()=>view().state.doc.toString(),
  set:(text,anchor)=>{const v=view();v.dispatch({changes:{from:0,to:v.state.doc.length,insert:text},selection:EditorSelection.cursor(anchor)});v.focus()},
  caretAt:(pos)=>{const v=view();v.focus();v.dispatch({selection:EditorSelection.cursor(pos)})},
  caret:()=>{const v=view();const head=v.state.selection.main.head;const line=v.state.doc.lineAt(head);return line.number+':'+(head-line.from)},
  blur:()=>view().contentDOM.blur(),
  block:()=>{
    const lines=codeLines();
    const page=getComputedStyle(document.querySelector('.cm-line:not(.bubble-md-code-line)')).backgroundColor;
    return {
      lines:lines.map(l=>({first:l.classList.contains('is-first'),last:l.classList.contains('is-last'),source:l.classList.contains('is-source'),active:l.classList.contains('cm-activeLine'),text:l.textContent,height:Math.round(l.getBoundingClientRect().height),bg:getComputedStyle(l).backgroundColor,shadow:getComputedStyle(l).boxShadow!=='none'})),
      page,
      head:(()=>{const h=document.querySelector('.aegis-md-code-head');return h?[...h.querySelectorAll('button')].map(b=>b.textContent):null})(),
      colored:[...document.querySelectorAll('.cm-line.bubble-md-code-line span')].some(s=>getComputedStyle(s).color!==getComputedStyle(s.closest('.cm-line')).color),
    };
  },
};
function Harness(){
  const [value,setValue]=useState(${JSON.stringify(markdown)});
  return <div style={{height:'100vh'}}><ProjectMarkdownEditor value={value} cwd="/proj" filePath="/proj/docs/current.md" fileName="current.md" hideTitleBar saveState="idle" saveError={null} onChange={setValue} onSave={()=>{}}/></div>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
`;

const main = `
const {app,BrowserWindow,ipcMain}=require('electron');
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
app.setPath('userData',path.join(__dirname,'profile'));fs.mkdirSync(app.getPath('userData'),{recursive:true});
const root=process.env.QA_ROOT;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const DOC=${JSON.stringify(markdown)};
app.whenReady().then(async()=>{
 ipcMain.on('get-ui-resume-state-sync',e=>{e.returnValue=null});ipcMain.on('renderer-state:get-all-sync',e=>{e.returnValue={}});
 ipcMain.on('save-ui-resume-state-sync',e=>{e.returnValue=true});ipcMain.on('renderer-state:set',()=>{});
 const win=new BrowserWindow({width:900,height:700,show:true,webPreferences:{backgroundThrottling:false,preload:path.join(root,'dist-electron/electron/preload.cjs')}});
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const waitFor=async(cond,label)=>{for(let i=0;i<80;i++){if(await js(cond))return;await delay(100)}throw Error('Timed out waiting for '+label)};
 const screenshot=async name=>{if(!process.env.QA_CAPTURE)return;fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage()).toPNG())};
 // A user's keys and clicks always land in an active window.
 const focusWindow=async()=>{if(process.platform==='darwin')app.focus({steal:true});win.focus();win.webContents.focus();await waitFor('document.hasFocus()','window focus')};
 const press=async(keyCode,modifiers=[])=>{await focusWindow();win.webContents.sendInputEvent({type:'keyDown',keyCode,modifiers});win.webContents.sendInputEvent({type:'keyUp',keyCode,modifiers});await delay(120)};
 const type=async text=>{await focusWindow();for(const ch of text){win.webContents.sendInputEvent({type:'char',keyCode:ch});}await delay(150)};
 const clickOn=async selector=>{
  const r=await js('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');if(!e)return null;const b=e.getBoundingClientRect();return {x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)}})()');
  if(!r)throw Error('Missing click target: '+selector);
  await focusWindow();
  win.webContents.sendInputEvent({type:'mouseDown',x:r.x,y:r.y,button:'left',clickCount:1});
  win.webContents.sendInputEvent({type:'mouseUp',x:r.x,y:r.y,button:'left',clickCount:1});
  await delay(200);
 };
 const set=async(text,anchor)=>{await focusWindow();await js('qa.set('+JSON.stringify(text)+','+anchor+')');await delay(150)};
 const caretAt=async pos=>{await focusWindow();await js('qa.caretAt('+pos+')');await delay(150)};
 const doc=()=>js('qa.doc()');const caret=()=>js('qa.caret()');const block=()=>js('qa.block()');
 const at=needle=>DOC.indexOf(needle);
 // What a key did shows a moment later, longer on a busy machine: look until it does.
 const eventually=async(read,expected,message)=>{let got;for(let i=0;i<40;i++){got=await read();if(JSON.stringify(got)===JSON.stringify(expected))return;await delay(75)}assert.deepEqual(got,expected,message)};
 try{
  await win.loadURL(process.env.QA_URL);
  await waitFor('!!document.querySelector(".cm-editor") && document.querySelectorAll(".bubble-md-code-line").length===4','the code block');

  // Away from it: a frame of four lines, the fences not written out.
  await caretAt(0);
  let b=await block();
  assert.deepEqual(b.lines.map(l=>l.text),['Plain textCopy','const a = 1;','const b = 2;',''],'the head stands for the opening fence, the closing one shows nothing');
  assert.deepEqual(b.head,['Plain text','Copy']);
  assert.ok(b.lines.every(l=>l.bg===b.lines[0].bg&&l.bg!==b.page&&l.bg!=='rgba(0, 0, 0, 0)'),'every line of the block has the block\\'s background, which is not the page\\'s: '+JSON.stringify([b.page,b.lines.map(l=>l.bg)]));
  assert.ok(b.lines.every(l=>l.shadow),'and its part of the frame');
  assert.ok(b.lines[3].height<=14&&b.lines[0].height>=30,'the head is a row, the lower edge is slim: '+JSON.stringify(b.lines.map(l=>l.height)));
  await screenshot('1-block');

  // The line the caret is on is still part of the block.
  await caretAt(at('const b')+3);
  b=await block();
  assert.equal(b.lines[2].active,true);
  assert.equal(b.lines[2].bg,b.lines[1].bg,'the line with the caret keeps the background');
  await screenshot('2-caret-in-code');

  // Up from the first line of code: onto the fence, after the backticks, and it shows as written.
  await caretAt(at('const a')+2);
  await press('Up');
  await eventually(caret,'3:3');
  b=await block();
  assert.equal(b.lines[0].source,true);assert.equal(b.lines[0].text,'\`\`\`');assert.equal(b.head,null,'the fence replaces the head while the caret is on it');
  assert.equal(b.lines[0].height,(await (async()=>{await caretAt(0);const h=(await block()).lines[0].height;await caretAt(at('\`\`\`')+3);return h})()),'the row is as tall either way');
  await type('ts');
  await eventually(doc,DOC.replace('\`\`\`\\nconst','\`\`\`ts\\nconst'),'what is typed there is the language');
  await press('Down');
  b=await block();
  assert.deepEqual(b.head,['ts','Copy']);
  await waitFor('qa.block().colored','the code to be colored as ts');
  await screenshot('3-language');

  // The language in the head goes to the fence; Copy takes the code, without the fences.
  await clickOn('.aegis-md-code-language');
  await eventually(caret,'3:5','clicking the language puts the caret after it on the fence');
  await caretAt(0);
  await clickOn('.aegis-md-code-copy');
  assert.deepEqual(await js('window.copied'),['const a = 1;\\nconst b = 2;']);
  assert.equal(await js('document.querySelector(".aegis-md-code-copy").textContent'),'Copied');

  // Backspace before the first character of the code does not pull it up into the fence.
  await set(DOC,at('const a'));
  await press('Backspace');
  await eventually(doc,DOC);await eventually(caret,'3:3','the caret steps onto the fence instead');
  // Delete after the last one does not pull the closing fence up.
  await set(DOC,at('const b = 2;')+'const b = 2;'.length);
  await press('Delete');
  await eventually(doc,DOC);await eventually(caret,'6:0');
  b=await block();
  assert.equal(b.lines[3].source,true);assert.equal(b.lines[3].text,'\`\`\`','the closing fence shows while the caret is on it');
  // Anywhere else in the code both keys do what they always do.
  await set(DOC,at('const b')+5);
  await press('Backspace');
  await eventually(doc,DOC.replace('const b','cons b'));

  // An empty block goes as a whole, never backtick by backtick.
  const EMPTY='Before.\\n\\n\`\`\`\\n\\n\`\`\`\\n\\nAfter.';
  await set(EMPTY,EMPTY.indexOf('\`\`\`')+4);
  b=await block();
  assert.deepEqual(b.lines.map(l=>l.text),['Plain textCopy','',''],'a new block: head, one line for the code, lower edge');
  assert.equal(b.lines[1].bg,b.lines[0].bg);
  await screenshot('4-empty-block');
  await press('Backspace');
  await eventually(doc,'Before.\\n\\n\\n\\nAfter.');await eventually(caret,'3:0');
  await set(EMPTY,EMPTY.indexOf('\`\`\`')+4);
  await press('Delete');
  await eventually(doc,'Before.\\n\\n\\n\\nAfter.');
  // With nothing at all between the fences too.
  const BARE='Before.\\n\\n\`\`\`\\n\`\`\`\\n\\nAfter.';
  await set(BARE,BARE.indexOf('\`\`\`')+3);
  await press('Backspace');
  await eventually(doc,'Before.\\n\\n\\n\\nAfter.');

  // Mod-Enter leaves the block for a new line under it.
  await set(DOC,at('const a')+4);
  await press('Enter',[process.platform==='darwin'?'meta':'control']);
  await eventually(doc,DOC.replace('\`\`\`\\n\\nAfter','\`\`\`\\n\\n\\nAfter'));await eventually(caret,'7:0');

  // Three backticks typed on a line still open a block with the caret in it.
  await set('Text\\n\\n',6);
  await type('\`\`\`');
  await eventually(doc,'Text\\n\\n\`\`\`\\n\\n\`\`\`');await eventually(caret,'4:0');
  assert.deepEqual((await block()).lines.map(l=>l.text),['Plain textCopy','','']);

  assert.deepEqual(errors.filter(e=>!/No handler registered/.test(e)),[]);
  console.log(JSON.stringify({ok:true}));
  app.exit(0);
 }catch(e){console.error(e);console.error(errors);await screenshot('failure');app.exit(1)}
});
`;

let server;
try {
  await writeFile(path.join(tmp, 'index.html'), '<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="./harness.tsx"></script></body></html>');
  await writeFile(path.join(tmp, 'harness.tsx'), harness);
  await writeFile(path.join(tmp, 'main.cjs'), main);
  // Own dep cache: sharing node_modules/.vite breaks a running dev server.
  server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), cacheDir: path.join(tmp, 'vite-cache'), server: { host: '127.0.0.1', port: 0, strictPort: false } });
  await server.listen();
  const url = new URL(path.relative(root, tmp) + '/index.html', server.resolvedUrls.local[0]).href;
  await new Promise((resolve, reject) => {
    const env = { ...process.env, QA_ROOT: root, QA_URL: url, DEV_SERVER_URL: server.resolvedUrls.local[0] };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(process.env.QA_ELECTRON_EXECUTABLE || path.join(root, 'node_modules/.bin/electron'), [path.join(tmp, 'main.cjs')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (c) => { out += c; process.stdout.write(c); });
    child.stderr.on('data', (c) => { err += c; process.stderr.write(c); });
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Timed out\n' + out + '\n' + err)); }, 120000);
    child.on('error', reject);
    child.on('exit', (code) => { clearTimeout(timeout); code === 0 && out.includes('"ok":true') ? resolve() : reject(new Error(out + '\n' + err)); });
  });
  console.log('Markdown code block Electron regression passed');
} finally { await server?.close(); await rm(tmp, { recursive: true, force: true }); }
