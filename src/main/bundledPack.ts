import { app } from 'electron'
import path from 'path'
import fs from 'fs-extra'
import { loadInstances } from './instances'
import { readFpackUrlFormat } from './modpacks'
import { createInstanceShortcut } from './shortcuts'

/**
 * Instalador propio de un modpack («WinterTales-Setup-1.0.0.exe»…): es el instalador
 * del launcher de siempre, compilado con un .fpack dentro (resources/pack/pack.fpack,
 * ver .github/workflows/pack-installer.yml). Así no es otra aplicación: se instala
 * el launcher y, la primera vez que se abre, ofrece instalar ese modpack con la
 * ventana normal de los .fpack y deja su acceso directo en el escritorio.
 *
 * Solo se ofrece una vez por modpack (se apunta en userData/bundled-pack.json). Si
 * ya hay una instancia de ese modpack, no se vuelve a instalar: solo se asegura el
 * acceso directo. Una actualización normal del launcher quita el .fpack (no va en
 * las versiones normales), pero para entonces ya está hecho.
 *
 * En desarrollo se prueba con FPORT1_BUNDLED_PACK=<ruta a un .fpack>.
 */

function bundledPath(): string {
  if (process.env.FPORT1_BUNDLED_PACK) return process.env.FPORT1_BUNDLED_PACK
  return path.join(process.resourcesPath ?? '', 'pack', 'pack.fpack')
}

function stateFile(): string {
  return path.join(app.getPath('userData'), 'bundled-pack.json')
}

async function readState(): Promise<{ done: string[] }> {
  const s = await fs.readJson(stateFile()).catch(() => null)
  return { done: Array.isArray(s?.done) ? s.done : [] }
}

async function markDone(url: string): Promise<void> {
  const s = await readState()
  if (!s.done.includes(url)) s.done.push(url)
  await fs.writeJson(stateFile(), s, { spaces: 2 }).catch(() => {})
}

const sameUrl = (a?: string, b?: string): boolean =>
  !!a && !!b && a.trim().replace(/\/+$/, '').toLowerCase() === b.trim().replace(/\/+$/, '').toLowerCase()

/**
 * Al arrancar: el .fpack que hay que ofrecer instalar, o null. Si ya hay una
 * instancia de ese modpack, se le pone el acceso directo y no se ofrece nada.
 */
export async function pendingBundledPack(): Promise<string | null> {
  try {
    const file = bundledPath()
    if (!(await fs.pathExists(file))) return null
    const link = await readFpackUrlFormat(file)
    if (!link) return null
    if ((await readState()).done.some((u) => sameUrl(u, link.manifestUrl))) return null
    const existing = (await loadInstances()).find((i) => sameUrl(i.modpackUrl, link.manifestUrl))
    if (existing) {
      await createInstanceShortcut(existing.id).catch((e) => console.warn('[Instalador] Acceso directo:', e))
      await markDone(link.manifestUrl)
      return null
    }
    return file
  } catch (e) {
    console.warn('[Instalador] No se pudo leer el modpack incluido:', e)
    return null
  }
}

/** Tras instalar un .fpack: si era el del instalador, su acceso directo en el escritorio. */
export async function afterFpackInstalled(fpackPath: string, instanceId: string): Promise<void> {
  try {
    if (path.resolve(fpackPath).toLowerCase() !== path.resolve(bundledPath()).toLowerCase()) return
    const link = await readFpackUrlFormat(fpackPath)
    await createInstanceShortcut(instanceId)
    if (link) await markDone(link.manifestUrl)
  } catch (e) {
    console.warn('[Instalador] No se pudo crear el acceso directo:', e)
  }
}
