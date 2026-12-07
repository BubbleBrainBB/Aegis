import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// Moving blocks of a page with the pointer, in a real editor with the page's
// own extension and styles: the handle beside the block the pointer is over,
// the copy and the line while a block is dragged, where it lands (between
// blocks, or on a blank line among several), undoing it, backing out with
// Escape, and a press that selects.
// QA_CAPTURE=<dir> saves screenshots.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const qaRoot = path.join(root, 'dev-fixtures');
await mkdir(qaRoot, { recursive: true });
const tmp = await mkdtemp(path.join(qaRoot, 'page-block-drag-'));

const markdown = ['# Heading', '', 'First paragraph of the page.', '', '- one', '  - nested', '- two', '', '```ts', 'const a = 1;', '```', '', 'Last paragraph.', ''].join('\n');

const harness = `
import React, {useEffect, useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {history, historyKeymap, undo} from '@codemirror/commands';
import {markdown, markdownLanguage} from '@codemirror/lang-markdown';
import {EditorState} from '@codemirror/state';
import {EditorView, keymap} from '@codemirror/view';
import {pageBlockDrag} from '/src/ui/components/pages/page-block-drag-extension.ts';
import '/src/ui/index.css';
import '/src/ui/components/pages/pages.css';
const rectOf=(e)=>{const r=e.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),top:Math.round(r.top),bottom:Math.round(r.bottom),left:Math.round(r.left),right:Math.round(r.right)}};
window.qa={
  doc:()=>window.view.state.doc.toString(),
  set:(text)=>{const v=window.view;v.dispatch({changes:{from:0,to:v.state.doc.length,insert:text}})},
  // The nth line of the text, counted from 1.
  lineN:(n)=>{const l=document.querySelectorAll('.cm-content > .cm-line')[n-1];return l?rectOf(l):null},
  undo:()=>undo(window.view),
  selected:()=>{const s=window.view.state.selection.main;return window.view.state.sliceDoc(s.from,s.to)},
  caretLine:()=>{const v=window.view;const h=v.state.selection.main.head;const l=v.state.doc.lineAt(h);return l.text+'@'+(h-l.from)},
  line:(text)=>{const l=[...document.querySelectorAll('.cm-content > .cm-line')].find(l=>l.textContent.includes(text));return l?rectOf(l):null},
  handle:()=>{const h=document.querySelector('.aegis-page-block-handle');return h&&!h.hidden?rectOf(h):null},
  drawn:()=>({ghost:document.querySelector('.aegis-page-block-ghost')?.textContent ?? null,ghostBox:(()=>{const g=document.querySelector('.aegis-page-block-ghost');return g?rectOf(g):null})(),line:(()=>{const t=document.querySelector('.aegis-page-block-target');return t&&!t.hidden?rectOf(t):null})(),faded:[...document.querySelectorAll('.cm-line.aegis-page-block-lifted')].map(l=>l.textContent),dragging:document.documentElement.classList.contains('aegis-page-block-dragging')}),
};
function Harness(){
  const host=useRef(null);
  useEffect(()=>{
    window.view=new EditorView({parent:host.current,state:EditorState.create({doc:${JSON.stringify(markdown)},extensions:[history(),keymap.of(historyKeymap),markdown({base:markdownLanguage}),EditorView.lineWrapping,pageBlockDrag()]})});
    return ()=>window.view.destroy();
  },[]);
  // The page's own nesting: the text column has a margin on its left, where the handle stands.
  return <div className="aegis-page-editor" style={{height:'100vh',background:'var(--bg-primary)',color:'var(--text-primary)'}}><div className="aegis-md-main" style={{height:'100%'}}><div className="aegis-md-codemirror-root" style={{padding:'24px 60px'}} ref={host}/></div></div>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
`;

const main = `
const {app,BrowserWindow,ipcMain}=require('electron');
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
app.setPath('userData',path.join(__dirname,'profile'));fs.mkdirSync(app.getPath('userData'),{recursive:true});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const DOC=${JSON.stringify(markdown)};
const lines=(...l)=>l.join('\\n');
app.whenReady().then(async()=>{
 ipcMain.on('get-ui-resume-state-sync',e=>{e.returnValue=null});ipcMain.on('renderer-state:get-all-sync',e=>{e.returnValue={}});
 ipcMain.on('save-ui-resume-state-sync',e=>{e.returnValue=true});ipcMain.on('renderer-state:set',()=>{});
 const win=new BrowserWindow({width:900,height:700,show:true,webPreferences:{backgroundThrottling:false}});
 // The pointer of whoever runs the test must not reach the window: its moves would hide the handle
 // and end a hover between two steps. The events sent below still land.
 win.setIgnoreMouseEvents(true);
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const waitFor=async(cond,label)=>{for(let i=0;i<80;i++){if(await js(cond))return;await delay(100)}throw Error('Timed out waiting for '+label)};
 const eventually=async(read,expected,message)=>{let got;for(let i=0;i<40;i++){got=await read();if(JSON.stringify(got)===JSON.stringify(expected))return;await delay(75)}assert.deepEqual(got,expected,message)};
 const screenshot=async name=>{if(!process.env.QA_CAPTURE)return;fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage()).toPNG())};
 // The pointer always moves over an active window.
 const focusWindow=async()=>{if(process.platform==='darwin')app.focus({steal:true});win.focus();win.webContents.focus();await waitFor('document.hasFocus()','window focus')};
 const mouse=(type,x,y,extra={})=>win.webContents.sendInputEvent({type,x:Math.round(x),y:Math.round(y),...extra});
 // A stray move of the real pointer over the window can end a hover between two steps. So
 // the steps look again: the handle is read with the hover that showed it, and a block
 // counts as taken hold of once its copy is on screen.
 const hover=async text=>{
  for(let attempt=0;attempt<6;attempt++){
   const at=await js('qa.line('+JSON.stringify(text)+')');
   mouse('mouseMove',at.left+40,at.y-2);await delay(60);mouse('mouseMove',at.left+40,at.y);
   for(let i=0;i<12;i++){await delay(60);const h=await js('qa.handle()');if(h)return {at,h}}
  }
  throw Error('No handle over '+text);
 };
 const press=async at=>{mouse('mouseMove',at.x,at.y);await delay(40);mouse('mouseDown',at.x,at.y,{button:'left',clickCount:1});await delay(60)};
 const dragTo=async(at,toY)=>{for(let i=1;i<=8;i++){mouse('mouseMove',at.x+2,at.y+((toY-at.y)*i)/8,{button:'left',modifiers:['leftButtonDown']});await delay(30)}await delay(120)};
 const release=async(at,y)=>{mouse('mouseUp',at.x+2,y,{button:'left',clickCount:1});await delay(250)};
 const grab=async text=>{
  for(let attempt=0;attempt<5;attempt++){
   const {h}=await hover(text);
   await press(h);
   mouse('mouseMove',h.x+2,h.y+6,{button:'left',modifiers:['leftButtonDown']});await delay(90);
   if((await js('qa.drawn()')).ghost!==null)return h;
   mouse('mouseUp',h.x+2,h.y+6,{button:'left',clickCount:1});await delay(150);
  }
  throw Error('Could not take hold of the block: '+text);
 };
 const doc=()=>js('qa.doc()');
 try{
  await win.loadURL(process.env.QA_URL);
  await waitFor('!!window.view && document.querySelectorAll(".cm-line").length>5','the editor');
  await focusWindow();
  assert.equal(await js('qa.handle()'),null,'no handle before the pointer is over a block');

  // The handle: left of the block, level with its first line, whichever line the pointer is on.
  let {at:para,h}=await hover('First paragraph');
  assert.ok(Math.abs(h.y-para.y)<=3&&h.right<=para.left&&para.left-h.right<16,'beside a paragraph: '+JSON.stringify({h,para}));
  await screenshot('1-handle');
  ({h}=await hover('nested'));
  const one=await js('qa.line("one")');
  assert.ok(Math.abs(h.y-one.y)<=3,'a list has one handle, at its first line: '+JSON.stringify({h,one}));

  // Dragging the first paragraph to between the code block and the last paragraph.
  const last=await js('qa.line("Last paragraph")');
  h=await grab('First paragraph');
  await dragTo(h,last.top-8);
  let d=await js('qa.drawn()');
  assert.equal(d.ghost,'First paragraph of the page.','a copy of the block follows the pointer');
  assert.deepEqual(d.faded,['First paragraph of the page.'],'the block fades where it is');
  assert.equal(d.dragging,true);
  assert.ok(d.line&&d.line.y<last.top+2&&d.line.y>last.top-30,'a line marks the gap above the last paragraph: '+JSON.stringify({line:d.line,last}));
  assert.ok(d.ghostBox.top>=d.line.bottom,'the copy hangs under the line, not over it: '+JSON.stringify({ghost:d.ghostBox,line:d.line}));
  assert.ok(d.ghostBox.bottom-d.ghostBox.top<60,'and is no taller than the block: '+JSON.stringify(d.ghostBox));
  await screenshot('2-dragging');
  await release(h,last.top-8);
  const MOVED=lines('# Heading','','- one','  - nested','- two','','\`\`\`ts','const a = 1;','\`\`\`','','First paragraph of the page.','','Last paragraph.','');
  await eventually(doc,MOVED,'let go, the paragraph is between the code block and the last paragraph');
  d=await js('qa.drawn()');
  assert.deepEqual([d.ghost,d.line,d.faded,d.dragging],[null,null,[],false],'nothing of the drag is left');
  assert.equal(await js('qa.handle()'),null);
  assert.equal(await js('qa.caretLine()'),'First paragraph of the page.@0','the caret is at the start of the moved block');
  await js('qa.undo()');
  await eventually(doc,DOC,'one undo puts it back');

  // A list goes as a whole, to above the first block.
  const heading=await js('qa.line("Heading")');
  h=await grab('nested');
  await dragTo(h,heading.top-4);await release(h,heading.top-4);
  const LIST_FIRST=lines('- one','  - nested','- two','','# Heading','','First paragraph of the page.','','\`\`\`ts','const a = 1;','\`\`\`','','Last paragraph.','');
  await eventually(doc,LIST_FIRST,'the list is above the heading, its nested item with it');

  // Escape during a drag leaves everything as it was.
  const end=await js('qa.line("Last paragraph")');
  h=await grab('Heading');
  await dragTo(h,end.bottom+10);
  assert.notEqual((await js('qa.drawn()')).ghost,null);
  win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await waitFor('qa.drawn().ghost===null','Escape to end the drag');
  await release(h,end.bottom+10);
  assert.equal(await doc(),LIST_FIRST,'nothing moved');

  // Let go right under itself, a block stays, and there is no line to say otherwise.
  const head=await js('qa.line("Heading")');
  h=await grab('Heading');
  await dragTo(h,head.bottom+4);
  assert.equal((await js('qa.drawn()')).line,null);
  await release(h,head.bottom+4);
  assert.equal(await doc(),LIST_FIRST);

  // Among several blank lines, a block lands on the one it is let go on, and the others stay.
  await js('qa.set('+JSON.stringify('A\\n\\nX\\n\\n\\n\\n\\nB')+')');
  await delay(200);
  const sixth=await js('qa.lineN(6)');
  h=await grab('X');
  await dragTo(h,sixth.y);
  d=await js('qa.drawn()');
  assert.ok(d.line&&d.line.y>=sixth.top&&d.line.y<=sixth.bottom,'the line is on the blank line the pointer is over: '+JSON.stringify({line:d.line,sixth}));
  await screenshot('3-onto-a-blank-line');
  await release(h,sixth.y);
  await eventually(doc,'A\\n\\n\\n\\n\\nX\\n\\nB','three lines down, onto the sixth line, with the blank lines kept around it');
  assert.equal(await js('qa.caretLine()'),'X@0');
  // Back up by two lines.
  const fourth=await js('qa.lineN(4)');
  h=await grab('X');
  await dragTo(h,fourth.y);await release(h,fourth.y);
  await eventually(doc,'A\\n\\n\\nX\\n\\n\\n\\nB','and up again, onto the fourth');
  // The blank lines under the last block are places too.
  await js('qa.set('+JSON.stringify('A\\n\\nX\\n\\nB\\n\\n\\n\\n')+')');
  await delay(200);
  const eighth=await js('qa.lineN(8)');
  h=await grab('X');
  await dragTo(h,eighth.y);await release(h,eighth.y);
  await eventually(doc,'A\\n\\nB\\n\\n\\nX\\n','onto a blank line under the last block; where it was has closed');
  await js('qa.set('+JSON.stringify(LIST_FIRST)+')');
  await delay(200);

  // A press without a drag selects the block.
  let selected='';
  for(let attempt=0;attempt<4&&selected!=='- one\\n  - nested\\n- two';attempt++){
   ({h}=await hover('nested'));
   await press(h);await release({x:h.x-2,y:h.y},h.y);
   selected=await js('qa.selected()');
  }
  assert.equal(selected,'- one\\n  - nested\\n- two','a click on the handle selects the whole block');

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
    const env = { ...process.env, QA_ROOT: root, QA_URL: url };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(process.env.QA_ELECTRON_EXECUTABLE || path.join(root, 'node_modules/.bin/electron'), [path.join(tmp, 'main.cjs')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (c) => { out += c; process.stdout.write(c); });
    child.stderr.on('data', (c) => { err += c; process.stderr.write(c); });
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Timed out\n' + out + '\n' + err)); }, 120000);
    child.on('error', reject);
    child.on('exit', (code) => { clearTimeout(timeout); code === 0 && out.includes('"ok":true') ? resolve() : reject(new Error(out + '\n' + err)); });
  });
  console.log('Page block drag Electron regression passed');
} finally { await server?.close(); await rm(tmp, { recursive: true, force: true }); }
