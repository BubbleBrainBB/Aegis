// Use the actual AppImage updater and a loopback HTTP feed on a disposable runner.
// The adapter supplies the old app version and isolated paths without launching its UI.
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const { AppImageUpdater } = require('electron-updater/out/AppImageUpdater')
const { NodeHttpExecutor } = require('builder-util/out/nodeHttpExecutor')
const { version } = require('../../package.json')

const home = process.env.HOME
assert.equal(process.platform, 'linux')
assert.equal(process.env.GITHUB_ACTIONS, 'true')
assert.equal(process.env.APPIMAGE, path.join(home, 'Aegis.AppImage'))
assert(home.startsWith(process.env.RUNNER_TEMP + '/upgrade-'))
const allowed = ['latest-linux.yml', 'Aegis-' + version + '-linux-x86_64.AppImage']
const server = http.createServer((request, response) => {
  const name = new URL(request.url, 'http://127.0.0.1').pathname.slice(1)
  if (!allowed.includes(name)) return response.writeHead(404).end()
  const file = path.join('local-feed', name)
  const size = fs.statSync(file).size
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || '')
  const start = range ? Number(range[1]) : 0
  const end = range && range[2] ? Number(range[2]) : size - 1
  if (start > end || end >= size) return response.writeHead(416).end()
  if (range) response.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
  response.writeHead(range ? 206 : 200, { 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' })
  fs.createReadStream(file, { start, end }).pipe(response)
})

async function run() {
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const appUpdateConfigPath = path.join(home, 'app-update.yml')
  fs.writeFileSync(appUpdateConfigPath, 'updaterCacheDirName: isolated-cache\n')
  const updater = new AppImageUpdater(null, {
    name: 'Aegis', version: '0.1.9', isPackaged: true, userDataPath: home,
    baseCachePath: home, appUpdateConfigPath, whenReady: async () => {}
  })
  updater.httpExecutor = new NodeHttpExecutor()
  updater.setFeedURL({provider:'generic', url, useMultipleRangeRequest:false})
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = false
  const result = await updater.checkForUpdates()
  assert(result.isUpdateAvailable)
  assert.equal(result.updateInfo.version, version)
  await updater.downloadUpdate()
  assert.equal(updater.install(true, false), true)
  console.log('Installed via electron-updater from 0.1.9 to', version)
}
server.listen(0, '127.0.0.1', () => {
  run().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => server.close())
})
