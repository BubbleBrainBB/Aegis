import { designTextStyles } from "./design-text";
import { sanitizeDesignHtml } from "./design-html";
import { designFramePatchScript } from "./design-frame-patch";
import { editableLayerStyles } from "./design-layers";
import { DESIGN_COMPONENTS_TYPE, isDesignComponent } from "./design-component";
import { DESIGN_RUNTIME_SCRIPT } from "./design-runtime-bundle";
import { resolveFrameAssets } from "./design-system-pack";
import { deckSlideCss, isDesignDeck } from "./design-deck";

/** A component another board can use: its template, logic and props. */
export interface DesignComponentSource {
  html: string;
  logic?: string | null;
  props?: Record<string, unknown> | null;
}
export interface DesignFrameOptions {
  /**
   * edit: the canvas owns input, the board's logic runs without events.
   * play: events and board links work. static: no runtime at all (drafts,
   * a board whose script stopped responding).
   */
  mode?: "edit" | "play" | "static";
  /** Components the board may use, by name (besides its design system's). */
  components?: Record<string, DesignComponentSource>;
  /** The design system the board loads: its stylesheet, components and assets. */
  system?: { css: string; components: Record<string, DesignComponentSource>; assets: Record<string, string> } | null;
  /** A deck's slide to show (0-based); the canvas switches it later by message. */
  slide?: number;
  /** Whether to inject/preserve data-aegis-node-id attributes on board elements. Default true. */
  preserveLayers?: boolean;
}

// Only nonce-bound scripts run, in an opaque-origin, network-less iframe with
// no preload or host capabilities: the inspector, and for design components
// the board runtime, which runs the board's own logic and expressions as
// scripts carrying the same nonce (no eval: a frame also obeys its host's policy).
export function designFrameHtml(
  html: string,
  nonce: string,
  inspect = true,
  options: DesignFrameOptions = {},
): string {
  if (!/^[a-zA-Z0-9-]+$/.test(nonce)) throw new Error("Invalid frame nonce");
  const mode = options.mode ?? (inspect ? "edit" : "play");
  const runtime = mode !== "static" && isDesignComponent(html);
  const available = { ...(options.system?.components ?? {}), ...(options.components ?? {}) };
  const policy = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
  const inspector = inspect
    ? `<script data-aegis-frame nonce="${nonce}">
      ${designFramePatchScript}
      const bcr=t=>{const r=t.getBoundingClientRect();if(r.width||r.height||getComputedStyle(t).display!=='contents')return r;let a=Infinity,b=Infinity,c=-Infinity,d=-Infinity;const g=document.createRange();g.selectNodeContents(t);for(const q of [g.getBoundingClientRect(),...[...t.children].map(bcr)]){if(!q.width&&!q.height)continue;a=Math.min(a,q.left);b=Math.min(b,q.top);c=Math.max(c,q.right);d=Math.max(d,q.bottom)}return a===Infinity?r:new DOMRect(a,b,c-a,d-b)};
      const rendered=t=>{if(t.getClientRects().length)return true;const r=bcr(t);return !!(r.width||r.height)};
      const send=(t,hover=false,requested=false)=>{if(!(t instanceof Element))return;const r=bcr(t);const css=getComputedStyle(t);const computedStyles=Object.fromEntries(${JSON.stringify([...editableLayerStyles, ...designTextStyles])}.map(k=>[k,css.getPropertyValue(k)]));computedStyles['element-tag']=t.tagName.toLowerCase();if(t.parentElement){const pc=getComputedStyle(t.parentElement);computedStyles['parent-layout']=pc.display.includes('grid')?'grid':pc.display.includes('flex')?(pc.flexDirection.startsWith('column')?'column':'row'):'block'}const inst=t.closest('[data-aegis-instance]')?.getAttribute('data-aegis-instance');let textRect;if(!hover&&t.firstElementChild){const runs=[...t.childNodes].filter(n=>n.nodeType===3&&n.textContent.trim());if(runs.length===1){const g=document.createRange();g.selectNodeContents(runs[0]);const q=g.getBoundingClientRect();if(q.width&&q.height)textRect={x:q.x,y:q.y,width:q.width,height:q.height}}}parent.postMessage({type:'aegis-design-select',nonce:${JSON.stringify(nonce)},hover,requested,anchor:{computedStyles,nodeId:t.getAttribute('data-aegis-node-id')||undefined,text:(t.textContent||'').trim().slice(0,180),rect:{x:r.x,y:r.y,width:r.width,height:r.height},...(textRect?{textRect}:{}),...(inst?{instance:inst}:{})}},'*')};
      document.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();send(e.target)},true);
      document.addEventListener('submit',e=>e.preventDefault(),true);
      const nodes=()=>[...document.querySelectorAll('[data-aegis-node-id]')];
      const box=t=>{const r=bcr(t);return {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height}};
      const reply=(type,request,body)=>parent.postMessage({type,nonce:${JSON.stringify(nonce)},request,...body},'*');
      const byId=id=>nodes().find(t=>t.getAttribute('data-aegis-node-id')===id);
      const flow=e=>{const c=getComputedStyle(e);if(c.display.includes('grid'))return 'grid';if(c.display.includes('flex'))return c.flexDirection.startsWith('column')?'column':'row';return 'stack'};
      let drag=null;
      const cbOf=(t,c)=>{let e=c.position==='fixed'?null:t.parentElement;while(e&&e!==document.documentElement&&getComputedStyle(e).position==='static')e=e.parentElement;if(!e||e===document.documentElement)return {x:0,y:0,width:document.documentElement.clientWidth,height:document.documentElement.clientHeight};const r=box(e),s=getComputedStyle(e),bl=parseFloat(s.borderLeftWidth)||0,bt=parseFloat(s.borderTopWidth)||0;return {x:r.x+bl,y:r.y+bt,width:e.clientWidth,height:e.clientHeight}};
      const layout=t=>{const c=getComputedStyle(t);const flowKid=k=>k.hasAttribute('data-aegis-node-id')&&k.getClientRects().length&&!['absolute','fixed'].includes(getComputedStyle(k).position);const holder=(c.position==='absolute'||c.position==='fixed')?(t.offsetParent||document.body):t.parentElement;return {rect:box(t),display:c.display,direction:flow(t),rowGap:parseFloat(c.rowGap)||0,columnGap:parseFloat(c.columnGap)||0,padding:[c.paddingTop,c.paddingRight,c.paddingBottom,c.paddingLeft].map(v=>parseFloat(v)||0),position:c.position,cb:cbOf(t,c),children:[...t.children].filter(flowKid).slice(0,200).map(k=>({id:k.getAttribute('data-aegis-node-id'),rect:box(k)})),siblings:holder?[...holder.children].filter(k=>k!==t&&k.hasAttribute('data-aegis-node-id')&&k.getClientRects().length).slice(0,100).map(box):[]}};
      const INH=new Set(['color','font','font-family','font-size','font-style','font-weight','font-variant','font-kerning','font-feature-settings','line-height','letter-spacing','word-spacing','text-align','text-indent','text-transform','text-shadow','white-space','word-break','overflow-wrap','direction','visibility','cursor','list-style','list-style-type','-webkit-font-smoothing']);
      const decls=(t,all)=>{const out=[];let q='',depth=0,s='';const flush=()=>{const m=(all?/^\\s*(--[-\\w]+|-?[a-zA-Z][-a-zA-Z0-9]*)\\s*:\\s*([\\s\\S]+?)\\s*$/:/^\\s*(-?[a-zA-Z][-a-zA-Z0-9]*)\\s*:\\s*([\\s\\S]+?)\\s*$/).exec(s);if(m&&!m[1].startsWith('--'))out.push([m[1].toLowerCase(),m[2]]);else if(m)out.push([m[1],m[2]]);s=''};for(const ch of t){if(q){s+=ch;if(ch===q)q='';continue}if(ch==='"'||ch==="'"){q=ch;s+=ch;continue}if(ch==='(')depth++;if(ch===')')depth--;if(ch===';'&&depth<=0){flush();continue}s+=ch}flush();return out};
      const parts=s=>{const r=[];let d=0,cur='';for(const ch of s){if(ch==='('||ch==='[')d++;if(ch===')'||ch===']')d--;if(ch===','&&!d){r.push(cur);cur=''}else cur+=ch}r.push(cur);return r.map(x=>x.trim()).filter(Boolean)};
      const spec=s=>{s=s.replace(/::[\\w-]+/g,'').replace(/:where\\([^)]*\\)/g,'');const a=(s.match(/#[\\w-]+/g)||[]).length,b=(s.match(/\\.[\\w-]+|\\[[^\\]]*\\]|:[\\w-]+/g)||[]).length,c=(s.replace(/\\[[^\\]]*\\]|\\([^)]*\\)|[.#:][\\w-]+/g,'').match(/[a-zA-Z][\\w-]*/g)||[]).length;return a*1e6+b*1e3+c};
      let ruleList=null;
      const rules=()=>{if(ruleList)return ruleList;const out=[];const walk=l=>{for(const r of l){if(r instanceof CSSStyleRule)out.push(r);else if(r instanceof CSSMediaRule){if(matchMedia(r.media.mediaText).matches)walk(r.cssRules)}else if(r instanceof CSSSupportsRule){if(CSS.supports(r.conditionText))walk(r.cssRules)}else if(typeof CSSLayerBlockRule!=='undefined'&&r instanceof CSSLayerBlockRule)walk(r.cssRules)}};for(const s of document.styleSheets){if(s.ownerNode?.hasAttribute?.('data-aegis-frame')&&!s.ownerNode.hasAttribute('data-aegis-system'))continue;try{walk(s.cssRules)}catch{}}return ruleList=out};
      const authored=t=>{const hits=[];rules().forEach((r,i)=>{let best=-1;for(const p of parts(r.selectorText)){try{if(t.matches(p))best=Math.max(best,spec(p))}catch{}}if(best>=0)hits.push([best,i,r])});hits.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);const m=new Map();const put=(k,v)=>{const imp=/!\\s*important$/i.test(v);if(m.get(k)?.imp&&!imp)return;m.set(k,{v,imp})};for(const h of hits)for(const [k,v] of decls(h[2].style.cssText))put(k,v);const saved=t.getAttribute('data-aegis-orig-style');const inline=saved===null?t.getAttribute('style'):saved==='aegis:none'?'':saved;for(const [k,v] of decls(inline||''))put(k,v);return [...m].map(([k,o])=>[k,o.v])};
      const flatCss=t=>{const hits=[];rules().forEach((r,i)=>{let best=-1;for(const p of parts(r.selectorText)){try{if(t.matches(p))best=Math.max(best,spec(p))}catch{}}if(best>=0)hits.push([best,i,r])});hits.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);const m=new Map();const put=(k,v)=>{const imp=/!\\s*important$/i.test(v);if(m.get(k)?.imp&&!imp)return;m.delete(k);m.set(k,{v,imp})};for(const h of hits)for(const [k,v] of decls(h[2].style.cssText,true))put(k,v);const saved=t.getAttribute('data-aegis-orig-style');const inline=saved===null?t.getAttribute('style'):saved==='aegis:none'?'':saved;for(const [k,v] of decls(inline||'',true))put(k,v);return new Map([...m].map(([k,o])=>[k,o.v]))};
      const innerBox=e=>{while(e&&e!==document.body&&getComputedStyle(e).display==='contents')e=e.parentElement;if(!e||e===document.body)return {x:0,y:0,width:document.documentElement.clientWidth,height:document.documentElement.clientHeight};const r=box(e),s=getComputedStyle(e),n=k=>parseFloat(s[k])||0;return {x:r.x+n('borderLeftWidth')+n('paddingLeft'),y:r.y+n('borderTopWidth')+n('paddingTop'),width:r.width-n('borderLeftWidth')-n('paddingLeft')-n('borderRightWidth')-n('paddingRight'),height:r.height-n('borderTopWidth')-n('paddingTop')-n('borderBottomWidth')-n('paddingBottom')}};
      const labelOf=e=>e===document.body?'body':e===document.documentElement?'html':e.classList[0]?'.'+e.classList[0]:(e.getAttribute('data-aegis-layer-name')||e.tagName.toLowerCase());
      const cssOf=t=>{const own=authored(t);const seen=new Set(own.map(d=>d[0]));const inherited=[];for(let e=t.parentElement;e&&inherited.length<8;e=e.parentElement){const ds=authored(e).filter(([k])=>INH.has(k)&&!seen.has(k));ds.forEach(([k])=>seen.add(k));if(ds.length)inherited.push({id:e.getAttribute('data-aegis-node-id')||undefined,label:labelOf(e),decls:ds.slice(0,40)})}return {tag:t.tagName.toLowerCase(),text:(t.textContent||'').replace(/\\s+/g,' ').trim().slice(0,80),own:own.slice(0,80),inherited}};
      const layerKids=c=>[...c.children].filter(k=>k.hasAttribute('data-aegis-node-id')&&!k.hasAttribute('data-aegis-insert-preview'));
      const shown=k=>k.getClientRects().length&&!['absolute','fixed'].includes(getComputedStyle(k).position);
      const layerOf=e=>{while(e&&e!==document.body&&!e.hasAttribute('data-aegis-node-id'))e=e.parentElement;return e||document.body};
      const leaf=e=>['img','svg','input','textarea','select','button','video','canvas','hr','a'].includes(e.tagName.toLowerCase())||[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())||(!layerKids(e).length&&!!(e.textContent||'').trim());
      const nameOf=e=>e===document.body?null:(e.getAttribute('data-aegis-layer-name')||(e.classList[0]?'.'+e.classList[0]:e.tagName.toLowerCase()));
      const NOKIDS=new Set(['p','h1','h2','h3','h4','h5','h6','a','button','label','select','option','pre','table','thead','tbody','tfoot','tr','svg']);const TABLE=new Set(['table','thead','tbody','tfoot','tr']);const dropAt=(x,y)=>{let t=document.elementFromPoint(x,y);if(!t||t===document.documentElement)t=document.body;const sv=t.closest&&t.closest('svg');if(sv)t=sv;const e=layerOf(t);let c=e,ref=null;if(e!==document.body&&leaf(e)){ref=e;c=layerOf(e.parentElement)}while(c!==document.body&&NOKIDS.has(c.tagName.toLowerCase())){const tb=TABLE.has(c.tagName.toLowerCase())?c.closest('table'):null;ref=tb?layerOf(tb):c;c=layerOf(ref.parentElement)}if(c!==document.body&&c.closest('[data-aegis-locked="true"]'))return null;
        const all=layerKids(c),vis=all.filter(shown),dir=flow(c),axis=dir==='row'||dir==='grid'?'x':'y';let index;
        const after=(r)=>dir==='grid'?(y>r.bottom||(y>=r.top&&x>r.left+r.width/2)):axis==='x'?x>r.left+r.width/2:y>r.top+r.height/2;
        if(ref&&vis.includes(ref))index=vis.indexOf(ref)+(after(ref.getBoundingClientRect())?1:0);else if(vis.length){let best=0,bd=Infinity;vis.forEach((k,i)=>{const r=k.getBoundingClientRect();const d=Math.hypot(Math.max(r.left-x,0,x-r.right),Math.max(r.top-y,0,y-r.bottom));if(d<bd){bd=d;best=i}});index=best+(after(vis[best].getBoundingClientRect())?1:0)}else index=0;
        const cb=box(c),cs=getComputedStyle(c),pl=parseFloat(cs.paddingLeft)||0,pr=parseFloat(cs.paddingRight)||0,pt=parseFloat(cs.paddingTop)||0;let line;
        const prev=vis[index-1]&&box(vis[index-1]),next=vis[index]&&box(vis[index]);
        if(!prev&&!next)line={x:cb.x+pl,y:cb.y+pt,width:Math.max(cb.width-pl-pr,8),height:0};
        else if(axis==='x'){const a=prev?prev.x+prev.width:next.x-4,b=next?next.x:prev.x+prev.width+4,ref2=next||prev;line={x:(a+b)/2,y:ref2.y,width:0,height:ref2.height}}
        else{const a=prev?prev.y+prev.height:next.y-4,b=next?next.y:prev.y+prev.height+4;line={x:cb.x+pl,y:(a+b)/2,width:Math.max(cb.width-pl-pr,8),height:0}}
        const domIndex=index<vis.length?all.indexOf(vis[index]):vis.length?all.indexOf(vis[vis.length-1])+1:all.length;const near=ref||vis[index-1]||vis[index];
        return {containerId:c===document.body?null:c.getAttribute('data-aegis-node-id'),index:domIndex,position:index+1,count:vis.length+1,direction:dir,name:nameOf(c),line,containerTag:c.tagName.toLowerCase(),nearTag:near?near.tagName.toLowerCase():null}};
      window.addEventListener('message',e=>{const d=e.data;if(e.source!==parent||d?.nonce!==${JSON.stringify(nonce)})return;
        if(d.type==='aegis-design-patch'&&typeof d.html==='string'){if(window.__aegisRuntime){try{window.__aegisRuntime.update(d.html);drag=null;ruleList=null;reply('aegis-design-patched',d.request,{ok:true})}catch{reply('aegis-design-patched',d.request,{ok:false})}return}try{patchDocument(d.html);drag=null;ruleList=null;reply('aegis-design-patched',d.request,{ok:true})}catch{reply('aegis-design-patched',d.request,{ok:false})}return}
        if(d.type==='aegis-design-drag-start'){const t=byId(d.nodeId);if(!t||t.closest('[data-aegis-locked="true"]')||!t.parentElement||getComputedStyle(t).position==='absolute'||getComputedStyle(t).position==='fixed'){reply('aegis-design-drag-state',d.request,{ok:false});return}drag={node:t,parent:t.parentElement,next:t.nextSibling,style:t.getAttribute('style'),at:null,origin:[...t.parentElement.children].filter(k=>k!==t&&k.hasAttribute('data-aegis-node-id')).indexOf(t.nextElementSibling)};if(drag.origin<0)drag.origin=[...t.parentElement.children].filter(k=>k!==t&&k.hasAttribute('data-aegis-node-id')).length;t.style.setProperty('pointer-events','none','important');t.style.setProperty('opacity','.35','important');t.style.setProperty('outline','2px dashed rgba(13,153,255,.7)','important');t.style.setProperty('outline-offset','-2px','important');reply('aegis-design-drag-state',d.request,{ok:true});return}
        if(d.type==='aegis-design-drag-over'&&drag&&Number.isFinite(d.x)&&Number.isFinite(d.y)){const n=drag.node;let c=null;for(let e=document.elementFromPoint(d.x,d.y);e&&e!==document.documentElement;e=e.parentElement){if(e===n||n.contains(e)||!e.hasAttribute('data-aegis-node-id'))continue;if(e.closest('[data-aegis-locked="true"]'))continue;if(e===drag.parent){c=e;break}if(!/flex|grid/.test(getComputedStyle(e).display))continue;if(e.parentElement===drag.parent){const r=e.getBoundingClientRect(),m=Math.min(r.width,r.height)*.25;if(d.x<r.left+m||d.x>r.right-m||d.y<r.top+m||d.y>r.bottom-m)continue}c=e;break}
          if(!c)c=drag.parent;if(c!==drag.parent&&!drag.parent.contains(c)&&d.slack>0){const r=bcr(drag.parent);if(d.x>=r.left-d.slack&&d.x<=r.right+d.slack&&d.y>=r.top-d.slack&&d.y<=r.bottom+d.slack){let stay=c.contains(drag.parent);if(!stay){const q=c.getBoundingClientRect(),m=Math.min(q.width,q.height)*.25;stay=d.x<q.left+m||d.x>q.right-m||d.y<q.top+m||d.y>q.bottom-m}if(stay)c=drag.parent}}const kids=[...c.children].filter(k=>k!==n&&k.hasAttribute('data-aegis-node-id'));const vis=kids.filter(k=>getComputedStyle(k).display!=='none');const dir=flow(c);let index=0;if(vis.length){let best=0,bd=Infinity;vis.forEach((k,i)=>{const r=k.getBoundingClientRect();const dx=Math.max(r.left-d.x,0,d.x-r.right),dy=Math.max(r.top-d.y,0,d.y-r.bottom);const dist=Math.hypot(dx,dy);if(dist<bd){bd=dist;best=i}});const r=vis[best].getBoundingClientRect();const before=dir==='row'?d.x<r.left+r.width/2:dir==='column'||dir==='stack'?d.y<r.top+r.height/2:(d.y<r.top?true:d.y>r.bottom?false:d.x<r.left+r.width/2);index=kids.indexOf(vis[best])+(before?0:1)}
          const id=c.getAttribute('data-aegis-node-id');if(!drag.at||drag.at.id!==id||drag.at.index!==index){drag.at={id,index};const ref=kids[index];if(ref)c.insertBefore(n,ref);else if(kids.length)kids[kids.length-1].after(n);else c.appendChild(n)}
          reply('aegis-design-drag-state',d.request,{ok:true,containerId:id,index,position:vis.filter(k=>kids.indexOf(k)<index).length,count:vis.length+1,direction:dir,name:c.getAttribute('data-aegis-layer-name')||c.tagName.toLowerCase(),containerRect:box(c),rect:box(n),moved:c!==drag.parent||index!==drag.origin});return}
        if(d.type==='aegis-design-drag-end'&&drag){const n=drag.node;if(!d.commit){if(drag.next&&drag.next.parentNode===drag.parent)drag.parent.insertBefore(n,drag.next);else drag.parent.appendChild(n)}if(drag.style===null)n.removeAttribute('style');else n.setAttribute('style',drag.style);drag=null;reply('aegis-design-drag-state',d.request,{ok:true});return}
        if(d.type==='aegis-design-preview-size'){const t=byId(d.nodeId);if(!t){reply('aegis-design-rects',d.request,{rects:{},height:0});return}if(!t.hasAttribute('data-aegis-orig-style'))t.setAttribute('data-aegis-orig-style',t.getAttribute('style')??'aegis:none');for(const k of ['width','height'])if(typeof d[k]==='string'){if(d[k])t.style.setProperty(k,d[k],'important');else t.style.removeProperty(k)}reply('aegis-design-rects',d.request,{rects:{[d.nodeId]:box(t)},height:Math.ceil(document.body.scrollHeight)});return}
        if(d.type==='aegis-design-preview-reset'){document.querySelectorAll('[data-aegis-insert-preview]').forEach(n=>n.remove());document.querySelectorAll('[data-aegis-orig-style]').forEach(t=>{const v=t.getAttribute('data-aegis-orig-style');t.removeAttribute('data-aegis-orig-style');if(v==='aegis:none')t.removeAttribute('style');else t.setAttribute('style',v)});return}
        if(d.type==='aegis-design-nodes-in'&&d.rect&&[d.rect.x,d.rect.y,d.rect.width,d.rect.height].every(Number.isFinite)){const q=d.rect,inside=t=>{if(!t.getClientRects().length||getComputedStyle(t).visibility==='hidden')return false;const b=box(t);return b.width>0&&b.height>0&&b.x>=q.x-1&&b.y>=q.y-1&&b.x+b.width<=q.x+q.width+1&&b.y+b.height<=q.y+q.height+1};const hits=nodes().filter(inside);const top=hits.filter(t=>!hits.some(o=>o!==t&&o.contains(t))).slice(0,50);reply('aegis-design-rects',d.request,{height:0,rects:Object.fromEntries(top.map(t=>[t.getAttribute('data-aegis-node-id'),box(t)]))});return}
        if(d.type==='aegis-design-drop-target'&&Number.isFinite(d.x)&&Number.isFinite(d.y)){reply('aegis-design-insert',d.request,{target:dropAt(d.x,d.y)});return}
        if(d.type==='aegis-design-preview-insert'){document.querySelectorAll('[data-aegis-insert-preview]').forEach(n=>n.remove());const c=typeof d.containerId==='string'?byId(d.containerId):document.body;if(!c||typeof d.tag!=='string'||!/^[a-z][a-z0-9]*$/.test(d.tag)){reply('aegis-design-insert',d.request,{});return}const n=document.createElement(d.tag);n.setAttribute('data-aegis-insert-preview','');n.setAttribute('data-aegis-node-id','aegis-insert-preview');n.textContent=String(d.text||'').slice(0,200);const all=layerKids(c),at=all[d.index];if(at)c.insertBefore(n,at);else if(all.length)all[all.length-1].after(n);else c.appendChild(n);const css=getComputedStyle(n);reply('aegis-design-insert',d.request,{rect:box(n),styles:Object.fromEntries(['font-family','font-size','font-weight','line-height','letter-spacing','text-align','color','padding'].map(k=>[k,css.getPropertyValue(k)]))});return}
        if(d.type==='aegis-design-styles'){const t=typeof d.nodeId==='string'?byId(d.nodeId):document.body;reply('aegis-design-styles',d.request,{css:t?cssOf(t):null});return}
        if(d.type==='aegis-design-layout'){const t=byId(d.nodeId);reply('aegis-design-layout',d.request,{layout:t?layout(t):null});return}
        if(d.type==='aegis-design-preview-style'&&d.styles&&typeof d.styles==='object'){const t=byId(d.nodeId);if(!t){reply('aegis-design-layout',d.request,{layout:null});return}if(!t.hasAttribute('data-aegis-orig-style'))t.setAttribute('data-aegis-orig-style',t.getAttribute('style')??'aegis:none');for(const [k,v] of Object.entries(d.styles).slice(0,12)){if(typeof v!=='string'||!/^[a-z-]+$/.test(k))continue;if(v)t.style.setProperty(k,v,'important');else t.style.removeProperty(k)}reply('aegis-design-layout',d.request,{layout:layout(t)});return}
        if(d.type==='aegis-design-mask'){document.querySelectorAll('[data-aegis-masked]').forEach(t=>t.removeAttribute('data-aegis-masked'));const t=typeof d.nodeId==='string'&&byId(d.nodeId);if(t)t.setAttribute('data-aegis-masked','');return}
        if(d.type==='aegis-design-measure'&&Array.isArray(d.ids)){const all=nodes();reply('aegis-design-rects',d.request,{height:Math.ceil(document.body.scrollHeight),rects:Object.fromEntries(d.ids.slice(0,500).map(id=>{const t=all.find(t=>t.getAttribute('data-aegis-node-id')===id);return [id,t&&rendered(t)?box(t):null]}))});return}
        if(d.type==='aegis-design-geometry'&&Array.isArray(d.ids)){reply('aegis-design-rects',d.request,{height:0,rects:{},geometry:Object.fromEntries(d.ids.slice(0,500).map(id=>{const t=byId(id);if(!t||!rendered(t))return [id,null];const c=getComputedStyle(t),contents=c.display==='contents';return [id,{rect:box(t),position:c.position,left:parseFloat(c.left)||0,top:parseFloat(c.top)||0,contents,kids:contents?layerKids(t).map(k=>k.getAttribute('data-aegis-node-id')).slice(0,200):[],within:innerBox(t.parentElement)}]}))});return}
        if(d.type==='aegis-design-copy-styles'&&Array.isArray(d.ids)){const out={},text={};const say=e=>{const k=e.getAttribute('data-aegis-node-id');if(!(k in text)&&!e.firstElementChild)text[k]=(e.textContent||'').slice(0,2000)};let budget=3000;for(const id of d.ids.slice(0,200)){const t=byId(id);if(!t)continue;const used=new Set();const note=m=>{for(const v of m.values())for(const x of v.matchAll(/var\\(\\s*(--[-\\w]+)/g))used.add(x[1])};const chain=[];for(let p=t.parentElement;p;p=p.parentElement)chain.unshift(p);const root=new Map();const cs=getComputedStyle(t);for(const p of chain)for(const [k,v] of flatCss(p))if(INH.has(k)){root.delete(k);root.set(k,/\\d(em|%)/.test(v)?cs.getPropertyValue(k):v)}for(const [k,v] of flatCss(t)){root.delete(k);root.set(k,v)}note(root);const maps=[[id,root]];say(t);for(const e of t.querySelectorAll('[data-aegis-node-id]')){if(--budget<0)break;say(e);const k=e.getAttribute('data-aegis-node-id');if(maps.some(x=>x[0]===k))continue;const m=flatCss(e);note(m);maps.push([k,m])}const carried=[];for(const n of used)if(!root.has(n)){const v=cs.getPropertyValue(n).trim();if(v)carried.push([n,v])}for(const [k,m] of maps)if(!(k in out))out[k]=[...(m===root?carried:[]),...m].map(([a,b])=>a+': '+b).join('; ')}reply('aegis-design-styles',d.request,{copy:out,text});return}
        if(d.type==='aegis-design-snapshot'){const keys=${JSON.stringify(editableLayerStyles)};reply('aegis-design-snapshot',d.request,{nodes:nodes().slice(0,2000).map(t=>{const css=getComputedStyle(t);const p=t.parentElement?.closest('[data-aegis-node-id]');return {id:t.getAttribute('data-aegis-node-id'),parent:p?.getAttribute('data-aegis-node-id')||undefined,name:t.getAttribute('data-aegis-layer-name')||undefined,rect:box(t),text:[...t.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim().slice(0,200),styles:Object.fromEntries(keys.map(k=>[k,css.getPropertyValue(k)]))}})});return}
        if(d.type==='aegis-design-select-node'&&typeof d.nodeId==='string'){send([...document.querySelectorAll('[data-aegis-node-id]')].find(t=>t.getAttribute('data-aegis-node-id')===d.nodeId),false,true);return}if(d.type!=='aegis-design-hit-test'||!Number.isFinite(d.x)||!Number.isFinite(d.y))return;let t=document.elementFromPoint(d.x,d.y);if(t?.closest('[data-aegis-locked="true"]'))return;send(t,d.hover===true)});
      </script>`
    : "";
  const components = runtime && Object.keys(available).length
    ? `<script type="${DESIGN_COMPONENTS_TYPE}" data-aegis-frame>${JSON.stringify(available).replace(/</g, "\\u003c")}</script>`
    : "";
  // A deck shows one slide; the host picks which (a frame-owned stylesheet, never the board).
  const deck = isDesignDeck(html)
    ? `<style data-aegis-frame data-aegis-slide-style>${deckSlideCss(options.slide ?? 0)}</style><script data-aegis-frame nonce="${nonce}">addEventListener('message',e=>{const d=e.data;if(e.source!==parent||d?.nonce!==${JSON.stringify(nonce)}||d.type!=='aegis-design-slide'||!Number.isInteger(d.index))return;const n=Math.max(0,d.index)+1;document.querySelector('style[data-aegis-slide-style]').textContent='[data-aegis-deck]>[data-aegis-slide]:not(:nth-child('+n+' of [data-aegis-slide])){display:none!important}';parent.postMessage({type:'aegis-design-slide-shown',nonce:${JSON.stringify(nonce)},index:d.index},'*')})</script>`
    : "";
  // The system's stylesheet comes first, so the board's own styles win.
  const system = options.system?.css ? `<style data-aegis-frame data-aegis-system>${options.system.css.replace(/<\/(style)/gi, "<\\/$1")}</style>` : "";
  const board = runtime
    ? `${components}<script data-aegis-frame data-aegis-runtime data-mode="${mode === "play" ? "play" : "edit"}" nonce="${nonce}">${DESIGN_RUNTIME_SCRIPT}</script>`
    : "";
  // parse5 serializes one document, and the sanitizer leaves <html> and <head>
  // bare, so it starts with exactly [<!DOCTYPE html>]<html><head>. The frame's
  // policy goes right there, before everything the board wrote; anything else
  // means the policy could land in the wrong place, so nothing is rendered.
  const doc = resolveFrameAssets(
    sanitizeDesignHtml(html, { normalizeLayers: options.preserveLayers !== false }),
    options.system?.assets,
  );
  const start = /^(?:<!DOCTYPE html>)?<html><head>/.exec(doc);
  if (!start) throw new Error("Board HTML did not sanitize to a plain document head.");
  const doctype = start[0].startsWith("<!DOCTYPE html>") ? "" : "<!DOCTYPE html>";
  return doctype + doc.slice(0, start[0].length) + framePrelude() + doc.slice(start[0].length);
  function framePrelude() {
    return `<meta data-aegis-frame http-equiv="Content-Security-Policy" content="${policy}"><meta data-aegis-frame charset="utf-8"><meta data-aegis-frame name="referrer" content="no-referrer">${system}<style data-aegis-frame>html{color-scheme:light}body{margin:0}*{box-sizing:border-box}[data-aegis-hidden="true"]{display:none!important}[data-aegis-masked]{-webkit-text-fill-color:transparent!important;-webkit-text-stroke-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important}</style>${deck}${inspector}${board}`;
  }
}
