import axios from 'axios'
import fs from 'fs-extra'
import path from 'path'
import crypto from 'crypto'
import os from 'os'
import AdmZip from 'adm-zip'
import type { ModpackManifest, ModpackProtection, OpDetail, PackFile, Modloader, PublishedModpack } from '../shared/types'
import { APP_VERSION } from '../shared/types'
import { getInstanceGameDir, resolveInstanceDir, updateInstance, loadInstances } from './instances'
import { downloadFile, fileMatchesHash, fileExists } from './downloader'
import type { ProgressCallback } from './downloader'
import { checkCancel } from './cancelToken'
import { uploadReleaseAsset } from './githubUpload'
import { safeJoin, trySafeJoin } from './paths'
import { checkProtectedInstall, decryptPackZip, encryptPackZip, isProtected, protectInstance, setVaultRestorer } from './protection'
import { nativeAvailable, nativeZipCreate, nativeZipExtract } from './native'
import { compareParsed, parseModpackVersion } from '../shared/modpackVersion'
import { applyPackJava } from './packJava'

// ── URL normalizer ──────────────────────────────────────────────────────────

export function normalizeUrl(url: string): string {
  const gdriveFile = url.match(/drive\.google\.com\/file\/d\/([^/?]+)/)
  if (gdriveFile) return `https://drive.google.com/uc?export=download&id=${gdriveFile[1]}&confirm=t`

  const gdriveOpen = url.match(/drive\.google\.com\/open\?id=([^&]+)/)
  if (gdriveOpen) return `https://drive.google.com/uc?export=download&id=${gdriveOpen[1]}&confirm=t`

  if (url.includes('dropbox.com')) {
    return url
      .replace('www.dropbox.com', 'dl.dropboxusercontent.com')
      .replace('?dl=0', '?dl=1')
  }

  return url
}

// ── Unified file list (new + legacy format) ────────────────────────────────

export function getEffectiveFiles(manifest: ModpackManifest): PackFile[] {
  if (manifest.files && manifest.files.length > 0) return manifest.files

  const files: PackFile[] = []
  for (const mod of manifest.mods ?? []) {
    if (mod.side === 'server') continue
    files.push({ path: `mods/${mod.filename}`, url: mod.url, sha256: mod.sha256 })
  }
  for (const config of manifest.configs ?? []) {
    files.push({ path: config.path, url: config.url, sha256: config.sha256 })
  }
  return files
}

// ── Local manifest storage ─────────────────────────────────────────────────

async function getMetaPath(instanceId: string): Promise<string> {
  const gameDir = await getInstanceGameDir(instanceId)
  return path.join(gameDir, '.modpack-meta.json')
}

export async function saveLocalManifest(instanceId: string, manifest: ModpackManifest): Promise<void> {
  // La llave del files.zip de un modpack protegido no se deja en la carpeta del juego
  const { filesZipCipher: _key, ...rest } = manifest
  await fs.writeJson(await getMetaPath(instanceId), rest, { spaces: 2 })
}

/** Descarga files.zip; si el modpack es protegido viene cifrado y se descifra aquí. */
async function downloadPackZip(manifest: ModpackManifest, dest: string, onProgress: ProgressCallback | undefined, label: string): Promise<void> {
  const raw = manifest.filesZipCipher ? `${dest}.enc` : dest
  await downloadFile(normalizeUrl(manifest.filesZip!), raw, (c, t, _name, detail) =>
    onProgress?.(c, t, label, { ...detail, phase: label }))
  if (manifest.filesZipCipher) {
    try {
      await decryptPackZip(raw, dest, manifest.filesZipCipher)
    } catch (e) {
      // Llegó dañado (p. ej. una conexión que se corta y se retoma mal): otra vez, desde cero
      console.warn('[modpack] files.zip no se pudo descifrar, se vuelve a descargar entero:', (e as Error).message)
      await fs.remove(raw).catch(() => {})
      await fs.remove(dest).catch(() => {})
      await downloadFile(normalizeUrl(manifest.filesZip!), raw, (c, t, _name, detail) =>
        onProgress?.(c, t, label, { ...detail, phase: label }))
      await decryptPackZip(raw, dest, manifest.filesZipCipher)
    } finally { await fs.remove(raw).catch(() => {}) }
  }
}

export interface InstallOptions {
  /** Cuenta a la que se ata un modpack con «cuenta obligatoria» */
  account?: { uuid: string; name: string }
}

export async function loadLocalManifest(instanceId: string): Promise<ModpackManifest | null> {
  const p = await getMetaPath(instanceId)
  if (!(await fs.pathExists(p))) return null
  return fs.readJson(p).catch(() => null)
}

// ── AES-256-GCM encryption ─────────────────────────────────────────────────

interface EncryptedPayload {
  enc: true
  iv: string
  salt: string
  tag: string
  data: string
}

function deriveKey(password: string, salt: Buffer): Buffer {
  return crypto.pbkdf2Sync(password, salt, 100_000, 32, 'sha256')
}

export function encryptManifest(manifest: ModpackManifest, password: string): EncryptedPayload {
  const salt = crypto.randomBytes(16)
  const iv = crypto.randomBytes(12)
  const key = deriveKey(password, salt)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const plain = JSON.stringify(manifest)
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = (cipher as ReturnType<typeof crypto.createCipheriv> & { getAuthTag(): Buffer }).getAuthTag()
  return {
    enc: true,
    iv: iv.toString('base64'),
    salt: salt.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64')
  }
}

function decryptManifest(payload: EncryptedPayload, password: string): ModpackManifest {
  const salt = Buffer.from(payload.salt, 'base64')
  const iv = Buffer.from(payload.iv, 'base64')
  const tag = Buffer.from(payload.tag, 'base64')
  const data = Buffer.from(payload.data, 'base64')
  const key = deriveKey(password, salt)
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
    ;(decipher as ReturnType<typeof crypto.createDecipheriv> & { setAuthTag(t: Buffer): void }).setAuthTag(tag)
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()])
    return JSON.parse(decrypted.toString('utf8')) as ModpackManifest
  } catch {
    const err = new Error('Clave incorrecta')
    ;(err as NodeJS.ErrnoException).code = 'WRONG_KEY'
    throw err
  }
}

// ── Manifest fetching ──────────────────────────────────────────────────────

export async function fetchManifest(url: string, key?: string, depth = 0): Promise<ModpackManifest> {
  url = url.trim()
  // Se acepta también el enlace de instalar de una web (modpacklauncher://install?url=…)
  if (/^modpacklauncher:/i.test(url)) {
    const inner = new URL(url).searchParams.get('url')
    if (!inner) throw new Error('Ese enlace del launcher no lleva la dirección del modpack.')
    url = inner
  }
  if (!/^https?:\/\//i.test(url)) throw new Error('El enlace tiene que empezar por https://')
  const { data } = await axios.get<unknown>(url, {
    timeout: 15_000,
    headers: { 'Cache-Control': 'no-cache' }
  })

  // Un .fpack «de enlace» subido a internet: lleva dentro la dirección del modpack
  if (data && typeof data === 'object' && typeof (data as Record<string, unknown>).manifestUrl === 'string' && depth < 2) {
    const d = data as { manifestUrl: string; accessKey?: string }
    return fetchManifest(d.manifestUrl, key ?? d.accessKey, depth + 1)
  }
  if (typeof data === 'string' && /<html|<!doctype/i.test(data.slice(0, 500))) {
    throw new Error('Ese enlace es una página web, no un modpack. Usa el enlace del modpack (el que termina en modpack.json), el botón «Instalar» de la web o el archivo .fpack.')
  }
  if (!data || typeof data !== 'object') {
    throw new Error('Ese enlace no es de un modpack. Si es un archivo .fpack, descárgalo y ábrelo en Modpacks › Con un archivo .fpack.')
  }

  if (data && typeof data === 'object' && (data as Record<string, unknown>).enc === true) {
    if (!key) {
      const err = new Error('ENCRYPTED')
      ;(err as NodeJS.ErrnoException).code = 'ENCRYPTED'
      throw err
    }
    const manifest = decryptManifest(data as EncryptedPayload, key)
    validateManifest(manifest)
    return manifest
  }

  validateManifest(data)
  return data as ModpackManifest
}

function validateManifest(m: unknown): asserts m is ModpackManifest {
  const man = m as ModpackManifest
  if (!man.id || !man.name || !man.version || !man.minecraft || !man.modloader) {
    throw new Error('Manifiesto inválido: faltan campos requeridos (id, name, version, minecraft, modloader)')
  }
}

// ── Install ────────────────────────────────────────────────────────────────

export async function installModpack(
  instanceId: string,
  manifest: ModpackManifest,
  onProgress?: ProgressCallback,
  opts: InstallOptions = {}
): Promise<{ javaWarning: string | null }> {
  const gameDir = await getInstanceGameDir(instanceId)
  // Protegido: antes de descargar nada, que no esté caducado ni instalado ya
  const problem = await checkProtectedInstall(manifest, opts.account, instanceId)
  if (problem) throw new Error(problem)

  if (manifest.filesZip) {
    const tmpZip = path.join(os.tmpdir(), `modpack-${instanceId}-${Date.now()}.zip`)
    try {
      checkCancel()
      onProgress?.(0, 2, 'Descargando modpack...', { phase: 'Descarga del modpack' })
      console.log(`[modpack] Descargando ${manifest.name} ${manifest.version} desde ${manifest.filesZip}`)
      await downloadPackZip(manifest, tmpZip, onProgress, 'Descargando modpack...')
      checkCancel()
      // Con Rust se descomprime en varios hilos y sin meter el zip entero en memoria
      const viaNative = nativeAvailable() && await nativeZipExtract(tmpZip, gameDir, { keepExisting: [...FIRST_RUN_FILES] },
        (p) => onProgress?.(p.done, p.total, 'Extrayendo archivos...', { phase: 'Extracción', filesDone: p.done, filesTotal: p.total, file: p.msg }))
        .then((r) => { console.log(`[modpack] Extraídos ${r.written} archivos con Rust (${r.skipped} del jugador sin tocar, ${r.unsafe} rutas inseguras ignoradas)`); return true })
        .catch((e) => { console.warn('[modpack] Extracción con Rust fallida, se hace en JavaScript:', (e as Error).message); return false })
      const zip = viaNative ? null : new AdmZip(tmpZip)
      const entries = zip ? zip.getEntries().filter(e => !e.isDirectory) : []
      if (zip) console.log(`[modpack] Descargado, extrayendo ${entries.length} archivos`)
      if (zip) onProgress?.(0, entries.length, 'Extrayendo archivos...', { phase: 'Extracción', filesDone: 0, filesTotal: entries.length })
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]
        const destPath = trySafeJoin(gameDir, entry.entryName)
        if (!destPath) {
          console.warn(`[modpack] Entrada de ZIP insegura ignorada: ${entry.entryName}`)
          continue
        }
        if (!(await isPlayerOwned(entry.entryName, destPath))) {
          await fs.ensureDir(path.dirname(destPath))
          await fs.writeFile(destPath, entry.getData())
        }
        if (i % 50 === 0 || i === entries.length - 1) {
          onProgress?.(i + 1, entries.length, 'Extrayendo archivos...', {
            phase: 'Extracción', filesDone: i + 1, filesTotal: entries.length, file: entry.entryName
          })
        }
      }
    } finally {
      await fs.remove(tmpZip).catch(() => {})
    }
  } else {
    const files = getEffectiveFiles(manifest)
    for (let i = 0; i < files.length; i++) {
      checkCancel()
      const file = files[i]
      const destPath = safeJoin(gameDir, file.path)
      onProgress?.(i, files.length, `Descargando ${path.basename(file.path)}...`, {
        phase: 'Archivos del modpack', filesDone: i, filesTotal: files.length, file: file.path
      })
      await fs.ensureDir(path.dirname(destPath))
      const exists = await fileExists(destPath)
      const valid = exists && file.sha256 ? await fileMatchesHash(destPath, file.sha256) : exists
      if (!valid) {
        await downloadFile(normalizeUrl(file.url), destPath, undefined, file.sha256)
      }
    }
  }

  await applyFirstRunDefaults(gameDir)
  await saveLocalManifest(instanceId, manifest)
  const javaWarning = await applyPackJava(instanceId, manifest.java).catch((e) => { console.warn('[modpack] Java:', (e as Error).message); return null })

  if (manifest.thumbnail) {
    try {
      const iconResp = await axios.get<Buffer>(normalizeUrl(manifest.thumbnail), {
        responseType: 'arraybuffer',
        timeout: 15_000
      })
      const instanceDir = await resolveInstanceDir(instanceId)
      const iconPath = path.join(instanceDir, 'icon.png')
      await fs.writeFile(iconPath, Buffer.from(iconResp.data))
      const instances = await loadInstances()
      const inst = instances.find(i => i.id === instanceId)
      if (inst) await updateInstance({ ...inst, icon: 'icon.png' })
    } catch { /* thumbnail optional */ }
  }

  // Modpack con reglas del creador: mods y config a la bóveda cifrada
  if (manifest.protection && !(await isProtected(instanceId))) {
    onProgress?.(2, 2, 'Protegiendo el modpack...', { phase: 'Protección' })
    await protectInstance(instanceId, manifest.protection, opts.account, manifest.id)
  }

  onProgress?.(2, 2, '¡Modpack instalado!')
  return { javaWarning }
}

/** Si este launcher es más viejo de lo que pide el modpack: el motivo; si no, null. */
export function launcherTooOld(manifest: Pick<ModpackManifest, 'minLauncher' | 'name'>): string | null {
  const min = manifest.minLauncher
  if (!min || compareVersions(APP_VERSION, min) >= 0) return null
  return `«${manifest.name}» necesita el launcher ${min} o más nuevo y tienes el ${APP_VERSION}. Actualiza el launcher (Ajustes › Buscar actualizaciones) y vuelve a intentarlo.`
}

// Archivos dañados en la bóveda de un modpack protegido: se vuelven a sacar del modpack
// publicado (la última versión, que queda como la instalada)
setVaultRestorer(async (instanceId) => {
  const inst = (await loadInstances()).find((i) => i.id === instanceId)
  if (!inst?.modpackUrl) throw new Error('la instancia no tiene el enlace del modpack')
  const manifest = await fetchManifest(inst.modpackUrl, inst.modpackKey)
  await installModpack(instanceId, manifest)
  const fresh = (await loadInstances()).find((i) => i.id === instanceId)
  if (fresh) await updateInstance({ ...fresh, modpackVersion: manifest.version })
  return getEffectiveFiles(manifest).map((f) => f.path).filter((x) => x.startsWith('mods/'))
})

// ── Update (delta) ─────────────────────────────────────────────────────────

export async function updateModpack(
  instanceId: string,
  manifest: ModpackManifest,
  onProgress?: ProgressCallback
): Promise<{ added: string[]; removed: string[]; updated: string[]; javaWarning: string | null }> {
  const gameDir = await getInstanceGameDir(instanceId)
  const oldManifest = await loadLocalManifest(instanceId)
  const oldFiles = oldManifest ? getEffectiveFiles(oldManifest) : []

  if (manifest.filesZip) {
    const newFiles = manifest.files ?? []
    const newPaths = new Set(newFiles.map(f => f.path))
    const removed: string[] = []
    for (const old of oldFiles) {
      if (!newPaths.has(old.path) && !keepOnUpdate(old.path)) {
        const target = trySafeJoin(gameDir, old.path)
        if (target) {
          await fs.remove(target).catch(() => {})
          removed.push(old.path)
        }
      }
    }

    const tmpZip = path.join(os.tmpdir(), `modpack-update-${instanceId}-${Date.now()}.zip`)
    try {
      checkCancel()
      onProgress?.(0, 2, 'Descargando actualización...', { phase: 'Descarga de la actualización' })
      await downloadPackZip(manifest, tmpZip, onProgress, 'Descargando actualización...')
      checkCancel()
      onProgress?.(1, 2, 'Extrayendo archivos...', { phase: 'Extracción' })
      const viaNative = nativeAvailable() && await nativeZipExtract(tmpZip, gameDir, { keepExisting: [...FIRST_RUN_FILES] })
        .then(() => true)
        .catch((e) => { console.warn('[modpack] Extracción con Rust fallida, se hace en JavaScript:', (e as Error).message); return false })
      const zip = viaNative ? null : new AdmZip(tmpZip)
      for (const entry of zip ? zip.getEntries() : []) {
        if (entry.isDirectory) continue
        const destPath = trySafeJoin(gameDir, entry.entryName)
        if (!destPath) {
          console.warn(`[modpack] Entrada de ZIP insegura ignorada: ${entry.entryName}`)
          continue
        }
        if (await isPlayerOwned(entry.entryName, destPath)) continue
        await fs.ensureDir(path.dirname(destPath))
        await fs.writeFile(destPath, entry.getData())
      }
    } finally {
      await fs.remove(tmpZip).catch(() => {})
    }

    await applyFirstRunDefaults(gameDir)
    await saveLocalManifest(instanceId, manifest)
    const javaWarning = await applyPackJava(instanceId, manifest.java).catch(() => null)
    onProgress?.(2, 2, '¡Actualización completada!')
    return { added: newFiles.map(f => f.path), removed, updated: [], javaWarning }
  }

  const newFiles = getEffectiveFiles(manifest)
  const newPaths = new Set(newFiles.map((f) => f.path))
  const oldMap = new Map(oldFiles.map((f) => [f.path, f]))

  const removed: string[] = []
  for (const old of oldFiles) {
    if (!newPaths.has(old.path) && !keepOnUpdate(old.path)) {
      await fs.remove(path.join(gameDir, old.path)).catch(() => {})
      removed.push(old.path)
    }
  }

  const added: string[] = []
  const updated: string[] = []

  for (let i = 0; i < newFiles.length; i++) {
    checkCancel()
    const file = newFiles[i]
    const destPath = safeJoin(gameDir, file.path)
    onProgress?.(i, newFiles.length, `Verificando ${path.basename(file.path)}...`)
    await fs.ensureDir(path.dirname(destPath))

    const exists = await fileExists(destPath)
    if (!exists) {
      await downloadFile(normalizeUrl(file.url), destPath, undefined, file.sha256)
      added.push(file.path)
    } else if (file.sha256 && !(await fileMatchesHash(destPath, file.sha256))) {
      await downloadFile(normalizeUrl(file.url), destPath, undefined, file.sha256)
      oldMap.has(file.path) ? updated.push(file.path) : added.push(file.path)
    }
  }

  await applyFirstRunDefaults(gameDir)
  await saveLocalManifest(instanceId, manifest)
  const javaWarning = await applyPackJava(instanceId, manifest.java).catch(() => null)
  onProgress?.(newFiles.length, newFiles.length, '¡Actualización completada!')
  return { added, removed, updated, javaWarning }
}

// ── Version compare ────────────────────────────────────────────────────────

export function compareVersions(a: string, b: string): number {
  // Las de siempre (1.2.0, 1.2.0-alpha, 1.2.0-beta.2): alpha < beta < release
  const pa = parseModpackVersion(a), pb = parseModpackVersion(b)
  if (pa && pb) return compareParsed(pa, pb)
  const parse = (v: string) => {
    const [core, ...rest] = v.trim().split('-')
    const nums = core.split('.').map(p => {
      const n = parseInt(p, 10)
      return Number.isFinite(n) ? n : 0
    })
    return { nums, pre: rest.join('-') }
  }
  const va = parse(a)
  const vb = parse(b)
  const len = Math.max(va.nums.length, vb.nums.length)
  for (let i = 0; i < len; i++) {
    const diff = (va.nums[i] ?? 0) - (vb.nums[i] ?? 0)
    if (diff !== 0) return diff
  }
  // Same numeric core: a release outranks a prerelease (1.2.0 > 1.2.0-beta)
  if (!va.pre && vb.pre) return 1
  if (va.pre && !vb.pre) return -1
  return va.pre.localeCompare(vb.pre)
}

// ── Export to GitHub ───────────────────────────────────────────────────────

// Dirs/extensions that are always generated at runtime and must never go into a modpack
const EXPORT_EXCLUDED_DIRS = new Set([
  '.cache', '.mixin.out', 'logs', 'crash-reports', 'screenshots',
  'debug', 'replay_recordings', 'backups'
])
const EXPORT_EXCLUDED_EXT = new Set([
  '.class', '.log', '.lock', '.tmp', '.lck'
])

export interface ExportParams {
  instanceId: string
  name: string
  version: string
  description: string
  changelog: string
  repoName: string
  selectedPaths: string[]
  githubToken: string
  minecraft: string
  modloader: string
  modloaderVersion?: string
  accessKey?: string
  /**
   * Ajustes y controles del creador como VALORES INICIALES: se aplican solo si
   * el jugador aún no tiene los suyos (nunca pisan su configuración al actualizar).
   * Sin esto, si options.txt está seleccionado se exporta entero como valores iniciales.
   */
  gameOptions?: GameOptionsExport
  /** La lista de servidores del creador, también solo como valor inicial */
  serverList?: boolean
  /** Caducidad, cuenta obligatoria y permisos de quien lo instale */
  protection?: ModpackProtection
  /** Mandar la RAM y los argumentos JVM de la instancia (por defecto sí) */
  includeJava?: boolean
  /** Quien tenga una versión vieja la actualiza antes de poder jugar */
  forceUpdate?: boolean
  /** Exige como mínimo esta versión del launcher (la de quien publica) */
  requireLauncher?: boolean
}

export interface GameOptionsExport {
  /** Controles: los de Minecraft por defecto o los del creador */
  controls: 'default' | 'mine'
  /** Vídeo, sonido, idioma, accesibilidad…: por defecto o los del creador */
  settings: 'default' | 'mine'
  /**
   * Qué grupos de ajustes van con los valores del creador (solo con settings 'mine').
   * Sin esto van todos, como antes.
   */
  groups?: Partial<Record<OptionGroup, boolean>>
  /** Que los resource packs del creador empiecen activos */
  activePacks: boolean
}

export type OptionGroup = 'video' | 'sound' | 'language' | 'input' | 'other'

/** Grupo de una línea de options.txt, para poder exportar unos ajustes sí y otros no. */
export function optionGroup(key: string): OptionGroup {
  if (/^(soundCategory_|soundDevice|directionalAudio|showSubtitles)/.test(key)) return 'sound'
  if (key === 'lang' || key === 'forceUnicodeFont' || key === 'japaneseGlyphVariants') return 'language'
  if (/^(graphicsMode|fancyGraphics|graphics|renderDistance|simulationDistance|fov|fovEffectScale|gamma|maxFps|enableVsync|vsync|fullscreen|fullscreenResolution|guiScale|particles|entityShadows|entityDistanceScaling|ao|biomeBlendRadius|renderClouds|cloudRange|mipmapLevels|bobView|screenEffectScale|darknessEffectScale|glintSpeed|glintStrength|prioritizeChunkUpdates|chunkUpdates|attackIndicator|menuBackgroundBlurriness|inactivityFpsLimit|useVbo|textureFiltering|maxAnisotropyBit|improvedTransparency|weatherRadius|cutoutLeaves|vignette|chunkSectionFadeInTime)\b/.test(key)) return 'video'
  if (/^(sensitivity|mouseSensitivity|autoSuggestions|invertYMouse|mouseWheelSensitivity|discrete_mouse_scroll|rawMouseInput|touchscreen|autoJump|toggleCrouch|toggleSprint|operatorItemsTab|chat\w*|narrator|highContrast|highContrastBlockOutline|textBackgroundOpacity|backgroundForChatOnly|hideLightningFlashes|darkMojangStudiosBackground|panoramaScrollSpeed|reducedDebugInfo|notificationDisplayTime|showAutosaveIndicator|allowServerListing|onlyShowSecureChat|hideMatchedNames|damageTiltStrength|hideSplashTexts|advancedItemTooltips|heldItemTooltips|pauseOnLostFocus)\b/.test(key)) return 'input'
  return 'other'
}

// ── Valores iniciales (primer arranque) ─────────────────────────────────────
//
// Van en la carpeta fport1-defaults/ del modpack. Al instalar o actualizar, cada
// archivo se copia a su sitio SOLO si el jugador no lo tiene: así empieza con
// los controles o ajustes que quiso el creador, y lo que cambie después se
// respeta en cada actualización (igual que el mod YOSBR).

export const DEFAULTS_DIR = 'fport1-defaults'
/** Archivos que nunca se exportan tal cual: solo como valores iniciales */
const FIRST_RUN_FILES = new Set(['options.txt', 'servers.dat'])
/** Datos de la persona o del equipo que no tienen sentido en otro ordenador */
const PERSONAL_FILES = new Set(['usercache.json', 'usernamecache.json', 'realms_persistence.json', 'launcher_profiles.json', 'command_history.txt'])
const PERSONAL_DIRS = new Set(['.ai', '.fabric', 'fport1social', DEFAULTS_DIR])
/** Líneas de options.txt que son del creador y no deben viajar (último servidor, tutorial, avisos ya vistos) */
const PERSONAL_OPTIONS = /^(lastServer|joinedFirstServer|tutorialStep|onboardAccessibility|skipMultiplayerWarning|skipRealms32bitWarning|hideServerAddress|realmsNotifications|narratorHotkey|telemetryOptInExtra):/

/** options.txt reducido a lo que el creador quiere dar como valor inicial; null si nada. */
export function buildDefaultOptions(text: string, opt: GameOptionsExport): string | null {
  const lines = text.split(/\r?\n/).filter(Boolean)
  const version = lines.find((l) => l.startsWith('version:'))
  const keep = lines.filter((l) => {
    if (l.startsWith('version:')) return false
    if (l.startsWith('key_')) return opt.controls === 'mine'
    // Con grupos, los packs activos van solo si se pidieron; sin grupos (versiones
    // anteriores), «mis ajustes» los incluía
    if (/^(resourcePacks|incompatibleResourcePacks):/.test(l)) return opt.activePacks || (opt.settings === 'mine' && !opt.groups)
    if (PERSONAL_OPTIONS.test(l)) return false
    if (opt.settings !== 'mine') return false
    if (!opt.groups) return true
    return !!opt.groups[optionGroup(l.slice(0, l.indexOf(':')))]
  })
  if (!keep.length) return null
  // Sin «version» el juego cree que es un options.txt antiquísimo e intenta convertirlo
  return [version ?? '', ...keep].filter(Boolean).join('\n') + '\n'
}

/**
 * Lo que una actualización nunca borra aunque la versión nueva ya no lo traiga:
 * los ajustes y servidores del jugador (modpacks antiguos los exportaban tal
 * cual) y sus mundos.
 */
function keepOnUpdate(relPath: string): boolean {
  return FIRST_RUN_FILES.has(relPath) || relPath.startsWith('saves/')
}

/**
 * Modpacks antiguos llevan options.txt / servers.dat dentro del zip. Si el jugador ya
 * tiene los suyos, no se pisan: antes cada actualización (y cada «Reparar») le
 * devolvía los ajustes del creador y perdía los que había cambiado.
 */
async function isPlayerOwned(entryName: string, destPath: string): Promise<boolean> {
  return FIRST_RUN_FILES.has(entryName.replace(/\\/g, '/')) && await fs.pathExists(destPath)
}

/** Copia los valores iniciales que el jugador todavía no tiene. */
export async function applyFirstRunDefaults(gameDir: string): Promise<string[]> {
  const dir = path.join(gameDir, DEFAULTS_DIR)
  const applied: string[] = []
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
    if (!FIRST_RUN_FILES.has(name)) continue
    const target = path.join(gameDir, name)
    if (await fs.pathExists(target)) continue
    await fs.copy(path.join(dir, name), target)
    applied.push(name)
  }
  return applied
}

export interface ExportCategory {
  /** Ruta relativa a la carpeta del juego */
  path: string
  label: string
  hint: string
  size: number
  files: number
  group: 'content' | 'world' | 'personal'
}

export interface ExportPlan {
  categories: ExportCategory[]
  worlds: { name: string; path: string; size: number }[]
  options: { exists: boolean; keybinds: number; activePacks: number }
  hasServerList: boolean
}

const KNOWN_CATEGORIES: Record<string, { label: string; hint: string }> = {
  mods: { label: 'Mods', hint: 'Los mods del modpack' },
  config: { label: 'Configuración de los mods', hint: 'Cómo está ajustado cada mod' },
  defaultconfigs: { label: 'Configuración por defecto de mundos', hint: 'Ajustes que los mods copian a cada mundo nuevo' },
  kubejs: { label: 'Scripts de KubeJS', hint: 'Recetas y cambios hechos con KubeJS' },
  scripts: { label: 'Scripts de CraftTweaker', hint: 'Recetas y cambios hechos con CraftTweaker' },
  resourcepacks: { label: 'Resource packs', hint: 'Texturas, sonidos y modelos' },
  shaderpacks: { label: 'Shaders', hint: 'Efectos de luz y sombras (Iris u OptiFine)' },
  datapacks: { label: 'Datapacks globales', hint: 'Datapacks que se ponen en todos los mundos (OpenLoader, Paxi…)' },
  global_packs: { label: 'Packs globales', hint: 'Datapacks y resource packs para todos los mundos' },
  openloader: { label: 'OpenLoader', hint: 'Datapacks y resource packs que carga OpenLoader' },
  schematics: { label: 'Schematics', hint: 'Construcciones guardadas (Litematica, WorldEdit…)' },
  emotes: { label: 'Emotes', hint: 'Animaciones del mod de emotes' },
  patchouli_books: { label: 'Libros de Patchouli', hint: 'Guías dentro del juego' },
}
/** Carpetas que son datos del jugador o cachés aunque las creen los mods */
const PERSONAL_CATEGORY_DIRS = new Set(['journeymap', 'XaeroWorldMap', 'XaerosMinimap', 'xaero', 'saves', 'stats', 'replay_videos', 'flashback', 'voicechat', 'moonlight-global-datapacks', 'local'])

async function dirSize(abs: string): Promise<{ size: number; files: number }> {
  let size = 0, files = 0
  async function walk(d: string): Promise<void> {
    for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (EXPORT_EXCLUDED_DIRS.has(e.name)) continue
      const p = path.join(d, e.name)
      if (e.isDirectory()) await walk(p)
      else if (e.isFile()) { files++; size += (await fs.stat(p).catch(() => null))?.size ?? 0 }
    }
  }
  const st = await fs.stat(abs).catch(() => null)
  if (st?.isFile()) return { size: st.size, files: 1 }
  if (st?.isDirectory()) await walk(abs)
  return { size, files }
}

/** Qué se puede exportar de una instancia, explicado para quien no sabe qué es cada carpeta. */
export async function exportPlan(instanceId: string): Promise<ExportPlan> {
  const gameDir = await getInstanceGameDir(instanceId)
  const categories: ExportCategory[] = []
  for (const e of await fs.readdir(gameDir, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory() || EXPORT_EXCLUDED_DIRS.has(e.name) || PERSONAL_DIRS.has(e.name) || e.name === 'saves' || e.name.startsWith('.')) continue
    const { size, files } = await dirSize(path.join(gameDir, e.name))
    if (!files) continue
    const known = KNOWN_CATEGORIES[e.name]
    categories.push({
      path: e.name, size, files,
      label: known?.label ?? e.name,
      hint: known?.hint ?? (PERSONAL_CATEGORY_DIRS.has(e.name) ? 'Datos de tu partida (mapas, grabaciones…): normalmente no se comparten' : 'Carpeta de algún mod'),
      group: known ? 'content' : PERSONAL_CATEGORY_DIRS.has(e.name) ? 'personal' : 'content',
    })
  }
  const order = Object.keys(KNOWN_CATEGORIES)
  categories.sort((a, b) => (order.indexOf(a.path) + 1 || 99) - (order.indexOf(b.path) + 1 || 99) || a.path.localeCompare(b.path))
  const worlds: ExportPlan['worlds'] = []
  for (const w of await fs.readdir(path.join(gameDir, 'saves'), { withFileTypes: true }).catch(() => [])) {
    if (!w.isDirectory() || !(await fs.pathExists(path.join(gameDir, 'saves', w.name, 'level.dat')))) continue
    worlds.push({ name: w.name, path: `saves/${w.name}`, size: (await dirSize(path.join(gameDir, 'saves', w.name))).size })
  }
  const opts = await fs.readFile(path.join(gameDir, 'options.txt'), 'utf8').catch(() => '')
  const packs = opts.match(/^resourcePacks:(.*)$/m)?.[1]
  let activePacks = 0
  try { activePacks = (JSON.parse(packs ?? '[]') as string[]).filter((p) => p.startsWith('file/')).length } catch { /* vacío */ }
  return {
    categories, worlds,
    options: { exists: !!opts, keybinds: opts.split(/\r?\n/).filter((l) => l.startsWith('key_')).length, activePacks },
    hasServerList: await fs.pathExists(path.join(gameDir, 'servers.dat')),
  }
}

interface FileEntry {
  /** Contenido ya en memoria (valores iniciales generados al exportar) */
  buf?: Buffer
  localPath: string
  relativePath: string
  sha256: string
}

type ExportProgress = (message: string, current: number, total: number, detail?: OpDetail) => void

async function collectFilesFromPaths(
  gameDir: string,
  selectedPaths: string[],
  onScan?: (count: number, lastName: string) => void
): Promise<FileEntry[]> {
  const entries: FileEntry[] = []
  const seen = new Set<string>()

  async function addFile(absPath: string, relPath: string) {
    if (seen.has(relPath)) return
    if (EXPORT_EXCLUDED_EXT.has(path.extname(relPath).toLowerCase())) return
    seen.add(relPath)
    try {
      const buf = await fs.readFile(absPath)
      if (buf.length === 0) return
      entries.push({ localPath: absPath, relativePath: relPath, sha256: crypto.createHash('sha256').update(buf).digest('hex') })
      onScan?.(entries.length, path.basename(relPath))
    } catch { /* skip unreadable */ }
  }

  async function addDirRecursive(absDir: string, relDir: string) {
    if (EXPORT_EXCLUDED_DIRS.has(path.basename(relDir))) return
    const items = await fs.readdir(absDir, { withFileTypes: true }).catch(() => [])
    for (const item of items) {
      if (EXPORT_EXCLUDED_DIRS.has(item.name)) continue
      const absItem = path.join(absDir, item.name)
      const relItem = `${relDir}/${item.name}`
      if (item.isDirectory()) {
        await addDirRecursive(absItem, relItem)
      } else if (item.isFile()) {
        await addFile(absItem, relItem)
      }
    }
  }

  for (const selPath of selectedPaths) {
    if (EXPORT_EXCLUDED_DIRS.has(path.basename(selPath))) continue
    const abs = path.join(gameDir, selPath)
    if (!(await fs.pathExists(abs))) continue
    const stat = await fs.stat(abs).catch(() => null)
    if (!stat) continue
    if (stat.isDirectory()) {
      await addDirRecursive(abs, selPath)
    } else {
      await addFile(abs, selPath)
    }
  }

  if (entries.length > 65535) {
    throw new Error(
      `Demasiados archivos para exportar (${entries.length.toLocaleString()}). ` +
      `Selecciona carpetas específicas en lugar de todo el directorio.`
    )
  }

  return entries
}

async function ghRequest<T>(method: string, url: string, token: string, data?: unknown): Promise<T> {
  try {
    const res = await axios.request<T>({
      method, url, data,
      headers: {
        Authorization: `token ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      },
      timeout: 30_000
    })
    return res.data
  } catch (e: unknown) {
    const ghMsg = (e as { response?: { data?: { message?: string } } }).response?.data?.message
    if (ghMsg) throw new Error(`GitHub: ${ghMsg}`)
    throw e
  }
}

async function ensureRepo(owner: string, repoName: string, token: string): Promise<string> {
  try {
    const repo = await ghRequest<{ default_branch: string }>('GET', `https://api.github.com/repos/${owner}/${repoName}`, token)
    return repo.default_branch ?? 'main'
  } catch {
    await ghRequest('POST', 'https://api.github.com/user/repos', token, {
      name: repoName, description: 'Modpack', private: false, auto_init: true
    })
    // Wait for GitHub to initialize the repo with the first commit
    await new Promise((r) => setTimeout(r, 6000))
    const repo = await ghRequest<{ default_branch: string }>('GET', `https://api.github.com/repos/${owner}/${repoName}`, token)
    return repo.default_branch ?? 'main'
  }
}

async function createGhRelease(owner: string, repo: string, version: string, changelog: string, token: string, branch: string): Promise<{ id: number }> {
  // Las alpha y beta van como «prerelease»: la última release de GitHub (la que enlaza la web) sigue siendo la estable
  const prerelease = (parseModpackVersion(version)?.channel ?? 'release') !== 'release'
  return await ghRequest('POST', `https://api.github.com/repos/${owner}/${repo}/releases`, token, {
    tag_name: `v${version}`, name: `v${version}`, body: changelog || '',
    target_commitish: branch, draft: false, prerelease
  })
}


async function upsertRepoFile(owner: string, repo: string, filePath: string, content: string | Buffer, token: string, message: string): Promise<void> {
  let sha: string | undefined
  try {
    const existing = await ghRequest<{ sha: string }>('GET', `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`, token)
    sha = existing.sha
  } catch { /* new file */ }

  const encoded = Buffer.isBuffer(content) ? content.toString('base64') : Buffer.from(content).toString('base64')
  await ghRequest('PUT', `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`, token, {
    message,
    content: encoded,
    ...(sha ? { sha } : {})
  })
}

const EXPORT_TOTAL_STEPS = 7

export async function exportModpack(params: ExportParams, onProgress: ExportProgress): Promise<string> {
  const { instanceId, name, version, description, changelog, repoName, selectedPaths, githubToken, minecraft, modloader, modloaderVersion } = params

  // Step 0 — collect files (report per-file as discovered)
  onProgress('Analizando archivos...', 0, EXPORT_TOTAL_STEPS)
  const gameDir = await getInstanceGameDir(instanceId)
  const collected = await collectFilesFromPaths(gameDir, selectedPaths, (count, lastName) => {
    if (count % 25 === 1) checkCancel()
    onProgress(`Analizando archivos... (${count.toLocaleString()} encontrados)`, 0, EXPORT_TOTAL_STEPS, { file: lastName })
  })
  // Ajustes, controles y servidores nunca van tal cual (pisarían los del jugador
  // en cada actualización): van a fport1-defaults/ como valores iniciales.
  // Los datos personales (caché de usuarios, carpeta de la IA…) no viajan.
  const isFirstRun = (p: string): boolean => FIRST_RUN_FILES.has(p)
  const isPersonal = (p: string): boolean => PERSONAL_FILES.has(p) || PERSONAL_DIRS.has(p.split('/')[0])
  const files = collected.filter((f) => !isFirstRun(f.relativePath) && !isPersonal(f.relativePath))
  const defaults: { relativePath: string; buf: Buffer }[] = []
  const optionsSelected = collected.some((f) => f.relativePath === 'options.txt')
  const gameOptions = params.gameOptions ?? (optionsSelected ? { controls: 'mine', settings: 'mine', activePacks: true } as GameOptionsExport : null)
  if (gameOptions) {
    const text = await fs.readFile(path.join(gameDir, 'options.txt'), 'utf8').catch(() => '')
    const reduced = text ? buildDefaultOptions(text, gameOptions) : null
    if (reduced) defaults.push({ relativePath: `${DEFAULTS_DIR}/options.txt`, buf: Buffer.from(reduced, 'utf8') })
  }
  if (params.serverList ?? collected.some((f) => f.relativePath === 'servers.dat')) {
    const buf = await fs.readFile(path.join(gameDir, 'servers.dat')).catch(() => null)
    if (buf?.length) defaults.push({ relativePath: `${DEFAULTS_DIR}/servers.dat`, buf })
  }
  for (const d of defaults) {
    files.push({ localPath: '', relativePath: d.relativePath, sha256: crypto.createHash('sha256').update(d.buf).digest('hex'), buf: d.buf })
  }
  if (files.length === 0) throw new Error('No se encontraron archivos en las categorías seleccionadas')

  // Step 1 — build zip (report per-file while packing)
  const sizeMB = (files.reduce((s, f) => s + (f.buf ? f.buf.length : fs.statSync(f.localPath).size ?? 0), 0) / 1024 / 1024).toFixed(1)
  onProgress(`Empaquetando ${files.length.toLocaleString()} archivos (~${sizeMB} MB)...`, 1, EXPORT_TOTAL_STEPS)
  const packFiles: PackFile[] = files.map((f) => ({ path: f.relativePath, sha256: f.sha256, url: '' }))
  const plainZip = await buildPackZip(files, (i) => {
    checkCancel()
    const n = Math.min(i + 1, files.length)
    onProgress(`Empaquetando ${n}/${files.length}`, 1 + n / files.length * 0.99, EXPORT_TOTAL_STEPS, { file: path.basename(files[n - 1].relativePath), filesDone: n, filesTotal: files.length })
  })
  checkCancel()
  // Modpack protegido: el zip se sube cifrado; la llave va en el manifiesto (que a su vez
  // se cifra si hay clave de acceso), así que bajar files.zip a mano no da los mods
  const sealedZip = params.protection ? encryptPackZip(plainZip) : null
  const zipBuffer = sealedZip ? sealedZip.data : plainZip

  // Step 2 — GitHub auth
  checkCancel()
  onProgress('Conectando con GitHub...', 2, EXPORT_TOTAL_STEPS)
  const user = await ghRequest<{ login: string }>('GET', 'https://api.github.com/user', githubToken)
  const owner = user.login

  // Step 3 — repo
  onProgress('Preparando repositorio...', 3, EXPORT_TOTAL_STEPS)
  const branch = await ensureRepo(owner, repoName, githubToken)

  // Step 4 — release
  onProgress('Creando versión en GitHub...', 4, EXPORT_TOTAL_STEPS)
  try {
    const existing = await ghRequest<{ id: number }>('GET', `https://api.github.com/repos/${owner}/${repoName}/releases/tags/v${version}`, githubToken)
    await ghRequest('DELETE', `https://api.github.com/repos/${owner}/${repoName}/releases/${existing.id}`, githubToken)
  } catch { /* no existing release */ }
  try {
    await ghRequest('DELETE', `https://api.github.com/repos/${owner}/${repoName}/git/refs/tags/v${version}`, githubToken)
  } catch { /* no existing tag */ }
  const release = await createGhRelease(owner, repoName, version, changelog, githubToken, branch)

  // Step 5 — upload zip
  const zipMB = (zipBuffer.length / 1024 / 1024).toFixed(1)
  onProgress(`Subiendo ZIP (${zipMB} MB)...`, 5, EXPORT_TOTAL_STEPS)
  try {
    await uploadReleaseAsset({
      owner, repo: repoName, releaseId: release.id, name: 'files.zip', data: zipBuffer, token: githubToken,
      onProgress: (f, detail) => onProgress(f >= 1 ? 'ZIP enviado, esperando a GitHub...' : `Subiendo ZIP (${zipMB} MB)...`, 5 + f * 0.99, EXPORT_TOTAL_STEPS, detail),
      onNote: (msg) => onProgress(msg, 5, EXPORT_TOTAL_STEPS),
    })
    checkCancel()
  } catch (e) {
    // Una versión sin su ZIP no sirve, y dejaría ese número gastado para el siguiente intento
    await ghRequest('DELETE', `https://api.github.com/repos/${owner}/${repoName}/releases/${release.id}`, githubToken).catch(() => {})
    await ghRequest('DELETE', `https://api.github.com/repos/${owner}/${repoName}/git/refs/tags/v${version}`, githubToken).catch(() => {})
    throw e
  }

  // Step 6 — manifest + thumbnail
  onProgress('Publicando manifiesto...', 6, EXPORT_TOTAL_STEPS)
  const zipUrl = `https://github.com/${owner}/${repoName}/releases/download/v${version}/files.zip`
  const manifest: ModpackManifest = {
    id: repoName, name, version,
    description: description || undefined,
    changelog: changelog || undefined,
    minecraft,
    modloader: modloader as Modloader,
    modloaderVersion: modloaderVersion || undefined,
    filesZip: zipUrl,
    files: packFiles.map(f => ({ ...f, url: zipUrl })),
    ...(params.protection ? { protection: params.protection } : {}),
    ...(sealedZip ? { filesZipCipher: sealedZip.cipher } : {})
  }
  if (params.forceUpdate) manifest.forceUpdate = true
  if (params.requireLauncher) manifest.minLauncher = APP_VERSION
  if (params.includeJava !== false) {
    const inst = (await loadInstances()).find((i) => i.id === instanceId)
    if (inst) {
      manifest.java = {
        ...(inst.maxMemory ? { maxMemory: inst.maxMemory } : {}),
        ...(inst.minMemory ? { minMemory: inst.minMemory } : {}),
        jvmArgs: (inst.jvmArgs ?? '').trim()
      }
    }
  }
  try {
    const instanceDir = await resolveInstanceDir(instanceId)
    const instances = await loadInstances()
    const inst = instances.find(i => i.id === instanceId)
    const iconFileName = inst?.icon ? inst.icon.split('?')[0] : 'icon.png'
    const iconPath = path.join(instanceDir, iconFileName)
    if (await fs.pathExists(iconPath)) {
      const iconBuf = await fs.readFile(iconPath)
      await upsertRepoFile(owner, repoName, 'thumbnail.png', iconBuf, githubToken, `Thumbnail v${version}`)
      manifest.thumbnail = `https://raw.githubusercontent.com/${owner}/${repoName}/main/thumbnail.png`
    }
  } catch { /* thumbnail optional */ }
  const manifestContent = params.accessKey
    ? JSON.stringify(encryptManifest(manifest, params.accessKey))
    : JSON.stringify(manifest, null, 2)
  await upsertRepoFile(owner, repoName, 'modpack.json', manifestContent, githubToken, `Release v${version}`)

  onProgress('¡Listo!', EXPORT_TOTAL_STEPS, EXPORT_TOTAL_STEPS)
  return `https://raw.githubusercontent.com/${owner}/${repoName}/main/modpack.json`
}

// ── Published modpacks storage ─────────────────────────────────────────────

import { app } from 'electron'

function getPublishedModpacksPath(): string {
  return path.join(app.getPath('userData'), 'published-modpacks.json')
}

export async function getPublishedModpacks(): Promise<PublishedModpack[]> {
  const p = getPublishedModpacksPath()
  if (!(await fs.pathExists(p))) return []
  return fs.readJson(p).catch(() => [])
}

export async function savePublishedModpack(modpack: PublishedModpack): Promise<void> {
  const list = await getPublishedModpacks()
  list.unshift(modpack)
  await fs.writeJson(getPublishedModpacksPath(), list, { spaces: 2 })
}

export async function deletePublishedModpack(id: string): Promise<void> {
  const list = await getPublishedModpacks()
  await fs.writeJson(getPublishedModpacksPath(), list.filter(m => m.id !== id), { spaces: 2 })
}

// ── Lo que se eligió la última vez al exportar cada instancia ──────────────
//
// Al volver a exportar la misma instancia se abre con lo mismo (qué se incluye, ajustes
// iniciales, protección, nombre, repositorio, clave…) en vez de empezar de cero. Lo que
// se guarda lo decide la ventana de exportar; aquí solo se guarda tal cual.

function exportConfigsPath(): string {
  return path.join(app.getPath('userData'), 'export-configs.json')
}

export async function getExportConfig(instanceId: string): Promise<unknown | null> {
  const all = await fs.readJson(exportConfigsPath()).catch(() => ({})) as Record<string, unknown>
  return all[instanceId] ?? null
}

export async function saveExportConfig(instanceId: string, config: unknown): Promise<void> {
  const all = await fs.readJson(exportConfigsPath()).catch(() => ({})) as Record<string, unknown>
  all[instanceId] = config
  await fs.writeJson(exportConfigsPath(), all, { spaces: 2 })
}

const repoOfUrl = (url: string): string | null =>
  url.match(/raw\.githubusercontent\.com\/[^/]+\/([^/]+)\//i)?.[1]?.toLowerCase() ?? null

/**
 * Versiones ya publicadas de un modpack: las apuntadas en este equipo y las releases del
 * repositorio en GitHub (por si se publicó desde otro equipo). Sin red, solo las de aquí.
 */
export async function exportHistory(instanceId: string, repoName: string, token?: string | null): Promise<string[]> {
  const repo = repoName.trim().toLowerCase()
  const versions = new Set<string>()
  for (const p of await getPublishedModpacks()) {
    if (p.instanceId === instanceId || (repo && repoOfUrl(p.url) === repo)) versions.add(p.version)
  }
  if (token && repo) {
    try {
      const user = await ghRequest<{ login: string }>('GET', 'https://api.github.com/user', token)
      const releases = await ghRequest<{ tag_name: string }[]>('GET', `https://api.github.com/repos/${user.login}/${repo}/releases?per_page=100`, token)
      for (const r of releases) versions.add(r.tag_name.replace(/^v/i, ''))
    } catch { /* repositorio nuevo o sin red */ }
  }
  return [...versions]
}

// ── Modrinth .mrpack installer ─────────────────────────────────────────────

export interface MrpackMeta {
  minecraft?: string
  modloader?: string
  modloaderVersion?: string
}

export async function installMrpackFiles(
  instanceId: string,
  mrpackUrl: string,
  onProgress: ProgressCallback
): Promise<MrpackMeta> {
  const gameDir = await getInstanceGameDir(instanceId)
  const tmpPath = path.join(os.tmpdir(), `mrpack-${Date.now()}.mrpack`)
  let meta: MrpackMeta = {}
  try {
    onProgress(0, 10, 'Descargando paquete...')
    await downloadFile(mrpackUrl, tmpPath)

    const zip = new AdmZip(tmpPath)

    onProgress(1, 10, 'Extrayendo archivos base...')
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue
      const name = entry.entryName
      let rel: string | null = null
      if (name.startsWith('overrides/')) rel = name.slice('overrides/'.length)
      else if (name.startsWith('client-overrides/')) rel = name.slice('client-overrides/'.length)
      if (!rel || !rel.trim()) continue
      const dest = trySafeJoin(gameDir, rel)
      if (!dest) {
        console.warn(`[mrpack] Entrada de ZIP insegura ignorada: ${name}`)
        continue
      }
      await fs.ensureDir(path.dirname(dest))
      await fs.writeFile(dest, entry.getData())
    }

    const manifestEntry = zip.getEntry('modrinth.index.json')
    if (!manifestEntry) return meta

    const manifest = JSON.parse(manifestEntry.getData().toString('utf-8')) as {
      files?: Array<{ path: string; downloads: string[] }>
      dependencies?: Record<string, string>
    }

    // Extract modloader version from mrpack dependencies
    const deps = manifest.dependencies ?? {}
    meta.minecraft = deps['minecraft']
    for (const [key, ver] of Object.entries(deps)) {
      if (key === 'minecraft') continue
      if (key === 'fabric-loader') { meta.modloader = 'fabric'; meta.modloaderVersion = ver }
      else if (key === 'forge') { meta.modloader = 'forge'; meta.modloaderVersion = ver }
      else if (key === 'quilt-loader') { meta.modloader = 'quilt'; meta.modloaderVersion = ver }
      else if (key === 'neoforge') { meta.modloader = 'neoforge'; meta.modloaderVersion = ver }
    }

    const files = manifest.files ?? []
    for (let i = 0; i < files.length; i++) {
      checkCancel()
      const file = files[i]
      onProgress(2 + i, 2 + files.length, `Descargando ${path.basename(file.path)}...`)
      const dest = safeJoin(gameDir, file.path)
      await fs.ensureDir(path.dirname(dest))
      let ok = false
      for (const url of file.downloads) {
        try { await downloadFile(url, dest, undefined, undefined, 3); ok = true; break } catch { /* try next CDN */ }
      }
      if (!ok) console.warn(`No se pudo descargar: ${file.path}`)
    }
  } finally {
    await fs.remove(tmpPath).catch(() => {})
  }
  return meta
}

export async function getLocalModList(instanceId: string): Promise<string[]> {
  const modsDir = path.join(await getInstanceGameDir(instanceId), 'mods')
  try {
    return (await fs.readdir(modsDir)).filter((f) => f.endsWith('.jar'))
  } catch {
    return []
  }
}

// ── .fpack file format ─────────────────────────────────────────────────────
// New format: plain JSON { manifestUrl, accessKey? } — tiny shortcut file.
// Legacy format: ZIP with manifest.json + optional overrides/ folder.

export async function readFpackUrlFormat(fpackPath: string): Promise<{ manifestUrl: string; accessKey?: string } | null> {
  try {
    const content = await fs.readFile(fpackPath, 'utf8')
    const parsed = JSON.parse(content)
    if (typeof parsed.manifestUrl === 'string') {
      return { manifestUrl: parsed.manifestUrl, accessKey: parsed.accessKey ?? undefined }
    }
    return null
  } catch {
    return null
  }
}

export async function readFpackManifest(fpackPath: string): Promise<ModpackManifest> {
  const zip = new AdmZip(fpackPath)
  const entry = zip.getEntry('manifest.json')
  if (!entry) throw new Error('Archivo .fpack inválido: falta manifest.json')
  const raw = JSON.parse(entry.getData().toString('utf8'))
  validateManifest(raw)
  return raw as ModpackManifest
}

export async function importFpack(
  fpackPath: string,
  instanceId: string,
  onProgress?: ProgressCallback,
  opts: InstallOptions = {}
): Promise<{ javaWarning: string | null }> {
  const zip = new AdmZip(fpackPath)
  const manifest = await readFpackManifest(fpackPath)
  const gameDir = await getInstanceGameDir(instanceId)

  // Extract overrides/ directly into game dir (con Rust si se puede)
  const viaNative = nativeAvailable() && await nativeZipExtract(fpackPath, gameDir, { stripPrefix: 'overrides/' })
    .then(() => true)
    .catch((e) => { console.warn('[fpack] Extracción con Rust fallida, se hace en JavaScript:', (e as Error).message); return false })
  const overrideEntries = viaNative ? [] : zip.getEntries().filter(e => !e.isDirectory && e.entryName.startsWith('overrides/'))
  for (const entry of overrideEntries) {
    const relPath = entry.entryName.slice('overrides/'.length)
    if (!relPath) continue
    const destPath = trySafeJoin(gameDir, relPath)
    if (!destPath) {
      console.warn(`[fpack] Entrada de ZIP insegura ignorada: ${entry.entryName}`)
      continue
    }
    await fs.ensureDir(path.dirname(destPath))
    await fs.writeFile(destPath, entry.getData())
  }

  // If the fpack was linked to a live modpack URL, fetch the fresh manifest and
  // use installModpack — which downloads a single filesZip (same as URL install, fast)
  let activeManifest = manifest
  let hasFreshManifest = false

  if (manifest.sourceUrl) {
    try {
      onProgress?.(0, 1, 'Obteniendo manifiesto actualizado del modpack…')
      const fresh = await fetchManifest(manifest.sourceUrl, manifest.sourceKey)
      activeManifest = { ...manifest, ...fresh, sourceUrl: manifest.sourceUrl, sourceKey: manifest.sourceKey }
      hasFreshManifest = true
    } catch (e) {
      console.warn('[fpack:import] No se pudo obtener el manifiesto fresco, usando el del fpack:', (e as Error).message)
    }
  }

  // Use installModpack only when fresh manifest has a filesZip (single download = fast)
  // Otherwise always use the parallel no-hash loop
  if (hasFreshManifest && activeManifest.filesZip) {
    return installModpack(instanceId, activeManifest, onProgress, opts)
  } else if (activeManifest.protection) {
    // Un modpack protegido no se instala desde una copia sin su archivo cifrado
    throw new Error('Este modpack está protegido y hace falta conexión para instalarlo.')
  } else {
    const files = (activeManifest.files ?? []).filter(f => !!f.url)
    let completed = 0
    const CONCURRENCY = 16

    async function downloadOne(file: typeof files[number]): Promise<void> {
      checkCancel()
      try {
        const destPath = safeJoin(gameDir, file.path)
        await fs.ensureDir(path.dirname(destPath))
        const stat = await fs.stat(destPath).catch(() => null)
        if (stat && stat.size > 0) {
          completed++
          onProgress?.(completed, files.length, path.basename(file.path))
          return
        }
        await downloadFile(normalizeUrl(file.url), destPath, undefined, undefined, 1)
      } catch (e) {
        if ((e as Error).name === 'CancelError') throw e
        console.warn(`[fpack:import] Error con ${path.basename(file.path)}: ${(e as Error).message}`)
      }
      completed++
      onProgress?.(completed, files.length, `Descargando ${path.basename(file.path)}...`)
    }

    for (let i = 0; i < files.length; i += CONCURRENCY) {
      checkCancel()
      await Promise.all(files.slice(i, i + CONCURRENCY).map(downloadOne))
    }
  }

  await applyFirstRunDefaults(gameDir)
  await saveLocalManifest(instanceId, activeManifest)
  return { javaWarning: await applyPackJava(instanceId, activeManifest.java).catch(() => null) }
}

async function walkDir(dir: string): Promise<string[]> {
  const results: string[] = []
  if (!(await fs.pathExists(dir))) return results
  for (const entry of await fs.readdir(dir)) {
    const full = path.join(dir, entry)
    const stat = await fs.stat(full)
    if (stat.isDirectory()) results.push(...(await walkDir(full)))
    else results.push(full)
  }
  return results
}

export async function saveFpackLocally(
  instanceId: string,
  outputPath: string,
  onProgress?: (msg: string, current: number, total: number) => void,
  manifestOverride?: ModpackManifest,
  modpackUrlOverride?: string,
  accessKeyOverride?: string
): Promise<void> {
  const instances = await loadInstances()
  const instance = instances.find(i => i.id === instanceId)

  // La instancia de la que se publicó un modpack no tiene modpackUrl (no se instaló desde
  // él): se usa la última publicación hecha desde ella. Sin esto, «Guardar .fpack» desde
  // Mis instancias fallaba con «Esta instancia no tiene un manifiesto de modpack».
  const published = (!modpackUrlOverride && !instance?.modpackUrl)
    ? await (async () => {
        const list = await getPublishedModpacks()
        // Publicaciones antiguas no guardaban la instancia: se busca por el nombre
        return list.find(m => m.instanceId === instanceId) ?? list.find(m => !m.instanceId && m.name === instance?.name)
      })()
    : undefined
  const effectiveUrl = modpackUrlOverride ?? instance?.modpackUrl ?? published?.url
  const effectiveKey = accessKeyOverride ?? instance?.modpackKey ?? published?.accessKey

  // URL-based instances: save as tiny shortcut file instead of ZIP
  if (effectiveUrl) {
    const urlFpack: { manifestUrl: string; accessKey?: string } = { manifestUrl: effectiveUrl }
    if (effectiveKey) urlFpack.accessKey = effectiveKey
    onProgress?.('Guardando archivo…', 0, 1)
    await fs.ensureDir(path.dirname(outputPath))
    await fs.writeFile(outputPath, JSON.stringify(urlFpack, null, 2), 'utf8')
    onProgress?.('Listo', 1, 1)
    return
  }

  const gameDir = await getInstanceGameDir(instanceId)
  const manifest = manifestOverride ?? await loadLocalManifest(instanceId)
  if (!manifest) throw new Error('Esta instancia no tiene un manifiesto de modpack.\nPrimero publícala desde "Exportar modpack".')

  const manifestPaths = new Set((manifest.files ?? []).map(f => f.path))
  const overrideDirs = ['config', 'scripts', 'resourcepacks', 'shaderpacks']
  const allFiles: { fullPath: string; relPath: string }[] = []

  for (const dir of overrideDirs) {
    const files = await walkDir(path.join(gameDir, dir))
    for (const fullPath of files) {
      const relPath = path.relative(gameDir, fullPath).replace(/\\/g, '/')
      if (!manifestPaths.has(relPath)) allFiles.push({ fullPath, relPath })
    }
  }

  const total = allFiles.length + 2 // manifest write + zip flush
  let current = 0

  await fs.ensureDir(path.dirname(outputPath))
  // Con Rust se escribe el zip por partes, sin cargar todos los archivos en memoria
  if (nativeAvailable()) {
    const tmpManifest = path.join(os.tmpdir(), `fpack-manifest-${Date.now()}.json`)
    try {
      await fs.writeFile(tmpManifest, JSON.stringify(manifest, null, 2), 'utf8')
      await nativeZipCreate(outputPath, {
        files: [{ src: tmpManifest, name: 'manifest.json' }, ...allFiles.map((f) => ({ src: f.fullPath, name: `overrides/${f.relPath}` }))],
        store: ['jar', 'zip', 'png', 'mca', 'ogg'],
        level: 6,
      }, (p) => onProgress?.(`Empaquetando ${p.msg}…`, p.done + 1, total))
      return
    } catch (e) {
      console.warn('[fpack] Empaquetado con Rust fallido, se hace en JavaScript:', (e as Error).message)
    } finally {
      await fs.remove(tmpManifest).catch(() => {})
    }
  }

  const zip = new AdmZip()
  onProgress?.('Escribiendo manifest.json…', current, total)
  zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'))
  current++

  for (const { fullPath, relPath } of allFiles) {
    onProgress?.(`Empaquetando ${relPath}…`, current, total)
    zip.addFile(`overrides/${relPath}`, await fs.readFile(fullPath))
    current++
  }

  onProgress?.('Escribiendo archivo…', current, total)
  await fs.ensureDir(path.dirname(outputPath))
  zip.writeZip(outputPath)
}

/**
 * El files.zip de un modpack. Con Rust se escribe por partes en un temporal (los archivos ya
 * modificados en memoria, como el options.txt filtrado, van a un temporal también) y luego se
 * lee; si no, con AdmZip en memoria como siempre.
 */
async function buildPackZip(
  files: { localPath: string; relativePath: string; buf?: Buffer }[],
  onFile: (i: number) => void
): Promise<Buffer> {
  if (nativeAvailable()) {
    const work = path.join(os.tmpdir(), `modpack-export-${Date.now()}`)
    try {
      await fs.ensureDir(work)
      const items: { src: string; name: string }[] = []
      for (let i = 0; i < files.length; i++) {
        const f = files[i]
        if (f.buf) {
          const tmp = path.join(work, `b${i}`)
          await fs.writeFile(tmp, f.buf)
          items.push({ src: tmp, name: f.relativePath })
        } else items.push({ src: f.localPath, name: f.relativePath })
      }
      const out = path.join(work, 'files.zip')
      await nativeZipCreate(out, { files: items, store: ['jar', 'zip', 'png', 'ogg'], level: 6 }, (p) => onFile(p.done))
      return await fs.readFile(out)
    } catch (e) {
      console.warn('[modpack] Empaquetado con Rust fallido, se hace en JavaScript:', (e as Error).message)
    } finally {
      await fs.remove(work).catch(() => {})
    }
  }
  const zip = new AdmZip()
  for (let i = 0; i < files.length; i++) {
    onFile(i)
    const f = files[i]
    zip.addFile(f.relativePath, f.buf ?? await fs.readFile(f.localPath))
  }
  return zip.toBuffer()
}
