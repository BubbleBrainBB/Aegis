const fs = require('node:fs')
const crypto = require('node:crypto')
const {gunzipSync} = require('node:zlib')
const {computeOperations,OperationKind} = require('electron-updater/out/differentialDownloader/downloadPlanBuilder')
const yaml = require('yaml')
const assert = require('node:assert/strict')
const [dir,seconds] = process.argv.slice(2)
const old = 'inputs/Aegis-0.1.9-arm64-mac.zip'
const name = 'Aegis-0.1.10-arm64-mac.zip'
const readMap = p => JSON.parse(gunzipSync(fs.readFileSync(p+'.blockmap')))
const base = fs.readFileSync(old)
const target = fs.readFileSync(dir+'/'+name)
const sha = b => crypto.createHash('sha512').update(b).digest('base64')
if (dir !== 'inputs') {
  const info = yaml.parse(fs.readFileSync(dir+'/latest-mac.yml','utf8'))
  for(const f of info.files) {
    const b = fs.readFileSync(dir+'/'+f.url)
    assert.equal(b.length,f.size)
    assert.equal(sha(b),f.sha512)
  }
  assert.equal(info.path,name)
  assert.equal(info.sha512,sha(target))
}
const plan = computeOperations(readMap(old),readMap(dir+'/'+name),{info(){},warn:console.warn})
const delta = plan.filter(op=>op.kind===OperationKind.DOWNLOAD)
const reconstructed = crypto.createHash('sha512')
for(const op of plan) reconstructed.update((op.kind===OperationKind.DOWNLOAD?target:base).subarray(op.start,op.end))
assert.equal(reconstructed.digest('base64'),sha(target))
const report = {dir,seconds:Number(seconds),zip:target.length,
  dmg:dir==='inputs'?null:fs.statSync(dir+'/'+name.replace('.zip','.dmg')).size,
  blockmap:fs.statSync(dir+'/'+name+'.blockmap').size,
  download:delta.reduce((s,op)=>s+op.end-op.start,0),ranges:delta.length,sha512:sha(target)}
console.log('RESULT', JSON.stringify(report))
fs.appendFileSync('metrics.jsonl',JSON.stringify(report)+'\n')
