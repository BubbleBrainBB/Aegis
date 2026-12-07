import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// The comment threads of a page as cards on its text, in a real editor with
// the page's own extension and styles: in the margin each beside its passage
// and clear of the others, the open one at its passage with its reply field,
// the buttons at its corner, a comment being written where the selection was,
// the cards following the text as it changes, and, without a margin, the open
// thread alone under its passage.
// QA_CAPTURE=<dir> saves screenshots.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const qaRoot = path.join(root, 'dev-fixtures');
await mkdir(qaRoot, { recursive: true });
const tmp = await mkdtemp(path.join(qaRoot, 'page-comment-cards-'));

// The commented passages start far enough down that the cards over the open one have room above it.
const markdown = [
  '# Block protocol',
  '',
  'How agents read and change a page, and what keeps a change from being lost.',
  '',
  'Pages are the person\'s own documents. Every agent reads them, and changes them when asked.',
  '',
  'What follows is the short form; the tools say the rest when they are called.',
  '',
  '## Tools',
  '',
  'Each block keeps a short stable id, and the writer replaces one passage after checking the revision.',
  '',
  '## Revisions',
  '',
  'A write made from an older revision is refused and comes back with the page, so nothing is overwritten.',
  '',
  'Pinning a page is not a change of the page: the revision stays.',
  '',
  '## Later',
  '',
  'A page that was deleted keeps its revisions for thirty days.',
  '',
].join('\n');

const harness = `
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {markdown, markdownLanguage} from '@codemirror/lang-markdown';
import {EditorState} from '@codemirror/state';
import {EditorView} from '@codemirror/view';
import {PAGE_COMMENT_DRAFT, pageComments, setPageCommentActive, setPageComments} from '/src/ui/components/pages/page-comments-extension.ts';
import {PageCommentCards} from '/src/ui/components/pages/PageCommentCards.tsx';
import '/src/ui/index.css';
import '/src/ui/components/pages/pages.css';
window.electron={getUserProfile:async()=>({displayName:'Test User',handle:'test',customized:false})};
window.calls=[];
const said=(id,author,text)=>({id,author,text,at:Date.now()-60000});
const START=[
  {id:'cm_a',pageId:'p',quote:'after checking the revision',prefix:'',resolvedAt:null,createdAt:1,messages:[said('m1',null,'Name the field here.')]},
  {id:'cm_b',pageId:'p',quote:'comes back with the page',prefix:'',resolvedAt:null,createdAt:2,messages:[said('m2',null,'Say what the agent should do next.'),said('m3','claude','Added a sentence about reading the page again.'),said('m4',null,'Shorter, please.'),said('m5','claude','Done.')]},
  {id:'cm_c',pageId:'p',quote:'so nothing is overwritten',prefix:'',resolvedAt:null,createdAt:3,messages:[said('m6',null,'@Claude Code Is this still true for renames?')]},
];
const box=(e)=>{const r=e.getBoundingClientRect();return {top:Math.round(r.top),bottom:Math.round(r.bottom),left:Math.round(r.left),right:Math.round(r.right),x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}};
window.qa={
  cards:()=>[...document.querySelectorAll('[data-page-comment-card]')].map(e=>({id:e.dataset.pageCommentCard,...box(e),active:e.hasAttribute('data-active'),placed:e.hasAttribute('data-placed'),said:e.querySelectorAll('[data-page-comment-message]').length,reply:!!e.querySelector('[data-page-comment-reply]'),between:e.querySelector('[data-page-comment-between]')?.textContent ?? null,working:e.querySelector('[data-page-comment-working]')?.dataset.pageCommentWorking ?? null})),
  card:(id)=>window.qa.cards().find(c=>c.id===id) ?? null,
  // A passage that wraps is several boxes: where it starts is its first, where it ends its last.
  mark:(id)=>{const e=document.querySelector('[data-page-comment="'+id+'"]');if(!e)return null;const rs=[...e.getClientRects()];const f=rs[0],l=rs[rs.length-1];return {top:Math.round(f.top),bottom:Math.round(l.bottom),left:Math.round(f.left),right:Math.round(f.right),x:Math.round(f.left+f.width/2),y:Math.round(f.top+f.height/2),lines:rs.length,active:e.classList.contains('is-active')}},
  column:()=>box(document.querySelector('.aegis-md-codemirror-root')),
  in:(id,selector)=>{const e=document.querySelector('[data-page-comment-card="'+id+'"] '+selector);return e?{...box(e),opacity:getComputedStyle(e.closest('[data-page-comment-actions]')||e).opacity}:null},
  focused:()=>document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName,
  insert:(text)=>{window.view.dispatch({changes:{from:0,insert:text}})},
  mode:()=>document.querySelector('[data-page-comment-cards]')?.dataset.pageCommentCards ?? null,
  // Brings what is about to be clicked into the window: on a small screen the page is taller than it.
  // Only up or down: what scrolls the text is moved so the target is in the middle of the window.
  reveal:(selector)=>{const e=document.querySelector(selector);const main=document.querySelector('.aegis-md-main');if(!e||!main)return false;const r=e.getBoundingClientRect();main.scrollTop+=r.top+r.height/2-innerHeight/2;return true},
};
function Harness(){
  const host=useRef(null);const viewRef=useRef(null);const listeners=useRef(new Set());
  const [canvas,setCanvas]=useState(null);
  const [comments,setComments]=useState(START);const [active,setActive]=useState(null);const [draft,setDraft]=useState(null);const [mode,setMode]=useState('margin');const [send,setSend]=useState(false);
  useEffect(()=>{
    const view=new EditorView({parent:host.current,state:EditorState.create({doc:${JSON.stringify(markdown)},extensions:[markdown({base:markdownLanguage}),EditorView.lineWrapping,pageComments(id=>{setDraft(null);setActive(id)}),EditorView.updateListener.of(u=>{if(u.docChanged||u.geometryChanged||u.viewportChanged||u.transactions.some(t=>t.effects.length>0))for(const l of listeners.current)l()})]})});
    viewRef.current=view;window.view=view;setCanvas(host.current.closest('.aegis-md-canvas'));
    return ()=>view.destroy();
  },[]);
  const anchors=useMemo(()=>{const open=comments.map(({id,quote,prefix})=>({id,quote,prefix}));return draft?[...open,{id:PAGE_COMMENT_DRAFT,quote:draft,prefix:''}]:open},[comments,draft]);
  useEffect(()=>{viewRef.current?.dispatch({effects:setPageComments.of(anchors)})},[anchors,canvas]);
  useEffect(()=>{viewRef.current?.dispatch({effects:setPageCommentActive.of(active)})},[active,canvas]);
  window.qa.set={mode:setMode,draft:setDraft,active:setActive};
  const api=useMemo(()=>({
    agent:'claude',agents:['claude','codex'],
    onPickAgent:(p)=>window.calls.push(['pick',p]),
    working:(id)=>id==='cm_c'?{provider:'claude',waiting:false}:id==='cm_b'?{provider:'claude',waiting:true}:null,
    onReply:(c,t)=>{window.calls.push(['reply',c.id,t]);setComments(list=>list.map(e=>e.id===c.id?{...e,messages:[...e.messages,said('r'+e.messages.length,null,t)]}:e))},
    onResolve:(c)=>{window.calls.push(['resolve',c.id]);setComments(list=>list.filter(e=>e.id!==c.id))},
    onRemove:(c)=>{window.calls.push(['remove',c.id]);setComments(list=>list.filter(e=>e.id!==c.id))},
    onSend:(c)=>window.calls.push(['send',c.id]),
  }),[]);
  const getView=useCallback(()=>viewRef.current,[]);
  const subscribe=useCallback((l)=>{listeners.current.add(l);return ()=>listeners.current.delete(l)},[]);
  const onActivate=useCallback((id)=>{setActive(id);if(id)setDraft(null)},[]);
  const onCancel=useCallback(()=>{window.calls.push(['cancel']);setDraft(null)},[]);
  // The page's own nesting: what scrolls holds the text's column, and the cards over it.
  return <div className="aegis-page-editor" data-page-comment-margin={mode==='margin'?'':undefined} style={{display:'flex',height:'100vh',background:'var(--bg-primary)',color:'var(--text-primary)'}}>
    <div className="aegis-md-editor bubble-md-live" style={{display:'flex',flex:1,minWidth:0}}><div className="aegis-md-main"><div className="aegis-md-canvas"><div className="aegis-md-codemirror-root" ref={host}/></div></div></div>
    {canvas?<PageCommentCards host={canvas} getView={getView} subscribe={subscribe} mode={mode} comments={comments} drafting={draft!==null} activeId={active} api={api} send={send} onSendChange={setSend} onActivate={onActivate} onAdd={(text,toAgent)=>{window.calls.push(['add',text,toAgent]);setDraft(null)}} onCancelDraft={onCancel}/>:null}
  </div>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
`;

const main = `
const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
app.setPath('userData',path.join(__dirname,'profile'));fs.mkdirSync(app.getPath('userData'),{recursive:true});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 ipcMain.on('get-ui-resume-state-sync',e=>{e.returnValue=null});ipcMain.on('renderer-state:get-all-sync',e=>{e.returnValue={}});
 ipcMain.on('save-ui-resume-state-sync',e=>{e.returnValue=true});ipcMain.on('renderer-state:set',()=>{});
 const win=new BrowserWindow({width:Number(process.env.QA_W||1240),height:Number(process.env.QA_H||760),show:true,webPreferences:{backgroundThrottling:false}});
 // The pointer of whoever runs the test must not reach the window; the events sent below still land.
 win.setIgnoreMouseEvents(true);
 const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const waitFor=async(cond,label)=>{for(let i=0;i<80;i++){if(await js(cond))return;await delay(100)}throw Error('Timed out waiting for '+label)};
 // What is read settles a moment after what was done: looked at again until it is as expected.
 const eventually=async(read,check,message)=>{let got;for(let i=0;i<40;i++){got=await read();if(check(got))return got;await delay(75)}assert.fail(message+': '+JSON.stringify(got))};
 const screenshot=async name=>{if(!process.env.QA_CAPTURE)return;fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,name+'.png'),(await win.webContents.capturePage()).toPNG())};
 const focusWindow=async()=>{if(process.platform==='darwin')app.focus({steal:true});win.focus();win.webContents.focus();await waitFor('document.hasFocus()','window focus')};
 const mouse=(type,x,y,extra={})=>win.webContents.sendInputEvent({type,x:Math.round(x),y:Math.round(y),...extra});
 const move=async(x,y)=>{mouse('mouseMove',x,y-2);await delay(40);mouse('mouseMove',x,y);await delay(80)};
 const reveal=async selector=>{assert.ok(await js('qa.reveal('+JSON.stringify(selector)+')'),'nothing to reveal: '+selector);await delay(200)};
 // A click on the text, away from the cards: low in the window, in the text column.
 const away=async()=>{const h=await js('innerHeight');const c=await js('qa.column()');await click(c.left+60,h-24)};
 const click=async(x,y)=>{await move(x,y);mouse('mouseDown',x,y,{button:'left',clickCount:1});await delay(30);mouse('mouseUp',x,y,{button:'left',clickCount:1});await delay(150)};
 const key=async code=>{win.webContents.sendInputEvent({type:'keyDown',keyCode:code});await delay(20);win.webContents.sendInputEvent({type:'keyUp',keyCode:code});await delay(150)};
 const cards=()=>js('qa.cards()');
 const card=id=>js('qa.card('+JSON.stringify(id)+')');
 const mark=id=>js('qa.mark('+JSON.stringify(id)+')');
 const calls=()=>js('window.calls');
 const clear=(list)=>{const sorted=[...list].sort((a,b)=>a.top-b.top);return sorted.every((c,i)=>i===0||c.top>=sorted[i-1].bottom+8)};
 const near=(a,b,by=3)=>Math.abs(a-b)<=by;
 try{
  await win.loadURL(process.env.QA_URL);
  await waitFor('!!window.view && document.querySelectorAll("[data-page-comment-card][data-placed]").length===3','the cards');
  await focusWindow();

  // In the margin: every open thread, right of the text's column, beside its passage, clear of the others.
  let all=await cards();
  const column=await js('qa.column()');
  assert.equal(await js('qa.mode()'),'margin');
  assert.deepEqual(all.map(c=>c.id),['cm_a','cm_b','cm_c']);
  for(const c of all){
   assert.ok(c.placed&&!c.active&&!c.reply,'at rest: '+JSON.stringify(c));
   assert.ok(c.left>=column.right-20&&c.right-c.left===288&&c.right<=1240,'in the margin: '+JSON.stringify({c,column}));
  }
  const [markA,markB,markC]=[await mark('cm_a'),await mark('cm_b'),await mark('cm_c')];
  assert.ok(near(all[0].top,markA.top-8),'the first card starts beside its passage: '+JSON.stringify({card:all[0],markA}));
  assert.ok(near(all[1].top,markB.top-8),'so does the second: '+JSON.stringify({card:all[1],markB}));
  assert.ok(markC.top-markB.top<60,'two passages a line apart');
  assert.ok(clear(all)&&all[2].top>markC.top,'the third moved down to stay clear: '+JSON.stringify(all));
  // A long thread at rest shows how it began and how it stands.
  assert.deepEqual([all[1].said,all[1].between],[2,'2 more replies']);
  assert.equal(all[2].working,'claude','the agent at work on a thread shows in it');
  assert.equal(all[1].working,'claude','under the answer of the agent too, while its turn runs');
  assert.equal(await js('document.querySelector("[data-page-comment-card=cm_b] [data-page-comment-working]").textContent'),'Waiting for approval','a turn that waits for an approval says so');
  assert.equal(await js('document.querySelector("[data-page-comment-card=cm_c] [data-page-comment-working]").textContent'),'Working…');
  assert.equal(await js('document.querySelector("[data-page-comment-card=cm_c] [data-page-comment-mention]")?.textContent'),'@Claude Code','a comment sent to an agent names it in the thread');
  assert.equal(await js('document.querySelector("[data-page-comment-card=cm_b] [data-page-comment-mention]")'),null,'one that was not, does not');
  await screenshot('1-margin');

  // A click on a card opens it: at its passage, with all that was said and a field to reply in.
  await reveal('[data-page-comment-card=cm_c]');
  const thirdMark=await mark('cm_c');
  const third=await card('cm_c');
  await click(third.x,third.y);
  // The cards are put in their places a frame after what is shown changed.
  all=await eventually(cards,list=>{const c=list.find(c=>c.id==='cm_c');return c?.active&&c.reply&&near(c.top,thirdMark.top-8)},'the third card open, at its passage ('+JSON.stringify(thirdMark)+')');
  const openC=all.find(c=>c.id==='cm_c');
  assert.ok(clear(all)&&all.find(c=>c.id==='cm_b').bottom<=openC.top-8,'the one above moved up: '+JSON.stringify(all));
  assert.equal((await mark('cm_c')).active,true,'its passage stands out');
  assert.equal((await mark('cm_b')).active,false);
  await screenshot('2-open');

  // A click on a passage opens its thread; the other one goes back to rest.
  await reveal('[data-page-comment="cm_b"]');
  const secondMark=await mark('cm_b');
  await click(secondMark.left+12,secondMark.y);
  all=await eventually(cards,list=>{const c=list.find(c=>c.id==='cm_b');return c?.active&&near(c.top,secondMark.top-8)&&clear(list)},'the second card open, at its passage');
  assert.deepEqual([all.find(c=>c.id==='cm_b').said,all.find(c=>c.id==='cm_b').between,all.find(c=>c.id==='cm_c').active],[4,null,false]);
  assert.ok(clear(all),'still clear of each other: '+JSON.stringify(all));

  // A reply: typed in the open card, sent with Enter.
  await reveal('[data-page-comment-card=cm_b] [data-page-comment-reply] textarea');
  let field=await js('qa.in("cm_b","[data-page-comment-reply] textarea")');
  await click(field.x,field.y);
  await win.webContents.insertText('Thanks.');
  await key('Enter');
  await eventually(calls,list=>list.some(c=>c[0]==='reply'),'the reply sent');
  assert.deepEqual((await calls()).at(-1),['reply','cm_b','Thanks.']);
  await eventually(()=>card('cm_b'),c=>c.said===5,'the reply in the thread');

  // A click on the text puts the open card down.
  await away();
  await eventually(cards,list=>list.every(c=>!c.active&&!c.reply),'all at rest');

  // The buttons at a card's corner show while the pointer is on it; Resolve works on a card at rest.
  await reveal('[data-page-comment-card=cm_a]');
  const a=await card('cm_a');
  assert.equal((await js('qa.in("cm_a","[data-page-comment-resolve]")')).opacity,'0');
  await move(a.x,a.y);
  const resolve=await eventually(()=>js('qa.in("cm_a","[data-page-comment-resolve]")'),b=>b.opacity==='1','the buttons shown');
  await screenshot('3-buttons');
  await click(resolve.x,resolve.y);
  await eventually(cards,list=>list.length===2,'the resolved thread gone');
  assert.deepEqual((await calls()).at(-1),['resolve','cm_a']);
  // More: the thread goes to the agent, or is deleted.
  await reveal('[data-page-comment-card=cm_b]');
  const b=await card('cm_b');
  await move(b.x,b.y);
  const more=await js('qa.in("cm_b","[data-page-comment-more]")');
  await click(more.x,more.y);
  await waitFor('document.querySelectorAll("[data-page-comment-menu] [role=menuitem]").length===2','the menu');
  assert.deepEqual(await js('[...document.querySelectorAll("[data-page-comment-menu] [role=menuitem]")].map(e=>e.textContent)'),['Send to Claude Code','Delete comment']);
  const ask=await js('(()=>{const r=document.querySelector("[data-page-comment-ask]").getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()');
  await click(ask.x,ask.y);
  await eventually(calls,list=>list.at(-1)[0]==='send','the thread sent to the agent');
  assert.deepEqual((await calls()).at(-1),['send','cm_b']);
  assert.equal((await card('cm_b')).active,false,'a card whose button was used stays as it was');

  // A comment being written: a card where its passage is, with the caret in it.
  await js('qa.set.draft("thirty days")');
  await waitFor('!!qa.mark("draft")','the passage marked');
  await reveal('[data-page-comment="draft"]');
  const markDraft=await mark('draft');
  const draft=await eventually(()=>card('draft'),c=>c&&c.placed&&near(c.top,markDraft.top-8),'the new comment card beside its passage ('+JSON.stringify(markDraft)+')');
  assert.ok(draft.active&&markDraft.active,'it is the open one, and its passage stands out: '+JSON.stringify({draft,markDraft}));
  await eventually(()=>js('qa.focused()'),f=>f==='Comment','the caret in its field');
  // Whether it goes to the agent, and to which.
  const check=await js('qa.in("draft","[data-page-comment-to-agent]")');
  assert.equal(await js('document.querySelector("[data-page-comment-to-agent]").getAttribute("aria-checked")'),'false');
  await click(check.x,check.y);
  await waitFor('document.querySelector("[data-page-comment-to-agent]").getAttribute("aria-checked")==="true"','the box ticked');
  assert.equal(await js('qa.focused()'),'Comment','the field keeps the caret');
  // Ticked, the field starts with the agent's name, in the accent colour, and what is typed follows it.
  const accent=await js('(()=>{const p=document.createElement("span");p.style.color="var(--accent)";document.body.appendChild(p);const c=getComputedStyle(p).color;p.remove();return c})()');
  const named=await eventually(()=>js('(()=>{const m=document.querySelector("[data-page-comment-card=draft] [data-page-comment-mention]");const f=document.querySelector("[data-page-comment-card=draft] textarea");if(!m)return null;const r=m.getBoundingClientRect();return {text:m.textContent,color:getComputedStyle(m).color,right:Math.round(r.right),fieldLeft:Math.round(f.getBoundingClientRect().left),indent:parseFloat(getComputedStyle(f).textIndent)}})()'),m=>m&&m.indent>0,'the agent named in the field');
  assert.equal(named.text,'@Claude Code');
  assert.equal(named.color,accent,'in the accent colour');
  assert.ok(named.fieldLeft+named.indent>=named.right,'typing starts after the name: '+JSON.stringify(named));
  await screenshot('4-mention');
  // Backspace before the first character takes the name away and unticks the box; ticking it brings it back.
  await key('Backspace');
  await waitFor('document.querySelector("[data-page-comment-to-agent]").getAttribute("aria-checked")==="false"','the box unticked');
  assert.equal(await js('!!document.querySelector("[data-page-comment-card=draft] [data-page-comment-mention]")'),false);
  await click(check.x,check.y);
  await waitFor('!!document.querySelector("[data-page-comment-card=draft] [data-page-comment-mention]")','the name back');
  const pick=await js('qa.in("draft","[data-page-comment-agent]")');
  await click(pick.x,pick.y);
  await waitFor('document.querySelectorAll("[data-page-comment-agent-option]").length===2','the agents');
  await screenshot('4-agents');
  const codex=await js('(()=>{const r=document.querySelector("[data-page-comment-agent-option=codex]").getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()');
  await click(codex.x,codex.y);
  await eventually(calls,list=>list.at(-1)[0]==='pick','an agent picked');
  assert.deepEqual((await calls()).at(-1),['pick','codex']);
  // A click on the text does not take away what was typed.
  field=await js('qa.in("draft","textarea")');
  await click(field.x,field.y);
  await win.webContents.insertText('Is thirty right?');
  await delay(100);
  await away();
  assert.ok(await card('draft'),'a comment with text stays');
  await click(field.x,field.y);
  await key('Enter');
  await eventually(calls,list=>list.at(-1)[0]==='add','the comment made');
  assert.deepEqual((await calls()).at(-1),['add','@Claude Code Is thirty right?',true],'the comment names the agent it went to');
  assert.equal(await card('draft'),null);
  // Escape, or a click elsewhere while it is empty, ends one.
  await js('qa.set.draft("thirty days")');
  await eventually(()=>js('qa.focused()'),f=>f==='Comment','the caret in the new field');
  await key('Escape');
  await eventually(()=>card('draft'),c=>c===null,'ended with Escape');
  await js('qa.set.draft("thirty days")');
  await eventually(()=>card('draft'),c=>c&&c.placed,'another one');
  await away();
  await eventually(()=>card('draft'),c=>c===null,'ended with a click elsewhere');
  assert.equal((await calls()).filter(c=>c[0]==='cancel').length,2);

  // The cards follow the text: lines put in above move them down with their passages.
  const before=await card('cm_b');
  await js('qa.insert("New first paragraph.\\\\n\\\\nAnd another.\\\\n\\\\n")');
  await eventually(async()=>({card:await card('cm_b'),mark:await mark('cm_b')}),got=>got.card.top>before.top+40&&near(got.card.top,got.mark.top-8),'the card moved with its passage, still beside it');

  // Without a margin: no card until a passage is clicked; then its thread, under the passage, over the text.
  await js('qa.set.mode("popover")');
  await eventually(cards,list=>list.length===0,'no cards at rest');
  const narrow=await js('qa.column()');
  await reveal('[data-page-comment="cm_c"]');
  const target=await mark('cm_c');
  await click(target.left+12,target.y);
  const over=await eventually(()=>card('cm_c'),c=>c&&c.placed&&c.active&&c.reply&&near(c.top,target.bottom+6,4),'the thread under its passage ('+JSON.stringify(target)+')');
  assert.equal(await js('qa.mode()'),'popover');
  assert.ok(over.left>=12&&over.right<=(await js('innerWidth'))-12&&over.left<narrow.right,'over the text, inside the window: '+JSON.stringify({over,narrow}));
  await screenshot('5-over-the-text');
  await key('Escape');
  await away();
  await eventually(cards,list=>list.length===0,'put away again');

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
  console.log('Page comment cards Electron regression passed');
} finally { await server?.close(); await rm(tmp, { recursive: true, force: true }); }
