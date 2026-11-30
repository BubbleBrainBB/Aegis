import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tmp = await mkdtemp(path.join(os.tmpdir(), 'aegis-pr-test-'));
const main = String.raw`
const {app,BrowserWindow,ipcMain}=require('electron');
// CI runners have Reduce Motion on; tests expect the default motion preference.
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const root=process.env.QA_ROOT;
app.setPath('userData',path.join(__dirname,'profile'));app.setAppPath(__dirname);
const sessions=require(path.join(root,'dist-electron/electron/libs/session-store.js'));
const service=require(path.join(root,'dist-electron/electron/libs/session-pull-requests.js'));
const lookup=require(path.join(root,'dist-electron/electron/libs/git-pull-requests.js'));
const repo=path.join(__dirname,'repo');fs.mkdirSync(repo);
const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
git('init','-b','feature/pr');git('-c','user.name=QA','-c','user.email=qa@example.invalid','commit','--allow-empty','-m','test');git('remote','add','origin','https://github.com/test/project.git');
const url='https://github.com/test/project/pull/42';
const fixture=path.join(__dirname,'fixture.json');process.env.QA_GH_FIXTURE=fixture;process.env.PATH=path.join(__dirname,'bin')+path.delimiter+process.env.PATH;
const setMode=(mode,extra={})=>fs.writeFileSync(fixture,JSON.stringify({mode,...extra}));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 try {
  sessions.initialize();
  const a=sessions.createSession({title:'PR test',cwd:repo,provider:'kimi'});
  const b=sessions.createSession({title:'Other task',cwd:repo,provider:'codex'});
  const input={sessionId:a.id,cwd:repo,repoRoot:fs.realpathSync(repo),headBranch:'feature/pr',url};
  const query={cwd:repo,branch:'feature/pr',originRepo:{owner:'test',repo:'project'}};
  setMode('none');assert.equal((await lookup.getGitPullRequestInfo(query)).status,'not_found');
  setMode('auth');assert.equal((await lookup.getGitPullRequestInfo(query)).status,'unknown');
  setMode('malformed');assert.equal((await lookup.getGitPullRequestInfo(query)).status,'unknown');
  setMode('found');{const found=(await lookup.getGitPullRequestInfo(query)).pr;assert.equal(found.number,42);assert.equal(found.additions,12);assert.equal(found.deletions,3);assert.equal(found.isDraft,false);}
  assert.equal((await lookup.getGitPullRequestInfo({...query,branch:'HEAD'})).status,'not_found');
  assert.equal((await lookup.getGitPullRequestInfo({...query,originRepo:null})).status,'not_found');
  await assert.rejects(service.attachTaskPullRequest({...input,sessionId:'missing'}),/no longer/);
  await assert.rejects(service.attachTaskPullRequest({...input,headBranch:'stale'}),/branch changed/);
  await assert.rejects(service.attachTaskPullRequest({...input,url:'https://github.com/other/repo/pull/42'}),/branch changed/);
  await assert.rejects(service.attachTaskPullRequest({...input,url:'file:///tmp/pull/42'}),/Invalid/);
  await assert.rejects(service.attachTaskPullRequest({...input,url:url.replace('/42','/99')}),/verify/);
  assert.deepEqual(await service.listTaskPullRequests(a.id),[]);
  const first=await service.attachTaskPullRequest(input);assert.equal(first.created,true);
  assert.equal((await service.attachTaskPullRequest(input)).created,false,'idempotent attachment');
  assert.deepEqual(await service.listTaskPullRequests(b.id),[],'task isolation');
  sessions.close();sessions.initialize();assert.equal((await service.listTaskPullRequests(a.id))[0].url,url,'SQLite persistence');
  git('checkout','-b','other');setMode('merged');
  assert.equal((await service.listTaskPullRequests(a.id,true))[0].state,'merged','refresh by URL survives branch change');
  assert.equal(sessions.listSessionPullRequests(a.id)[0].state,'merged','refresh stores the new state for the sidebar');
  setMode('auth');const failed=await service.listTaskPullRequests(a.id,true);assert.equal(failed.length,1);assert.equal(failed[0].lookupStatus,'unknown');
  setMode('none');assert.equal((await service.listTaskPullRequests(a.id,true))[0].lookupStatus,'not_found');
  service.detachTaskPullRequest(a.id,url,first.pr.attachedAt+1);assert.equal(sessions.listSessionPullRequests(a.id).length,1,'stale Undo cannot remove attachment');
  service.detachTaskPullRequest(a.id,url,first.pr.attachedAt);assert.equal(sessions.listSessionPullRequests(a.id).length,0);
  git('checkout','feature/pr');setMode('found',{delay:0.3});
  const pending=service.attachTaskPullRequest(input);await delay(130);git('checkout','other');await assert.rejects(pending,/branch changed/);
  assert.equal(sessions.listSessionPullRequests(a.id).length,0,'branch switch during lookup is rejected');
  git('checkout','feature/pr');setMode('found');await service.attachTaskPullRequest(input);
  git('checkout','other');setMode('found',{number:43});
  await service.attachTaskPullRequest({...input,headBranch:'other',url:url.replace('/42','/43')});
  assert.equal(sessions.listSessionPullRequests(a.id).length,2,'multiple associations survive checkout');
  const current=sessions.listSessionPullRequests(a.id);setMode('found',{delay:0.3});
  const refresh=service.listTaskPullRequests(a.id,true);await delay(100);
  for(const pr of current)service.detachTaskPullRequest(a.id,pr.url,pr.attachedAt);
  assert.equal((await refresh).length,0,'refresh does not resurrect removed attachments');
  // Real preload + trusted IPC + broadcast with a separate hidden renderer.
  require(path.join(root,'dist-electron/electron/ipc/session-pull-requests.js')).setupSessionPullRequestsIPC();
  ipcMain.on('get-ui-resume-state-sync',e=>{e.returnValue=null});ipcMain.on('renderer-state:get-all-sync',e=>{e.returnValue={}});
  const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false,preload:path.join(root,'dist-electron/electron/preload.cjs')}});
  await win.loadFile(path.join(__dirname,'dist-react/index.html'));
  const js=code=>win.webContents.executeJavaScript(code,true);
  await js('window.changes=[];window.electron.onSessionPullRequestsChanged(id=>window.changes.push(id));true');
  setMode('found',{number:43});
  const attached=await js('window.electron.attachSessionPullRequest('+JSON.stringify({...input,headBranch:'other',url:url.replace('/42','/43')})+')');
  assert.equal(attached.created,true);assert.equal((await js('window.electron.listSessionPullRequests('+JSON.stringify(a.id)+')')).length,1);
  setMode('merged',{number:43});
  assert.equal((await js('window.electron.listSessionPullRequests('+JSON.stringify(a.id)+',true)'))[0].state,'merged');
  assert.equal((await js('window.electron.listSessionPullRequests('+JSON.stringify(a.id)+',true)'))[0].state,'merged');
  assert.deepEqual(await js('window.changes'),[a.id,a.id],'a refresh that stores a new state broadcasts once');
  await js('window.electron.detachSessionPullRequest('+JSON.stringify(a.id)+','+JSON.stringify(attached.pr.url)+','+attached.pr.attachedAt+')');
  assert.deepEqual(await js('window.changes'),[a.id,a.id,a.id]);
  assert.equal((await js('window.electron.listSessionPullRequests('+JSON.stringify(a.id)+')')).length,0);
  await service.attachTaskPullRequest({...input,headBranch:'other',url:url.replace('/42','/43')});
  sessions.deleteSession(a.id);assert.equal(sessions.listSessionPullRequests(a.id).length,0,'task deletion cascades');

  // A renamed owner: the remote and older associations keep the old name, GitHub reports the new one.
  const moved=path.join(__dirname,'moved');fs.mkdirSync(moved);
  const movedGit=(...args)=>execFileSync('git',args,{cwd:moved,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  movedGit('init','-b','feature/pr');movedGit('-c','user.name=QA','-c','user.email=qa@example.invalid','commit','--allow-empty','-m','test');
  movedGit('remote','add','origin','https://github.com/old-owner/project.git');
  const movedRoot=fs.realpathSync(moved);
  const oldPr=n=>'https://github.com/old-owner/project/pull/'+n,newPr=n=>'https://github.com/new-owner/project/pull/'+n;
  const c=sessions.createSession({title:'Moved',cwd:moved,provider:'claude'});
  const movedInput={sessionId:c.id,cwd:moved,repoRoot:movedRoot,headBranch:'feature/pr',url:newPr(42)};
  setMode('found',{owner:'new-owner'});
  await assert.rejects(service.attachTaskPullRequest({...movedInput,url:'https://github.com/other/project/pull/42'}),/branch changed/,'still guards a renamed repository');
  assert.equal((await service.attachTaskPullRequest(movedInput)).created,true,'attach under the new owner from the old remote');
  const old=(n,attachedAt)=>({number:n,title:'Before rename',state:'open',url:oldPr(n),repoRoot:movedRoot,headBranch:'feature/pr',attachedAt});
  sessions.attachSessionPullRequest(c.id,old(42,1));sessions.attachSessionPullRequest(c.id,old(7,2));
  setMode('merged',{owner:'new-owner'});
  const refreshed=await service.listTaskPullRequests(c.id,true);
  assert.deepEqual(refreshed.map(pr=>[pr.url,pr.state]),[[newPr(42),'merged'],[newPr(7),'merged']],'refresh follows the rename');
  assert.deepEqual(sessions.listSessionPullRequests(c.id).map(pr=>pr.url),[newPr(42),newPr(7)],'old URLs move; a duplicate folds into the new one');
  const d=sessions.createSession({title:'Moved sidebar',cwd:moved,provider:'claude'});
  sessions.attachSessionPullRequest(d.id,old(8,3));
  const sidebarPrs=await service.listSidebarPullRequests(true);
  assert.deepEqual(sidebarPrs[d.id].map(pr=>[pr.url,pr.state]),[[newPr(8),'merged']],'sidebar refresh follows the rename');
  assert.equal(sessions.listSessionPullRequests(d.id)[0].url,newPr(8));
  // An agent's gh pr merge refreshes the sidebar at once, past the once-a-minute limit.
  const e=sessions.createSession({title:'Merged by agent',cwd:moved,provider:'antigravity'});
  sessions.attachSessionPullRequest(e.id,{number:9,title:'Verified PR',state:'open',url:newPr(9),isDraft:false,additions:12,deletions:3,repoRoot:movedRoot,headBranch:'feature/pr',attachedAt:4});
  setMode('found',{owner:'new-owner'});
  assert.equal(await service.refreshSidebarPullRequestsNow(),false,'nothing changed');
  setMode('merged',{owner:'new-owner'});
  assert.equal((await service.listSidebarPullRequests(true))[e.id][0].state,'open','the poll is rate-limited');
  assert.equal(await service.refreshSidebarPullRequestsNow(),true,'a forced refresh sees the merge');
  assert.equal((await service.listSidebarPullRequests(false))[e.id][0].state,'merged');
  assert.equal(sessions.listSessionPullRequests(e.id)[0].state,'merged');
  sessions.close();win.destroy();console.log('session-pull-requests: command execution, error classification, validation, SQLite persistence, multiple PRs, race guards, preload/IPC/broadcast, deletion, renamed owner, forced refresh passed');app.exit(0);
 }catch(error){console.error(error);app.exit(1)}
});
`;
const gh = `#!/usr/bin/python3
import os, sys, json, time
args = sys.argv[1:]
if '--head' in args:
    print('unknown flag: --head', file=sys.stderr); sys.exit(1)
f = json.load(open(os.environ['QA_GH_FIXTURE']))
if args[:2] == ['repo', 'view']:
    assert args[3:] == ['--json', 'nameWithOwner', '--jq', '.nameWithOwner'] and args[2].startswith('https://github.com/'), args
    name = args[2][len('https://github.com/'):]
    print({'old-owner/project': 'new-owner/project'}.get(name, name)); sys.exit(0)
assert args[:2] == ['pr', 'view'] and args[2] and args[3] == '--repo' and args[5:] == ['--json', 'number,title,state,url,isDraft,additions,deletions'], args
time.sleep(f.get('delay', 0))
mode = f['mode']
if mode in ['none', 'auth']:
    print('no pull requests found for branch' if mode == 'none' else 'authentication required', file=sys.stderr); sys.exit(1)
if mode == 'malformed':
    print('{broken json'); sys.exit(0)
number = int(args[2].rsplit('/', 1)[1]) if args[2].startswith('https://') else f.get('number', 42)
url = 'https://github.com/' + f.get('owner', 'test') + '/project/pull/' + str(number)
print(json.dumps(dict(number=number, title='Verified PR', state='MERGED' if mode == 'merged' else 'OPEN', url=url, isDraft=False, additions=12, deletions=3)))
`;
try {
  await mkdir(path.join(tmp,'bin'));await mkdir(path.join(tmp,'dist-react'));await mkdir(path.join(tmp,'profile'));
  await writeFile(path.join(tmp,'bin/gh'),gh,{mode:0o755});
  await writeFile(path.join(tmp,'main.cjs'),main);await writeFile(path.join(tmp,'dist-react/index.html'),'<!doctype html><title>PR IPC test</title>');
  await new Promise((resolve,reject)=>{
    const env={...process.env,QA_ROOT:root};delete env.ELECTRON_RUN_AS_NODE;
    const child=spawn(path.join(root,'node_modules/.bin/electron'),[path.join(tmp,'main.cjs')],{cwd:root,env,stdio:'inherit'});
    const timer=setTimeout(()=>{child.kill();reject(Error('PR test timed out'));},60000);
    child.on('error',reject);child.on('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error('PR test failed: '+code))});
  });
} finally {await rm(tmp,{recursive:true,force:true});}
