import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const qaRoot = path.join(root, '.aegis-design-qa');
await mkdir(qaRoot, { recursive: true });
const tmp = await mkdtemp(path.join(qaRoot, 'reasoning-picker-'));
const harness = `
import React, {useState} from 'react';
import { createRoot } from 'react-dom/client';
import { ComposerAgentModelPicker, ComposerModelPicker } from '/src/ui/components/ComposerAgentControls';
import '/src/ui/index.css';
import { useAppStore } from '/src/ui/store/useAppStore';
window.electron = { getAgentRuntimeDirectory: async () => ({checkedAt:Date.now(),entries:[]}) };
// The slider's recent pointer, input and focus events, reported when a drag assertion fails.
window.qaEvents=[];
for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture','input','focusout'])document.addEventListener(type,e=>{if(e.target?.type!=='range')return;window.qaEvents.push(type+(e.clientX!==undefined?'@'+Math.round(e.clientX)+'/'+e.buttons:'')+'='+e.target.value);window.qaEvents=window.qaEvents.slice(-40);},true);
const names = ['claude','codex','grok','kimi','bubble','deepseek','pi','opencode','qoder'];
const choices = Object.fromEntries(names.map(p=>[p, Array.from({length:10},(_,i)=>({key:p+i,value:p+i,label:p+' model '+i,description:'Model description '+i}))]));
const codexModels=choices.codex.map((m,i)=>({name:m.value,label:i===0?'GPT-6 Astra':m.label,defaultReasoningEffort:'high',supportsFastMode:i===0,fastTierDescription:i===0?'2x speed, increased usage':undefined,supportedReasoningLevels:(i===1?['low','high']:i===2?[]:i===3?['high']:i===4?['high','turbo','low']:['low','medium','high','xhigh']).map(effort=>({effort}))}));
function Harness(){
 const [provider,setProvider]=useState('codex');
 const [models,setModels]=useState(Object.fromEntries(names.map(p=>[p,p+'0'])));
 const [efforts,setEfforts]=useState(Object.fromEntries(names.map(p=>[p,'high'])));
 const [fast,setFast]=useState(false);
 const [side,setSide]=useState('bottom');
 const [unknown,setUnknown]=useState(false);
 const [thinkingSwitch,setThinkingSwitch]=useState(false);
 window.qa={provider,models,efforts,fast,setSide,setUnknown,setThinkingSwitch,setEfforts,setTheme:useAppStore.getState().setTheme,setAccent:(variant,accent)=>useAppStore.getState().updateThemeVariant(variant,{accent})};
 const change=(p,v)=>{setProvider(p);setEfforts(s=>({...s,[p]:v}));};
 return <div style={{padding:40,paddingTop:side==='top'?500:40}}>
 <div style={{display:"flex",justifyContent:"flex-end",alignItems:"center",gap:12}}><ComposerAgentModelPicker agentProvider={provider} modelLabel={models[provider]==='codex0'?'GPT-6 Astra':models[provider]} modelValue={models[provider]}
 modelValueByProvider={models} allAgentModelOptions={choices} menuSide={side}
 onAgentChange={setProvider} onModelChange={(o,p=provider)=>{setProvider(p);setModels(s=>({...s,[p]:o.value}));}}
 codexModels={codexModels} grokModels={[{name:'grok0',reasoningEfforts:['high','low']}]}
 bubbleModels={unknown?[]:[{name:'bubble0',reasoningLevels:thinkingSwitch?['off','medium']:['off','low','high']}]}
 claudeReasoningEffort={efforts.claude} onClaudeReasoningEffortChange={v=>change('claude',v)}
 codexReasoningEffort={efforts.codex} onCodexReasoningEffortChange={v=>change('codex',v)}
 grokReasoningEffort={efforts.grok} onGrokReasoningEffortChange={v=>change('grok',v)}
 deepseekReasoningEffort={efforts.deepseek} onDeepseekReasoningEffortChange={v=>change('deepseek',v)}
 bubbleThinkingLevel={efforts.bubble} onBubbleThinkingLevelChange={v=>change('bubble',v)}
 kimiThinkingOptions={['off','on','max']} kimiThinkingChecked={efforts.kimi}
 onKimiThinkingChange={v=>change('kimi',v)} codexFastMode={fast} onCodexFastModeChange={setFast}/><button data-qa="neighbor">Send</button></div>
 <div style={{position:'absolute',bottom:20,left:40}}><ComposerModelPicker value={models.codex} label={models.codex} options={choices.codex} onChange={o=>setModels(s=>({...s,codex:o.value}))} codexModelConfig={{}} codexModels={codexModels} codexReasoningEffort={efforts.codex} onCodexReasoningEffortChange={v=>change('codex',v)} /></div>
 </div>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
`;
const main = String.raw`
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
app.setPath('userData',path.join(__dirname,'profile'));
// Force the motion preference both ways: CI runners have Reduce Motion on.
app.commandLine.appendSwitch(process.env.QA_REDUCED==='1'?'force-prefers-reduced-motion':'force-prefers-no-reduced-motion');
const delay = ms => new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 // Hidden windows are throttled by default, which skips animation frames.
 const win=new BrowserWindow({width:1000,height:800,show:false,webPreferences:{backgroundThrottling:false}});
 const errors=[];
 win.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
 const js=async code=>{try{return await win.webContents.executeJavaScript(code,true);}catch(e){throw new Error(code+' :: '+e.message);}};
 const click=async selector=>{const rect=await js('(()=>{const r=document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()');win.webContents.sendInputEvent({type:'mouseDown',x:Math.round(rect.x),y:Math.round(rect.y),button:'left',clickCount:1});win.webContents.sendInputEvent({type:'mouseUp',x:Math.round(rect.x),y:Math.round(rect.y),button:'left',clickCount:1});await delay(150);};
 const key=async keyCode=>{win.webContents.sendInputEvent({type:'keyDown',keyCode});win.webContents.sendInputEvent({type:'keyUp',keyCode});await delay(80);};
 // Store updates land a few frames after input; CI runners are slow, so poll instead of a fixed delay.
 // The CI runner sometimes drops a key press. A key is sent again only after a full second with no
 // change at all, so a slow press can't be applied twice.
 // Retries refocus the slider unless the step is about focus staying there.
 const activeElement=()=>js('(()=>{const a=document.activeElement;return a?a.tagName+(a.getAttribute("aria-label")?"["+a.getAttribute("aria-label")+"]":"")+(a.type?"("+a.type+")":""):"none"})()');
 const press=async(keyCode,expr,expected,message,refocus=true)=>{let focused='';for(let attempt=0;attempt<3;attempt++){if(attempt>0&&refocus)await focusSlider();focused=await activeElement();await key(keyCode);for(let i=0;i<20;i++){if(await js(expr)===expected)return;await delay(50);}}assert.equal(await js(expr),expected,(message||keyCode)+' (focus was on '+focused+')');};
 const settle=async(expr,expected,message)=>{let value;for(let i=0;i<60;i++){value=await js(expr);if(value===expected)break;await delay(50);}assert.equal(value,expected,typeof message==='function'?await message():message);};
 // Menu items on the CI runner sometimes miss a press: retry the click like
 // press(), then fall back to a DOM click. (No hover first: hovering a menu
 // item takes focus, which the slider checks rely on.)
 const clickUntil=async(selector,expr,expected,message)=>{for(let attempt=0;attempt<4&&await js(expr)!==expected;attempt++){if(attempt<3)await click(selector);else await js('document.querySelector('+JSON.stringify(selector)+').click()');for(let i=0;i<20&&await js(expr)!==expected;i++)await delay(50);}await settle(expr,expected,message);};
 const slider='.effort-model-view:not([inert]) input[type=range]';
 // The click can land while the menu is still settling (seen on CI); keys must go to the slider.
 const focusSlider=()=>js('document.querySelector('+JSON.stringify(slider)+').focus()');
 // Drag points come from the slider's rect after layout: the macOS 15 runner's screen is smaller than
 // the window, so macOS shrinks it. Points sit 4px inside the ends, past the thumb's centre, so they
 // clamp to the first and last tier.
 const sliderPoint=async fraction=>{const r=await js('(()=>{const e=document.querySelector('+JSON.stringify(slider)+');e.scrollIntoView({block:"nearest",inline:"nearest"});const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};})()');return {x:Math.round(r.x+4+(r.w-8)*fraction),y:Math.round(r.y+r.h/2)};};
 const mouse=(type,point,extra={})=>win.webContents.sendInputEvent({type,x:point.x,y:point.y,button:'left',clickCount:1,...extra});
 const sliderText='document.querySelector('+JSON.stringify(slider)+').getAttribute("aria-valuetext")';
 const sliderEvents=async()=>' (slider events: '+(await js('qaEvents.join(" ")'))+')';
 // Presses the slider at one end and drags to the other until the held preview shows the expected tier.
 // The CI runner sometimes loses a synthetic move, leaving the value where the drag started (seen as
 // "drag release commits: 'xhigh' !== 'low'"), so the moves are sent again while the preview lags.
 const dragPreview=async(from,to,expected,message)=>{
  const start=await sliderPoint(from),end=await sliderPoint(to);
  const startText=await js(sliderText);
  await js('qaEvents=[]');
  mouse('mouseDown',start);
  for(let attempt=0;attempt<3&&await js(sliderText)!==expected;attempt++){
   // No preview at all: the slider dropped the drag (a late re-render or blur cancels it), so press again.
   if(attempt>0&&await js(sliderText)===startText){mouse('mouseUp',start);mouse('mouseDown',start);}
   for(let step=1;step<=4;step++){mouse('mouseMove',{x:Math.round(start.x+(end.x-start.x)*step/4),y:end.y},{modifiers:['leftButtonDown']});await delay(30);}
   for(let i=0;i<20&&await js(sliderText)!==expected;i++)await delay(50);
  }
  assert.equal(await js(sliderText),expected,message+await sliderEvents());
  return end;
 };
 const triggerRect=async(selector='[aria-label="Select agent and model"]')=>js('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');const r=e.getBoundingClientRect();return {text:e.innerText,x:r.x,width:r.width,neighborX:document.querySelector("[data-qa=neighbor]").getBoundingClientRect().x};})()');
 const assertStable=async(before,selector)=>{
  const after=await triggerRect(selector);
  assert.equal(after.text,'Select effort','open trigger shows placeholder instead of changing effort');
  for(const dimension of ['x','width','neighborX'])assert.ok(Math.abs(after[dimension]-before[dimension])<0.5,'stable '+dimension);
 };
 const open=async provider=>{
  await js('document.querySelector(\'[aria-label="Select agent and model"]\').click()');await delay(150);
  await js('Array.from(document.querySelectorAll(\'[role="menuitem"][aria-haspopup="menu"]\')).find(e=>e.textContent.includes('+JSON.stringify(provider)+')).click()');await delay(250);
 };
 const close=async()=>{await key('Escape');await key('Escape');await delay(100);};
 try {
  await win.loadURL(process.env.QA_URL);
  // A hidden window is not focused, so key events were dropped on CI; a focused page also matches real use.
  win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  await delay(900);
  assert.equal(await js('getComputedStyle(document.querySelector(\'[aria-label="Select agent and model"] [aria-hidden="true"]\')).position'),'absolute','placeholder measurement must not occupy layout space');
  const closedTrigger=await triggerRect();
  if(process.env.QA_CAPTURE){fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});const r=await js('(()=>{const r=document.querySelector(\'[aria-label="Select agent and model"]\').getBoundingClientRect();return {x:Math.floor(r.x)-8,y:Math.floor(r.y)-8,width:Math.ceil(r.width)+16,height:Math.ceil(r.height)+16};})()');fs.writeFileSync(path.join(process.env.QA_CAPTURE,'trigger-typography.png'),(await win.webContents.capturePage(r)).toPNG());}

  await open('Codex');
  await assertStable(closedTrigger);
  const compactBounds=await js('(()=>{const r=document.querySelector(".effort-model-views").closest("[role=menu]").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})()');
  assert.ok(compactBounds.height<=100,'compact effort popup stays under 100px tall');
  assert.equal(await js('getComputedStyle(document.querySelector(".effort-picker-rail")).height'),'24px');
  assert.equal(await js('!!document.querySelector(".effort-picker-endpoints")'),false);
  if(process.env.QA_CAPTURE){fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,'compact-picker.png'),(await win.webContents.capturePage({x:Math.floor(compactBounds.x)-5,y:Math.floor(compactBounds.y)-5,width:Math.ceil(compactBounds.width)+10,height:Math.ceil(compactBounds.height)+10})).toPNG());}
  assert.ok(await js('!!document.querySelector('+JSON.stringify(slider)+')'));
  await click(slider);await focusSlider();await press('Home','qa.efforts.codex','low','Home selects minimum from the provider catalog');
  await press('Right','qa.efforts.codex','medium');
  await press('End','qa.efforts.codex','xhigh');
  await assertStable(closedTrigger);
  await settle('document.querySelector(".effort-picker-selected-effort").textContent','Extra High','toolbar effort follows keyboard selection');
  await settle('document.querySelector('+JSON.stringify(slider)+').getAttribute("aria-valuetext")','Extra High');
  // Real mouse drag previews while held and commits on release.
  let dragEnd=await dragPreview(1,0,'Low','drag previews the tier under the pointer');
  assert.equal(await js('qa.efforts.codex'),'xhigh','drag preview does not write configuration'+await sliderEvents());
  mouse('mouseUp',dragEnd);
  await settle('qa.efforts.codex','low',async()=>'drag release commits'+await sliderEvents());
  await press('End','qa.efforts.codex','xhigh','keyboard remains on slider after dragging',false);
  await js('document.querySelector('+JSON.stringify(slider)+').dispatchEvent(new WheelEvent("wheel",{deltaY:30,cancelable:true,bubbles:true}))');await delay(100);
  await settle('qa.efforts.codex','high','focused wheel advances one discrete tier');
  dragEnd=await dragPreview(1,0,'Low','drag previews again after a keyboard change');
  await settle('document.querySelector(".effort-picker-selected-effort").textContent','Low','toolbar follows drag preview before commit');
  await js('document.querySelector('+JSON.stringify(slider)+').dispatchEvent(new PointerEvent("pointercancel",{pointerId:1,bubbles:true}))');await delay(100);
  await settle('qa.efforts.codex','high','pointer cancel discards preview');
  await settle('document.querySelector('+JSON.stringify(slider)+').getAttribute("aria-valuetext")','High');
  mouse('mouseUp',dragEnd);await delay(100);
  // A drag cancelled while the pointer is held writes nothing, during the moves or on release.
  const heldStart=await sliderPoint(1),heldEnd=await sliderPoint(0);
  mouse('mouseDown',heldStart);await delay(100);
  await js('document.querySelector('+JSON.stringify(slider)+').dispatchEvent(new PointerEvent("lostpointercapture",{bubbles:true}))');await delay(100);
  for(let step=1;step<=4;step++){mouse('mouseMove',{x:Math.round(heldStart.x+(heldEnd.x-heldStart.x)*step/4),y:heldEnd.y},{modifiers:['leftButtonDown']});await delay(30);}
  await delay(200);
  assert.equal(await js('qa.efforts.codex'),'high','moves after a cancelled drag do not write configuration');
  mouse('mouseUp',heldEnd);await delay(150);
  assert.equal(await js('qa.efforts.codex'),'high','releasing a cancelled drag does not write configuration');
  await click(slider);await focusSlider();await press('Home','qa.efforts.codex','low');
  await clickUntil('[aria-label="Reset reasoning to default"]','qa.efforts.codex','high','reset returns to the default effort');
  const fastBtnRect=await js('(()=>{const r=document.querySelector(\'[aria-label="Fast mode"]\').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()');
  // Wait for Chromium to deliver the pointer movement in the hidden window.
  // Check the hover target separately from the tooltip's delayed appearance.
  for(const x of [fastBtnRect.x-3,fastBtnRect.x])
   await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x,y:fastBtnRect.y,button:'none',buttons:0});
  assert.ok(await js('document.querySelector(\'[aria-label="Fast mode"]\').matches(":hover")'),'pointer reaches Fast mode');
  await settle('document.querySelector(".effort-picker-fast-tooltip-title")?.textContent','2x speed','fast mode hover shows speed tooltip');
  assert.equal(await js('document.querySelector(".effort-picker-fast-tooltip-subtitle")?.textContent'),'Increased usage');
  await clickUntil('[aria-label="Fast mode"]','qa.fast',true,'fast mode turns on');
  assert.equal(await js('document.querySelector(\'[aria-label="Fast mode"]\').getAttribute("aria-checked")'),'true');
  await assertStable(closedTrigger);
  const initialHeight=await js('document.querySelector(".effort-model-views").getBoundingClientRect().height');
  // The CI runner can paint as few as 5 frames in 700ms, so a 320ms transition may fall between two
  // frames. Poll from timers instead: each poll reads the height and whether a height transition is
  // running (getAnimations flushes style, so it sees the transition whether or not a frame was painted).
  const motion=await js('new Promise(resolve=>{const el=document.querySelector(".effort-model-views");const heights=[];let transition=0;Array.from(document.querySelectorAll("[aria-label]")).find(e=>e.getAttribute("aria-label")==="Choose model").click();const start=performance.now();const poll=()=>{heights.push(el.getBoundingClientRect().height);const t=el.getAnimations().find(a=>a.transitionProperty==="height"&&a.playState!=="finished");if(t)transition=Math.max(transition,Number(t.effect.getTiming().duration)||0);if(performance.now()-start<900)setTimeout(poll,10);else resolve({heights,transition});};poll();})');
  const heights=motion.heights;
  const finalHeight=heights[heights.length-1];
  if(process.env.QA_REDUCED!=='1') {
   assert.equal(await js('matchMedia("(prefers-reduced-motion: reduce)").matches'),false);
   assert.ok(motion.transition>0||heights.some(h=>h>initialHeight+0.5&&h<finalHeight-0.5),'height animates instead of jumping: '+JSON.stringify(heights.map(Math.round)));
  }
  assert.ok(await js('document.querySelector(".effort-model-views").getBoundingClientRect().height')>initialHeight);
  await settle('document.activeElement.getAttribute("aria-label")','Back to reasoning','focus moves to Back to reasoning');
  assert.equal(await js('document.querySelector(".effort-model-view[data-view=compact]").inert'),true);
  // Search remains usable inside the menu; select a model with fewer efforts.
  await click('input[placeholder="Search models"]');await js('document.execCommand("insertText",false,"model 1")');await delay(150);
  await js('Array.from(document.querySelectorAll(".effort-model-view[data-view=models] [role=menuitem]")).find(e=>e.textContent.includes("codex model 1")).click()');await delay(400);
  await settle('qa.models.codex','codex1');
  await assertStable(closedTrigger);
  assert.equal(await js('document.querySelector('+JSON.stringify(slider)+').max'),'1');
  assert.equal(await js('!!document.querySelector("[aria-label=\\"Fast mode\\"]")'),false,'unsupported Fast mode hidden');
  await settle('document.activeElement.getAttribute("aria-label")','Choose model','focus moves to Choose model');
  await click(slider);await focusSlider();await press('Home','qa.efforts.codex','low');
  await close();
  await settle('document.activeElement.getAttribute("aria-label")','Select agent and model','focus moves to Select agent and model');
  assert.match((await triggerRect()).text,/codex1 Low/,'closing restores the latest model and effort');
  for (const [name,id,max] of [['Claude Code','claude','max'],['Grok Build','grok','high'],['Kimi Code','kimi','max'],['DeepSeek Harness','deepseek','max'],['Bubble','bubble','high']]) {
   await open(name);const providerTrigger=await triggerRect();await click(slider);await focusSlider();await press('End','qa.efforts.'+id,max,name);await assertStable(providerTrigger);
   if(id==='claude'){
    await press('Left','qa.efforts.claude','xhigh','Claude xhigh keeps the SDK effort value');
    await settle('document.querySelector(".effort-picker-selected-effort").textContent','Extra','Claude Code labels xhigh as Extra');
    await settle('document.querySelector('+JSON.stringify(slider)+').getAttribute("aria-valuetext")','Extra','Claude xhigh slider label is Extra');
    if(process.env.QA_CAPTURE){fs.writeFileSync(path.join(process.env.QA_CAPTURE,'claude-xhigh.png'),(await win.webContents.capturePage()).toPNG());}
    await press('End','qa.efforts.claude','max','Claude Max remains available');
   }
   if(id==='kimi'){await js('document.querySelector(\'[aria-label="Reset reasoning to default"]\').click()');await delay(150);await settle('qa.efforts.kimi',null);}
   await close();
  }
  // A Bubble model that only switches thinking lists "off" and "medium", which is what a turn
  // sends for on. It reads Off and On, and the trigger says "Thinking" or nothing, never "Medium".
  await js('qa.setThinkingSwitch(true);qa.setEfforts(s=>({...s,bubble:"medium"}))');
  await settle('document.querySelector(\'[aria-label="Select agent and model"]\').innerText.trim()','bubble0 Thinking','a switch that is on reads Thinking');
  await open('Bubble');
  await settle(sliderText,'On','the on state is not a grade');
  assert.equal(await js('document.querySelector(".effort-picker-selected-effort").textContent'),'On');
  assert.equal(await js('document.querySelector('+JSON.stringify(slider)+').getAttribute("aria-label")'),'Thinking');
  await click(slider);await focusSlider();await press('Home','qa.efforts.bubble','off');
  await settle(sliderText,'Off');
  await press('End','qa.efforts.bubble','medium','on is still sent as medium');
  await settle(sliderText,'On');
  await press('Home','qa.efforts.bubble','off');await close();
  await settle('document.querySelector(\'[aria-label="Select agent and model"]\').innerText.trim()','bubble0','a switch that is off adds nothing');
  await js('qa.setThinkingSwitch(false);qa.setEfforts(s=>({...s,bubble:"high"}))');
  await settle('document.querySelector(\'[aria-label="Select agent and model"]\').innerText.trim()','bubble0 High','a graded model still shows its grade');
  await js('qa.setUnknown(true)');await open('Bubble');
  assert.equal(await js('!!document.querySelector('+JSON.stringify(slider)+')'),false,'unknown Bubble model offers no invented tiers');await close();
  await js('qa.setSide("top");qa.setTheme("dark")');await delay(100);
  await open('Codex');await click(slider);await focusSlider();await key('End');await delay(400);
  assert.equal(await js('document.documentElement.classList.contains("dark")'),true);
  let previousFlow;
  for(const [mode,accent,expected] of [['light','#067a64','rgb(6, 122, 100)'],['dark','#e4a85c','rgb(228, 168, 92)']]) {
   await js('qa.setAccent('+JSON.stringify(mode)+','+JSON.stringify(accent)+');qa.setTheme('+JSON.stringify(mode)+')');await delay(150);
   const colors=await js('({title:getComputedStyle(document.querySelector(".effort-picker-selected-effort")).color,fill:getComputedStyle(document.querySelector(".effort-picker-fill")).backgroundColor,flow:getComputedStyle(document.querySelector(".effort-picker-flow")).backgroundImage})');
   assert.equal(colors.title,expected,'effort title follows '+mode+' accent');
   assert.equal(colors.fill,expected,'slider follows '+mode+' accent');
   if(previousFlow)assert.notEqual(colors.flow,previousFlow,'maximum-effort glow follows accent changes');
   previousFlow=colors.flow;
   if(process.env.QA_CAPTURE){const r=await js('(()=>{const r=document.querySelector(".effort-model-views").closest("[role=menu]").getBoundingClientRect();return {x:Math.floor(r.x)-5,y:Math.floor(r.y)-5,width:Math.ceil(r.width)+10,height:Math.ceil(r.height)+10};})()');fs.writeFileSync(path.join(process.env.QA_CAPTURE,'theme-'+mode+'.png'),(await win.webContents.capturePage(r)).toPNG());}
  }

  if(process.env.QA_CAPTURE){fs.mkdirSync(process.env.QA_CAPTURE,{recursive:true});fs.writeFileSync(path.join(process.env.QA_CAPTURE,'reasoning-picker'+(process.env.QA_REDUCED==='1'?'-reduced':'')+'.png'),(await win.webContents.capturePage()).toPNG());}
  if(process.env.QA_REDUCED==='1')assert.equal(await js('getComputedStyle(document.querySelector(".effort-model-views")).transitionDuration'),'0s');
  await close();const standaloneClosed=await triggerRect('[aria-label="Select model"]');await click('[aria-label="Select model"]');const standaloneTrigger=await triggerRect('[aria-label="Select model"]');assert.ok(standaloneTrigger.width>=standaloneClosed.width,'short labels reserve enough room for the placeholder on open');await assertStable(standaloneTrigger,'[aria-label="Select model"]');assert.ok(await js('!!document.querySelector('+JSON.stringify(slider)+')'));
  await click(slider);await focusSlider();await key('Home');await assertStable(standaloneTrigger,'[aria-label="Select model"]');
  await key('End');await assertStable(standaloneTrigger,'[aria-label="Select model"]');
  // Explicitly empty and single-tier catalogs must not offer fallback choices.
  for (const model of ['codex model 2','codex model 3']) {
   await click('[aria-label="Choose model"]');await delay(250);
   await js('Array.from(document.querySelectorAll(".effort-model-view[data-view=models] [role=menuitem]")).find(e=>e.textContent==='+JSON.stringify(model)+').click()');await delay(350);
   if(model.endsWith('2'))assert.equal(await js('!!document.querySelector('+JSON.stringify(slider)+')'),false);
   else assert.equal(await js('document.querySelector('+JSON.stringify(slider)+').disabled'),true);
  }
  await click('[aria-label="Choose model"]');await delay(250);
  await js('Array.from(document.querySelectorAll(".effort-model-view[data-view=models] [role=menuitem]")).find(e=>e.textContent==="codex model 4").click()');await delay(350);
  await click(slider);await focusSlider();await press('Home','qa.efforts.codex','high','Codex retains provider order instead of sorting tiers');
  await press('Right','qa.efforts.codex','turbo','new provider tiers pass through unchanged');
  await press('End','qa.efforts.codex','low');
  await key('Escape');
  assert.deepEqual(errors,[]);
  console.log('Reasoning picker: stable trigger labels/geometry, pointer, keyboard, model view/search, six providers, a Bubble thinking switch, unsupported tiers, popup directions and focus passed');app.exit(0);
 }catch(e){console.error(e);console.error(await js('document.body.innerText'));app.exit(1);}
});
`;
let server;
try {
  await writeFile(path.join(tmp, 'index.html'), '<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="./harness.tsx"></script></body></html>');
  await writeFile(path.join(tmp, 'harness.tsx'), harness);
  await writeFile(path.join(tmp, 'main.cjs'), main);
  server = await createServer({root, configFile:path.join(root,'vite.config.ts'),server:{host:'127.0.0.1',port:0,strictPort:false}});
  await server.listen();
  const url = new URL(path.relative(root,tmp)+'/index.html',server.resolvedUrls.local[0]).href;
  await new Promise((resolve,reject)=>{
    const env={...process.env,QA_URL:url,QA_CAPTURE:process.env.QA_CAPTURE || ''};
    delete env.ELECTRON_RUN_AS_NODE;
    const child=spawn(path.join(root,'node_modules/.bin/electron'),[path.join(tmp,'main.cjs')],{cwd:root,env,stdio:['ignore','pipe','pipe']});
    let out='';let err='';
    child.stdout.on('data',c=>{out+=c;process.stdout.write(c);});child.stderr.on('data',c=>{err+=c;process.stderr.write(c);});
    const timeout=setTimeout(()=>{child.kill();reject(new Error('Timed out\n'+out+'\n'+err));},120000);
    child.on('error',reject);child.on('exit',code=>{clearTimeout(timeout);if(code===0){resolve();}else reject(new Error(out+'\n'+err));});
  });
  console.log('reasoning picker Electron regression passed');
} finally {
  await server?.close();
  await rm(tmp,{recursive:true,force:true});
}
