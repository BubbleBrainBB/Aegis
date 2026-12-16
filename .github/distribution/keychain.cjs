const fs = require('node:fs')
const file = 'node_modules/app-builder-lib/out/codeSign/macCodeSign.js'
if (require('app-builder-lib/package.json').version !== '26.15.7') throw Error('recheck upstream')
let s = fs.readFileSync(file,'utf8')
for (const [oldText, newText] of [
  ['importCerts(keychainFile, certPaths, cscPasswords)', 'importCerts(keychainFile, certPaths, cscPasswords, keychainPassword)'],
  ['function importCerts(keychainFile, paths, keyPasswords)', 'function importCerts(keychainFile, paths, keyPasswords, keychainPassword)'],
  ['"apple-tool:,apple:", "-s", "-k", password, keychainFile', '"apple-tool:,apple:", "-s", "-k", keychainPassword, keychainFile'],
  ['const keychainPassword = (0, crypto_1.randomBytes)(32).toString("base64");', 'const keychainPassword = (0, crypto_1.randomBytes)(32).toString("base64"); console.log("::add-mask::" + keychainPassword);']
]) {
  if (s.split(oldText).length !== 2) throw Error('unexpected builder source')
  s = s.replace(oldText, newText)
}
fs.writeFileSync(file,s)
