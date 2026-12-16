// Keep the same native files, signing, helper and update settings as release.yml.
const config = require('../../electron-builder.config.cjs')
const arch = process.env.RC_ARCH
if (!['x64','arm64'].includes(arch)) throw Error('Unexpected architecture')
config.mac.target = ['zip','dmg'].map(target => ({target, arch: [arch]}))
config.compression = process.env.COMPRESSION === 'maximum' ? 'maximum' : 'normal'
config.dmg = { ...config.dmg, format: 'UDBZ' }
module.exports = config
