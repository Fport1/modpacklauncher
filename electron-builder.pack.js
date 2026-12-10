// Instalador propio de un modpack: el launcher de siempre (misma app, mismo appId,
// misma firma y las mismas actualizaciones) con un .fpack dentro, en
// resources/pack/pack.fpack. La primera vez que se abre ofrece instalar ese modpack
// y deja su acceso directo en el escritorio (src/main/bundledPack.ts).
//
// Solo cambian los nombres de los archivos (WinterTales-Setup-1.0.0.exe…) y que no
// se generan los .zip de macOS, que solo sirven para la autoactualización.
//
// Lo usa .github/workflows/pack-installer.yml con:
//   PACK_NAME     nombre que sale en los archivos (WinterTales)
//   PACK_VERSION  versión del modpack (1.0.0)
// y el .fpack ya escrito en pack-build/pack.fpack.
const fs = require('fs')
const path = require('path')
const yaml = require('js-yaml')

const base = yaml.load(fs.readFileSync(path.join(__dirname, 'electron-builder.yml'), 'utf8'))

const name = String(process.env.PACK_NAME || '').trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
const version = String(process.env.PACK_VERSION || '').trim().replace(/[^A-Za-z0-9._-]+/g, '')
if (!name || !version) throw new Error('Faltan PACK_NAME y PACK_VERSION')
if (!fs.existsSync(path.join(__dirname, 'pack-build', 'pack.fpack'))) throw new Error('Falta pack-build/pack.fpack')

module.exports = {
  ...base,
  extraResources: [...(base.extraResources || []), { from: 'pack-build', to: 'pack' }],
  nsis: { ...base.nsis, artifactName: `${name}-Setup-${version}.\${ext}` },
  mac: { ...base.mac, target: [{ target: 'dmg', arch: ['x64', 'arm64'] }] },
  dmg: { ...base.dmg, artifactName: `${name}-${version}-\${arch}.\${ext}` },
  appImage: { ...(base.appImage || {}), artifactName: `${name}-${version}-\${arch}.\${ext}` },
}
