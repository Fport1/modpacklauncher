import { ipcMain, BrowserWindow, app, dialog, shell } from 'electron'
import os from 'os'
import path from 'path'
import fs from 'fs'
import fse from 'fs-extra'
import FormData from 'form-data'
import axios from 'axios'
import { v4 as uuidv4 } from 'uuid'
import type { Instance, MinecraftAccount, Settings, ModpackManifest, Friend, OpDetail, AdvancementProgress, TransferArea } from '../shared/types'
import { DEFAULT_SETTINGS } from '../shared/types'
import JsonStore from './store'
import { loginMicrosoft, loginOffline, isTokenExpired, refreshMicrosoftToken } from './auth'
import { checkJavaStatus, ensureJava } from './java'
import { checkForUpdates, openDownloadPage, downloadAndInstall } from './updater'
import { launcherTooOld, loadLocalManifest } from './modpacks'
import { exportHistory, getExportConfig, saveExportConfig, exportModpack, exportPlan, getPublishedModpacks, savePublishedModpack, deletePublishedModpack, readFpackManifest, readFpackUrlFormat, fetchManifest, importFpack, installModpack, saveFpackLocally, updateModpack, compareVersions, installMrpackFiles } from './modpacks'
import type { ExportParams } from './modpacks'
import { formatModpackVersion, parseModpackVersion, resolveNextVersion } from '../shared/modpackVersion'
import type { PublishedModpack } from '../shared/types'
import type { UpdateManifest } from './updater'
import {
  loadInstances,
  getInstance,
  createInstance,
  updateInstance,
  deleteInstance,
  duplicateInstance,
  pickInstanceIcon,
  getInstanceIconBase64,
  getDefaultIconBase64,
  listDefaultIcons,
  checkInstanceNameExists,
  listGameDirEntries,
  pickIconPreview,
  applyPendingIcon,
  setInstanceIconFromUrl,
  openInstanceFolder,
  listMods,
  listWorlds,
  listResourcepacks,
  openModsFolder,
  openSavesFolder,
  openResourcepacksFolder,
  listShaderpacks,
  openShaderpacks,
  listScreenshots,
  openScreenshotsFolder,
  listCrashReports,
  readCrashReport,
  readLatestLog,
  openLogsFolder,
  openCrashReportsFolder,
  listConfigFiles,
  openConfigFolder,
  readConfigFile,
  writeConfigFile,
  listWorldFiles,
  readWorldFile,
  writeWorldFile,
  copyFilesToWorld,
  readOptionsFile,
  writeOptionsFile,
  toggleMod,
  deleteMod,
  toggleResourcepack,
  deleteResourcepack,
  toggleShaderpack,
  deleteShaderpack,
  deleteWorld,
  deleteScreenshot,
  getInstanceSize,
  getInstanceGameDir,
  getSharedDir,
  getInstancesDir
} from './instances'
import {
  launchInstance,
  killInstance,
  installMinecraftVersion,
  installModloader,
  repairInstance,
  getAvailableVersions,
  getForgeVersions,
  getFabricVersions,
  getQuiltVersions,
  getNeoForgeVersions,
  applyVersionTrack,
  getLatestVersions
} from './launcher'
import { searchMods, getModVersions, installModFromUrl, getModrinthCategories, getInstalledProjectIds, getInstalledProjectIcons, getProjectVersionForInstall, getProject, getProjects, getInstalledModsMeta, getInstalledProjectInfo, getProjectMembers } from './modrinth'
import { requestCancel, runCancellable, CancelError } from './cancelToken'
import { readModelOverrides, writeModelOverrides } from './modelOverrides'
import {
  ftpConnect, ftpDisconnect, ftpState, ftpList, ftpDownload, ftpUpload, ftpRemove, ftpRename, ftpMkdir,
  listSites, saveSite, deleteSite, localList, localParent, localJoin,
  ftpReadText, ftpWriteText, localReadText, localWriteText, localMkdir, localRename, localTrash,
  localReveal, pickLocalDir, serverDownloadsDir, ftpReadImage, localReadImage, ftpReconnect, ftpWriteBytes
} from './ftp'
import { getTextures } from './mcTextures'
import { getItemRenders, getLang, getAdvancementDefs } from './mcAssets'
import { worldLayout, listWorldPlayers, premiumUuidOf, offlineUuid, readAdvancements, writeAdvancements, transferPlayer, remoteWorldLayout, listRemoteWorldPlayers, readRemoteAdvancements, writeRemoteAdvancements, transferRemotePlayer } from './worldPlayers'
import { bedrockStatus, bedrockLaunch, bedrockOpenStore } from './bedrock'
import { applyBedrockWindow, disableBedrockFullscreen, getBedrockWindowSettings, placeBedrockWindowAfterLaunch, setBedrockWindowSettings, type BedrockWindowSettings } from './bedrockWindow'
import { assistHostStart, assistHostStop, assistHostOp, assistHelperStart, assistHelperClosed } from './assist'
import { openPaneWindow, closePaneWindow, paneState, setPaneDir, getPaneDirs, setDrag, getDrag, notifyChanged, pushLog, type PaneSide } from './popout'
import { nbtReadRemote, nbtWriteRemote, nbtReadLocal, nbtWriteLocal } from './nbt'
import { serverDetect, serverSetOverride, serverListJars, serverIdentifyJars, serverInstallFromUrl } from './serverContent'
import type { FtpSiteInput, RemoteEntry, ServerOverride, NbtDocument, AssistInstanceInfo, BedrockEdition } from '../shared/types'
import { scanStorage, listStorageChildren, deleteStoragePath, openStoragePath, revealStoragePath, getDiskInfo } from './storage'
import { safeJoin } from './paths'
import { planTransfer, runTransfer, type TransferRequest } from './transfer'
import { cfGet as cfFetch, cfPost } from './curseforge'
import { listWorldDatapacks, setWorldDatapackEnabled, deleteWorldDatapack, addWorldDatapacks } from './worldDatapacks'
import { hasRunningInstances, getRunningSnapshot, isInstanceRunning, gameEvents } from './launcher'
import { checkProtectedInstall, instancesBoundTo, guard, keepProtectedFields, sealedMods, removeProtection, withUnsealed, updateProtectionRules, checkLaunch, unsealForGame, resealAfterGame, resealLeftovers, startExpiryWatch } from './protection'
import { aiContextStatus, prepareAiContext, prepareLauncherWorkspace, writeToolConfigs } from './aiContext'
import { startAiBridge } from './aiBridge'
import { createInstanceShortcut, syncInstanceShortcuts } from './shortcuts'
import { afterFpackInstalled } from './bundledPack'
import { setTelemetryEnabled, startTelemetry } from './telemetry'
import { setAiLearningEnabled, startAiCommunity } from './aiCommunity'
import { hasSocialSession } from './socialSession'
import { listAssetSources, listAssetDir, readAssetFile } from './assets'
import { registerAiChat, writeAiQuestion } from './aiChat'
import { getFriends, addFriend, removeFriend } from './friends'
import { errorsLogPath, getLogBuffer, logRendererError } from './logger'
import { analyzeUpload, inMcRange } from './fport1Analyze'
import { installTool, openInTerminal, resolveCommand, toolMissing, type AiTool } from './aiTools'
import {
  githubCreateRepo, githubDeleteAsset, githubDeleteMedia, githubDeleteRelease, githubDeviceCancel, githubDeviceStart, githubDeviceWait, githubLogout,
  githubPublishRelease, githubPutMedia, githubRepos, githubSetToken, githubStatus, githubTokenForMain, githubUpdateRelease, githubUpdateRepo, type ReleaseInput, type RepoInput
} from './github'

interface AccountsStore {
  accounts: MinecraftAccount[]
  activeId?: string
}

const settingsStore = new JsonStore<Settings>('settings', DEFAULT_SETTINGS)
const accountsStore = new JsonStore<AccountsStore>('accounts', { accounts: [] })

export function getSettings(): Settings {
  return settingsStore.getAll()
}
let currentMainWindow: BrowserWindow | null = null
let ipcHandlersRegistered = false

/** El mismo arranque que el botón Jugar, para quien no pasa por IPC (accesos directos). */
let launchInstanceById: ((instanceId: string) => Promise<void>) | null = null
export function launchFromMain(instanceId: string): Promise<void> {
  if (!launchInstanceById) return Promise.reject(new Error('El launcher aún no está listo'))
  return launchInstanceById(instanceId)
}

function sendToWindow(window: BrowserWindow | null | undefined, channel: string, ...args: unknown[]): boolean {
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return false
  window.webContents.send(channel, ...args)
  return true
}

function sendDone(mainWindow: BrowserWindow | null | undefined, msg = 'Cancelado') {
  sendToWindow(mainWindow, 'progress', { current: 0, total: 0, message: msg, type: 'install', done: true })
}

/**
 * Convierte un error en un texto que se pueda enseñar al usuario.
 *
 * Un AggregateError (el que lanza installDependencies cuando fallan descargas)
 * tiene `message` vacío y toda la información en `errors`. Como `??` solo cae al
 * fallback con null/undefined, el panel acababa mostrando un chip rojo sin
 * ningún motivo: se veía como si "Reparando" se hubiera quedado colgado.
 */
function describeError(err: unknown, fallback: string): string {
  const nested = (err as { errors?: unknown[] })?.errors
  if (Array.isArray(nested) && nested.length > 0) {
    const messages = nested
      .slice(0, 3)
      .map((e) => (e instanceof Error ? e.message : String(e)))
      .filter(Boolean)
    const extra = nested.length > 3 ? ` (+${nested.length - 3} más)` : ''
    if (messages.length > 0) return `${messages.join('; ')}${extra}`
    return `${nested.length} operaciones fallaron`
  }
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  return message || fallback
}

/** A todas las ventanas: el progreso de una subida se ve también en la de Servidores si está aparte. */
function broadcast(channel: string, ...args: unknown[]): void {
  for (const w of BrowserWindow.getAllWindows()) sendToWindow(w, channel, ...args)
}

/**
 * Un .fpack que se pueda leer. En macOS, un archivo del Escritorio, Descargas o Documentos
 * abierto con doble clic puede llegar sin permiso de lectura (protección de carpetas del
 * sistema): antes salía «Error invoking remote method» sin más. Elegirlo en la ventana de
 * Abrir sí da permiso, así que se le pide a la persona que lo confirme ahí, y se copia
 * para que la instalación lo pueda volver a leer.
 */
const grantedFpacks = new Map<string, string>()
async function readableFpack(original: string): Promise<string> {
  const known = grantedFpacks.get(original)
  if (known && await fse.pathExists(known)) return known
  try {
    const fd = await fse.open(original, 'r')
    await fse.close(fd)
    return original
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') throw new Error(`No se encuentra el archivo ${path.basename(original)}. Puede que se haya movido o borrado.`)
    if (process.platform !== 'darwin' || (code !== 'EPERM' && code !== 'EACCES')) {
      throw new Error(`No se pudo leer ${path.basename(original)}: ${(err as Error).message}`)
    }
    const win = currentMainWindow && !currentMainWindow.isDestroyed() ? currentMainWindow : undefined
    const opts = {
      title: 'Confirma el modpack',
      message: `macOS no ha dejado al launcher abrir «${path.basename(original)}».`,
      detail: 'Pasa si alguna vez se pulsó «No permitir» al pedir acceso a esta carpeta. Puedes elegir el archivo ahora para instalarlo, o abrir los ajustes del Mac para volver a dar permiso (Privacidad y seguridad › Archivos y carpetas › ModpackLauncher).',
      buttons: ['Elegir el archivo', 'Abrir ajustes del Mac', 'Cancelar'],
      defaultId: 0,
      cancelId: 2,
    }
    const { response } = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
    if (response === 1) {
      await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders').catch(() => {})
      throw new Error('Activa el acceso de ModpackLauncher a esa carpeta y vuelve a abrir el archivo.')
    }
    if (response !== 0) throw new Error('Instalación cancelada: el archivo no se pudo leer.')
    const pickOpts = { defaultPath: original, properties: ['openFile' as const], filters: [{ name: 'Modpack', extensions: ['fpack'] }] }
    const pick = win ? await dialog.showOpenDialog(win, pickOpts) : await dialog.showOpenDialog(pickOpts)
    const chosen = pick.filePaths[0]
    if (pick.canceled || !chosen) throw new Error('Instalación cancelada: el archivo no se pudo leer.')
    const copy = path.join(app.getPath('temp'), 'fport1-fpack', `${Date.now()}-${path.basename(chosen)}`)
    await fse.ensureDir(path.dirname(copy))
    await fse.copy(chosen, copy)
    grantedFpacks.set(original, copy)
    return copy
  }
}

/** La ventana recibe la instancia tal como está en disco (p. ej. tras poner la RAM del modpack). */
async function announceInstance(instanceId: string): Promise<void> {
  const inst = await getInstance(instanceId).catch(() => null)
  if (inst) broadcast('instances:updated', inst)
}

/** Con qué pregunta empieza una IA de terminal */
interface AiQuestion { text: string; attachment?: { name: string; text: string } }

function makeOpEmitter(name: string, type: string) {
  const id = uuidv4()
  broadcast('ops:update', { id, name, type, status: 'running', startedAt: Date.now() })
  return {
    id,
    progress: (message: string, current: number, total: number, detail?: OpDetail) =>
      broadcast('ops:update', { id, message, current, total, detail }),
    /** warning: algo que el jugador debe leer; la tarjeta se queda más rato */
    done: (msg?: string, warning?: string | null) =>
      broadcast('ops:update', { id, status: 'done', message: msg, ...(warning ? { warning } : {}) }),
    error: (err: string) =>
      broadcast('ops:update', { id, status: 'error', error: err }),
  }
}

export function registerIpcHandlers(mainWindow: BrowserWindow): void {
  currentMainWindow = mainWindow
  if (ipcHandlersRegistered) return
  ipcHandlersRegistered = true

  const getMainWindow = () => {
    if (!currentMainWindow || currentMainWindow.isDestroyed()) {
      throw new Error('Main window is not available')
    }
    return currentMainWindow
  }

  const sendProgress = (current: number, total: number, message: string, type: 'install' | 'download') => {
    sendToWindow(currentMainWindow, 'progress', { current, total, message, type })
  }

  // ── Cancel ──────────────────────────────────────────────────────────────────

  ipcMain.handle('operation:cancel', (_e, id?: string) => requestCancel(id))

  // ── Accounts ────────────────────────────────────────────────────────────────

  refreshAccountsSoon()
  setInterval(refreshAccountsSoon, 20 * 60 * 1000)

  ipcMain.handle('auth:login-microsoft', async () => {
    const account = await loginMicrosoft(getMainWindow())
    addAccount(account)
    return account
  })

  ipcMain.handle('auth:login-offline', (_e, username: string) => {
    const account = loginOffline(username)
    addAccount(account)
    return account
  })

  ipcMain.handle('auth:logout', (_e, accountId: string) => {
    const { accounts } = accountsStore.getAll()
    accountsStore.set(
      'accounts',
      accounts.filter((a) => a.id !== accountId)
    )
    const active = accountsStore.get('activeId')
    if (active === accountId) accountsStore.set('activeId', undefined)
  })

  ipcMain.handle('auth:get-accounts', () => accountsStore.getAll())

  ipcMain.handle('auth:set-active', (_e, accountId: string) => {
    accountsStore.set('activeId', accountId)
  })

  ipcMain.handle('auth:refresh', async (_e, account: MinecraftAccount) => {
    return freshAccount(account, true)
  })

  // ── Instances ────────────────────────────────────────────────────────────────

  ipcMain.handle('instances:list', () => loadInstances())

  ipcMain.handle('instances:create', (_e, data: Omit<Instance, 'id' | 'createdAt'>) =>
    createInstance(data)
  )

  ipcMain.handle('instances:update', async (_e, instance: Instance) => {
    // La ventana puede tener una copia anterior a la última instalación del modpack:
    // el registro de qué RAM y argumentos puso el modpack se conserva del disco
    if (!instance.packJava) {
      const onDisk = await getInstance(instance.id).catch(() => null)
      if (onDisk?.packJava) instance = { ...instance, packJava: onDisk.packJava }
    }
    const result = await updateInstance(await keepProtectedFields(instance))
    // Nombre o icono nuevos: el acceso directo del escritorio también (si tiene)
    void syncInstanceShortcuts(instance.id)
    return result
  })

  ipcMain.handle('instances:delete', async (_e, instanceId: string) => {
    const instances = await loadInstances()
    const inst = instances.find(i => i.id === instanceId)
    const op = makeOpEmitter(`Eliminando ${inst?.name ?? 'instancia'}`, 'delete-instance')
    try {
      op.progress('Borrando archivos...', 0, 1)
      await deleteInstance(instanceId)
      await removeProtection(instanceId)
      void syncInstanceShortcuts(instanceId) // ya no lleva a ninguna parte: se quita del escritorio
      op.done('Instancia eliminada')
    } catch (err) {
      op.error(describeError(err, 'Error al eliminar'))
      throw err
    }
  })

  ipcMain.handle('instances:open-folder', async (_e, instanceId: string) => {
    await guard(instanceId, 'files')
    return openInstanceFolder(instanceId)
  })

  // Con la bóveda cerrada la carpeta mods está vacía: se enseña lo que hay dentro
  ipcMain.handle('instances:list-mods', async (_e, instanceId: string) => {
    const sealed = await sealedMods(instanceId)
    if (sealed) return sealed.map((m) => ({ filename: m.filename, size: m.size, enabled: !m.filename.endsWith('.disabled'), date: 0 }))
    return listMods(instanceId)
  })
  ipcMain.handle('instances:list-worlds', (_e, instanceId: string) => listWorlds(instanceId))
  ipcMain.handle('instances:list-resourcepacks', (_e, instanceId: string) => listResourcepacks(instanceId))
  ipcMain.handle('instances:open-mods-folder', async (_e, instanceId: string) => { await guard(instanceId, 'files'); return openModsFolder(instanceId) })
  ipcMain.handle('instances:open-saves-folder', (_e, instanceId: string) => openSavesFolder(instanceId))
  ipcMain.handle('instances:open-resourcepacks-folder', async (_e, instanceId: string) => { await guard(instanceId, 'packs'); return openResourcepacksFolder(instanceId) })
  ipcMain.handle('instances:list-shaderpacks', (_e, instanceId: string) => listShaderpacks(instanceId))
  ipcMain.handle('instances:open-shaderpacks-folder', async (_e, instanceId: string) => { await guard(instanceId, 'packs'); return openShaderpacks(instanceId) })
  ipcMain.handle('instances:list-screenshots', (_e, instanceId: string) => listScreenshots(instanceId))
  ipcMain.handle('instances:open-screenshots-folder', (_e, instanceId: string) => openScreenshotsFolder(instanceId))
  ipcMain.handle('instances:list-crash-reports', (_e, instanceId: string) => listCrashReports(instanceId))
  ipcMain.handle('instances:read-crash-report', (_e, instanceId: string, filename: string) => readCrashReport(instanceId, filename))
  ipcMain.handle('instances:read-latest-log', (_e, instanceId: string) => readLatestLog(instanceId))
  ipcMain.handle('instances:open-logs-folder', (_e, instanceId: string) => openLogsFolder(instanceId))
  ipcMain.handle('instances:open-crash-reports-folder', (_e, instanceId: string) => openCrashReportsFolder(instanceId))
  ipcMain.handle('instances:list-config', async (_e, instanceId: string, subPath?: string) => { await guard(instanceId, 'files'); return listConfigFiles(instanceId, subPath) })
  ipcMain.handle('instances:open-config-folder', async (_e, instanceId: string) => { await guard(instanceId, 'files'); return openConfigFolder(instanceId) })
  ipcMain.handle('instances:read-config-file', async (_e, instanceId: string, filePath: string) => { await guard(instanceId, 'files'); return readConfigFile(instanceId, filePath) })
  ipcMain.handle('instances:write-config-file', async (_e, instanceId: string, filePath: string, content: string) => { await guard(instanceId, 'files'); return writeConfigFile(instanceId, filePath, content) })
  ipcMain.handle('instances:read-options', (_e, instanceId: string) => readOptionsFile(instanceId))
  ipcMain.handle('instances:write-options', async (_e, instanceId: string, content: string) => { await guard(instanceId, 'options'); return writeOptionsFile(instanceId, content) })
  ipcMain.handle('instances:list-world-files', (_e, instanceId: string, relativePath?: string) => listWorldFiles(instanceId, relativePath))
  ipcMain.handle('instances:read-world-file', (_e, instanceId: string, relativePath: string) => readWorldFile(instanceId, relativePath))
  ipcMain.handle('instances:write-world-file', (_e, instanceId: string, relativePath: string, content: string) => writeWorldFile(instanceId, relativePath, content))
  ipcMain.handle('instances:copy-files-to-world', (_e, instanceId: string, relativePath: string, filePaths: string[]) => copyFilesToWorld(instanceId, relativePath, filePaths))
  ipcMain.handle('instances:toggle-mod', async (_e, instanceId: string, filename: string) => { await guard(instanceId, 'mods', filename); return toggleMod(instanceId, filename) })
  ipcMain.handle('instances:delete-mod', async (_e, instanceId: string, filename: string) => { await guard(instanceId, 'mods', filename); return deleteMod(instanceId, filename) })
  ipcMain.handle('instances:toggle-resourcepack', async (_e, instanceId: string, filename: string) => { await guard(instanceId, 'packs'); return toggleResourcepack(instanceId, filename) })
  ipcMain.handle('instances:delete-resourcepack', async (_e, instanceId: string, filename: string) => { await guard(instanceId, 'packs'); return deleteResourcepack(instanceId, filename) })
  ipcMain.handle('instances:toggle-shaderpack', async (_e, instanceId: string, filename: string) => { await guard(instanceId, 'packs'); return toggleShaderpack(instanceId, filename) })
  ipcMain.handle('instances:delete-shaderpack', async (_e, instanceId: string, filename: string) => { await guard(instanceId, 'packs'); return deleteShaderpack(instanceId, filename) })
  ipcMain.handle('instances:delete-world', (_e, instanceId: string, worldName: string) => deleteWorld(instanceId, worldName))
  ipcMain.handle('instances:delete-screenshot', (_e, instanceId: string, filename: string) => deleteScreenshot(instanceId, filename))

  // Pasar contenido entre instancias (también con .minecraft)
  ipcMain.handle('transfer:plan', async (_e, sourceId: string, targetId: string) => {
    await guard(sourceId, 'transfer'); await guard(targetId, 'transfer')
    return planTransfer(sourceId, targetId)
  })
  ipcMain.handle('transfer:run', async (_e, req: TransferRequest) => {
    await guard(req.sourceId, 'transfer'); await guard(req.targetId, 'transfer')
    const instances = await loadInstances()
    const name = (id: string): string => instances.find((i) => i.id === id)?.name ?? 'instancia'
    const op = makeOpEmitter(`${req.mode === 'move' ? 'Moviendo' : 'Copiando'}: ${name(req.sourceId)} → ${name(req.targetId)}`, 'transfer-content')
    try {
      const result = await runCancellable(() => runTransfer(req, (message, current, total, detail) => op.progress(message, current, total, detail)))
      if (result.failed.length) op.error(`${result.failed.length} elemento(s) no se pudieron pasar: ${result.failed[0].name} (${result.failed[0].error})`)
      else op.done(`${result.done} pasado(s)${result.skipped ? `, ${result.skipped} ya estaban` : ''}`)
      return result
    } catch (e) {
      if (e instanceof CancelError) { op.done('Cancelado'); return { done: 0, skipped: 0, failed: [] } }
      op.error(describeError(e, 'No se pudo transferir'))
      throw e
    }
  })

  ipcMain.handle('instances:duplicate', async (e, instanceId: string, newName: string) => {
    await guard(instanceId, 'duplicate')
    const op = makeOpEmitter(`Duplicando → ${newName}`, 'duplicate-instance')
    const steps = ['Preparando...', 'Copiando archivos...', 'Finalizando...']
    try {
      const result = await duplicateInstance(instanceId, newName, (step) => {
        e.sender.send('instances:duplicate-progress', step)
        op.progress(steps[step - 1] ?? 'Procesando...', step, 3)
      })
      op.done()
      return result
    } catch (err) {
      op.error(describeError(err, 'Error al duplicar'))
      throw err
    }
  })
  ipcMain.handle('instances:pick-icon', async (_e, instanceId: string) => {
    const r = await pickInstanceIcon(instanceId, getMainWindow())
    if (r) void syncInstanceShortcuts(instanceId)
    return r
  })
  ipcMain.handle('instances:get-icon', (_e, instanceId: string) => getInstanceIconBase64(instanceId))
  ipcMain.handle('instances:list-default-icons', () => listDefaultIcons())
  ipcMain.handle('instances:check-name', (_e, name: string, excludeId?: string) => checkInstanceNameExists(name, excludeId))
  ipcMain.handle('instances:list-game-dir', async (_e, instanceId: string, subPath?: string) => { await guard(instanceId, 'files'); return listGameDirEntries(instanceId, subPath) })
  ipcMain.handle('instances:get-default-icon', () => getDefaultIconBase64())
  ipcMain.handle('instances:pick-icon-preview', () => pickIconPreview(getMainWindow()))
  ipcMain.handle('instances:apply-pending-icon', async (_e, instanceId: string, filePath: string) => {
    await applyPendingIcon(instanceId, filePath)
    void syncInstanceShortcuts(instanceId)
  })
  ipcMain.handle('instances:set-icon-from-url', async (_e, instanceId: string, url: string) => {
    await setInstanceIconFromUrl(instanceId, url)
    void syncInstanceShortcuts(instanceId)
  })

  ipcMain.handle('shell:open-external', async (_e, url: string) => {
    const { shell } = await import('electron')
    await shell.openExternal(url)
  })

  ipcMain.handle('clipboard:write-image-path', async (_e, filePath: string) => {
    const { clipboard, nativeImage } = await import('electron')
    const img = nativeImage.createFromPath(filePath)
    clipboard.writeImage(img)
  })
  ipcMain.handle('clipboard:write-text', async (_e, text: string) => {
    const { clipboard } = await import('electron')
    clipboard.writeText(text)
  })

  // ── Launcher ────────────────────────────────────────────────────────────────

  ipcMain.handle('launcher:launch', (_e, instanceId: string) => launchById(instanceId))
  launchInstanceById = launchById
  // La IA arranca el juego por el mismo camino que el botón Jugar
  startAiBridge(launchById)
  // Modpacks protegidos: lo que quedó descifrado (el launcher se cerró con el juego abierto)
  // se vuelve a cifrar, y los que caducan avisan 10 minutos antes y se borran a su hora
  resealLeftovers(isInstanceRunning).catch(() => {})
  startExpiryWatch({
    isRunning: isInstanceRunning,
    kill: killInstance,
    deleteInstance,
    notify: (event, info) => broadcast(`protection:${event}`, info),
  })
  // Estadísticas anónimas y aprendizaje colectivo de la IA (Ajustes › Privacidad)
  {
    const st = { ...DEFAULT_SETTINGS, ...settingsStore.getAll() }
    startTelemetry({
      enabled: st.telemetry,
      socialLinked: hasSocialSession,
      premium: () => accountsStore.getAll().accounts.some((a) => a.type === 'microsoft'),
      language: () => settingsStore.getAll().language ?? 'es',
    })
    startAiCommunity({ enabled: st.aiLearning, playerNames: () => accountsStore.getAll().accounts.map((a) => a.username) })
  }

  async function launchById(instanceId: string): Promise<void> {
    const instances = await loadInstances()
    let instance = instances.find((i) => i.id === instanceId)
    if (!instance) throw new Error('Instance not found')

    // Lo que pide el modpack: launcher mínimo y, si es obligatoria, la última versión antes de jugar
    if (instance.modpackUrl) {
      const remote = await Promise.race([
        fetchManifest(instance.modpackUrl, instance.modpackKey),
        new Promise<null>((r) => setTimeout(() => r(null), 15_000)),
      ]).catch(() => null)
      const known = remote ?? await loadLocalManifest(instanceId).catch(() => null)
      const tooOld = known ? launcherTooOld(known) : null
      if (tooOld) throw new Error(tooOld)
      if (remote?.forceUpdate && (!instance.modpackVersion || compareVersions(remote.version, instance.modpackVersion) > 0)) {
        console.log(`[Jugar] ${instance.name}: actualización obligatoria a ${remote.version} antes de abrir`)
        await runModpackUpdate(instanceId, instance.modpackUrl, remote)
        instance = (await loadInstances()).find((i) => i.id === instanceId) ?? instance
        // Cancelada a medias: con la versión vieja no se juega
        if (!instance.modpackVersion || compareVersions(remote.version, instance.modpackVersion) > 0) {
          throw new Error(`«${instance.name}» tiene que actualizarse a la ${remote.version} antes de jugar.`)
        }
      }
    }

    const { accounts, activeId } = accountsStore.getAll()
    let account = accounts.find((a) => a.id === activeId) ?? accounts[0]
    if (!account) throw new Error('No account selected')

    const settings = settingsStore.getAll()

    account = await freshAccount(account)

    // Modpack protegido: caducidad y cuenta obligatoria
    const blocked = await checkLaunch(instance, account)
    if (blocked) throw new Error(blocked)

    // «Siempre la última versión»: se pone al día antes de arrancar
    if (await applyVersionTrack(instance)) {
      await updateInstance(instance)
      broadcast('instances:updated', instance)
    }

    const op = makeOpEmitter(`Iniciando ${instance.name}`, 'install-minecraft')
    try {
      // Mods y config de un modpack protegido salen de la bóveda solo mientras se juega
      await unsealForGame(instanceId)
      await runCancellable(() => launchInstance(
        instance, account, settings, getMainWindow(),
        (current, total, message, detail) => op.progress(message, current, total, detail),
        async (sessionMs) => {
          try {
            await resealAfterGame(instanceId)
            instance.playtime = (instance.playtime ?? 0) + sessionMs
            await updateInstance(await keepProtectedFields(instance))
          } finally {
            // Los accesos directos esperan a esto para cerrar la app (ver shortcuts.ts)
            gameEvents.emit('session-saved', instanceId)
          }
        }
      ))
      instance.lastPlayed = Date.now()
      await updateInstance(await keepProtectedFields(instance))
      op.done('Minecraft iniciado!')
    } catch (e) {
      if (!isInstanceRunning(instanceId)) await resealAfterGame(instanceId)
      if (e instanceof CancelError) { op.done(); return }
      if (e instanceof AggregateError || (e && typeof e === 'object' && 'errors' in e)) {
        op.error('Error al descargar archivos de Minecraft')
        const assetsPath = path.join(getSharedDir(), 'assets', 'objects')
        throw new Error(
          `Error al descargar archivos de Minecraft. Revisa tu conexión a internet.\n` +
          `Si el error persiste, borra la carpeta: ${assetsPath}`
        )
      }
      op.error(describeError(e, 'Error'))
      throw e
    }
  }

  ipcMain.handle(
    'launcher:install-version',
    async (_e, version: string, modloader?: string, modloaderVersion?: string) => {
      const label = modloader && modloader !== 'vanilla'
        ? `Instalando MC ${version} + ${modloader}`
        : `Instalando Minecraft ${version}`
      const op = makeOpEmitter(label, 'install-minecraft')
      try {
        await runCancellable(async () => {
          await installMinecraftVersion(version, (current, total, message, detail) => op.progress(message, current, total, detail), true)
          if (modloader && modloader !== 'vanilla') {
            const fake = { modloader: modloader as Instance['modloader'], modloaderVersion, minecraft: version } as Instance
            await installModloader(fake, (current, total, message) => op.progress(message, current, total))
          }
        })
        op.done('¡Versión instalada!')
      } catch (e) {
        if (e instanceof CancelError) { op.done(); return }
        op.error('Error al instalar')
        throw e
      }
    }
  )

  ipcMain.handle('launcher:launch-extra', async (_e, instanceId: string) => {
    const instances = await loadInstances()
    const instance = instances.find((i) => i.id === instanceId)
    if (!instance) throw new Error('Instance not found')

    const { accounts, activeId } = accountsStore.getAll()
    let account = accounts.find((a) => a.id === activeId) ?? accounts[0]
    if (!account) throw new Error('No account selected')

    const settings = settingsStore.getAll()
    account = await freshAccount(account)

    await launchInstance(instance, account, settings, getMainWindow(), undefined, undefined, { suppressEvents: true })
  })

  ipcMain.handle('launcher:kill', (_e, instanceId: string) => killInstance(instanceId))
  // Partidas abiertas y su registro: la ventana lo pide al cargar (también tras recargarse)
  ipcMain.handle('launcher:running', () => getRunningSnapshot())

  ipcMain.handle('launcher:repair', async (_e, instanceId: string) => {
    const instances = await loadInstances()
    const instance = instances.find(i => i.id === instanceId)
    if (!instance) throw new Error('Instancia no encontrada')
    const settings = settingsStore.getAll()
    const op = makeOpEmitter(`Reparando ${instance.name}`, 'install-minecraft')
    try {
      await runCancellable(() => withUnsealed(instanceId, () =>
        repairInstance(instance, settings, (current, total, message, detail) => op.progress(message, current, total, detail))))
      op.done('Instancia reparada correctamente')
    } catch (err) {
      op.error(describeError(err, 'Error al reparar la instancia'))
      throw err
    }
  })
  ipcMain.handle('launcher:get-mc-versions', () => getAvailableVersions())
  ipcMain.handle('launcher:get-latest-versions', () => getLatestVersions())
  ipcMain.handle('launcher:get-forge-versions', (_e, mc: string) => getForgeVersions(mc))
  ipcMain.handle('launcher:get-fabric-versions', () => getFabricVersions())
  ipcMain.handle('launcher:get-quilt-versions', () => getQuiltVersions())
  ipcMain.handle('launcher:get-neoforge-versions', (_e, mc: string) => getNeoForgeVersions(mc))

  // ── Modpacks ────────────────────────────────────────────────────────────────

  ipcMain.handle('modpacks:fetch', (_e, url: string, key?: string) => fetchManifest(url, key))

  ipcMain.handle('modpacks:install', async (_e, instanceId: string, manifest: ModpackManifest, opts?: { accountId?: string; shortcut?: boolean }) => {
    const op = makeOpEmitter(`Instalando ${manifest.name}`, 'install-modpack')
    try {
      let account: { uuid: string; name: string } | undefined
      let problem: string | null
      try {
        account = protectedAccount(manifest, opts?.accountId)
        problem = launcherTooOld(manifest) ?? await checkProtectedInstall(manifest, account, instanceId)
      } catch (err) {
        problem = (err as Error).message
      }
      if (problem) {
        // La instancia se acaba de crear vacía para este modpack: no se deja a medias
        await deleteInstance(instanceId).catch(() => {})
        throw new Error(problem)
      }
      const r = await runCancellable(() => installModpack(instanceId, manifest, (current, total, message, detail) => op.progress(message, current, total, detail), { account }))
      op.done('¡Modpack instalado!', r?.javaWarning)
      void announceInstance(instanceId)
      // Instalado desde un enlace con shortcut=1: su acceso directo en el escritorio
      if (opts?.shortcut) await createInstanceShortcut(instanceId).catch((err) => console.warn('[modpack] Acceso directo:', (err as Error).message))
    } catch (e) {
      if (e instanceof CancelError) { op.done(); return }
      op.error(describeError(e, 'Error'))
      throw e
    }
  })

  // Antes de crear la instancia: si el modpack protegido se puede instalar con esa cuenta
  ipcMain.handle('modpacks:check-install', async (_e, manifest: ModpackManifest, accountId?: string) => {
    try {
      return await checkProtectedInstall(manifest, protectedAccount(manifest, accountId))
    } catch (e) {
      return (e as Error).message
    }
  })

  // Al quitar una cuenta: modpacks protegidos que solo se pueden jugar con ella
  ipcMain.handle('auth:bound-instances', (_e, accountId: string) => {
    const acc = accountsStore.getAll().accounts.find((a) => a.id === accountId)
    return acc ? instancesBoundTo(acc.uuid) : []
  })

  ipcMain.handle('modpacks:update', (_e, instanceId: string, manifestUrl: string) => runModpackUpdate(instanceId, manifestUrl))

  async function runModpackUpdate(instanceId: string, manifestUrl: string, fetched?: ModpackManifest) {
    const instances = await loadInstances()
    const instance = instances.find((i) => i.id === instanceId)
    if (!instance) throw new Error('Instance not found')

    const manifest = fetched ?? await fetchManifest(manifestUrl, instance.modpackKey)
    const tooOld = launcherTooOld(manifest)
    if (tooOld) throw new Error(tooOld)

    if (
      instance.modpackVersion &&
      compareVersions(manifest.version, instance.modpackVersion) <= 0
    ) {
      return { upToDate: true, manifest }
    }

    const op = makeOpEmitter(`Actualizando ${instance.name}`, 'update-modpack')
    try {
      // Modpack protegido: se abre la bóveda, se actualiza y se vuelve a cerrar con los mods nuevos
      const result = await runCancellable(() => withUnsealed(instanceId, () =>
        updateModpack(instanceId, manifest, (current, total, message, detail) => op.progress(message, current, total, detail)),
        { packModsFromGameDir: true }))
      await updateProtectionRules(instanceId, manifest.protection)
      const fresh = (await loadInstances()).find((i) => i.id === instanceId) ?? instance
      fresh.modpackVersion = manifest.version
      await updateInstance(fresh)
      broadcast('instances:updated', fresh)
      op.done('¡Actualización completada!', result?.javaWarning)
      return { upToDate: false, manifest, ...result }
    } catch (e) {
      if (e instanceof CancelError) { op.done(); return { upToDate: false, manifest } }
      op.error(describeError(e, 'Error'))
      throw e
    }
  }

  ipcMain.handle('modpacks:export-plan', (_e, instanceId: string) => exportPlan(instanceId))
  // Versiones ya publicadas y lo elegido la última vez (para no configurar de cero cada vez)
  ipcMain.handle('modpacks:export-history', (_e, instanceId: string, repoName: string) =>
    exportHistory(instanceId, repoName, getSettings().githubToken || githubTokenForMain()))
  ipcMain.handle('modpacks:export-config-get', (_e, instanceId: string) => getExportConfig(instanceId))
  ipcMain.handle('modpacks:export-config-save', (_e, instanceId: string, config: unknown) => saveExportConfig(instanceId, config))
  ipcMain.handle('modpacks:export', async (e, params: ExportParams) => {
    await guard(params.instanceId, 'export')
    // Sin token antiguo en Ajustes se usa la cuenta de GitHub conectada (la clave no pasa por la ventana)
    if (!params.githubToken) params = { ...params, githubToken: githubTokenForMain() ?? '' }
    if (!params.githubToken) throw new Error('Conecta tu cuenta de GitHub en Ajustes › Cuentas para publicar.')
    // Nunca una versión igual o anterior a la última publicada (alpha → beta → release)
    {
      const history = await exportHistory(params.instanceId, params.repoName, params.githubToken)
      const p = parseModpackVersion(params.version)
      if (!p) throw new Error('La versión tiene que ser como 1.2.0, 1.2.0-alpha o 1.2.0-beta.')
      const check = resolveNextVersion(history, p.core.join('.'), p.channel)
      if ('error' in check) throw new Error(check.error)
      if (check.version !== formatModpackVersion(p)) throw new Error(`Esa versión ya está publicada; la siguiente sería ${check.version}.`)
      params = { ...params, version: check.version }
    }
    const op = makeOpEmitter(`Exportando ${params.name}`, 'export-modpack')
    try {
      // Los pasos de archivos avisan por cada uno: con unas pocas veces por segundo basta
      let lastSent = 0
      let lastStep = -1
      const url = await runCancellable(() => exportModpack(params, (message, current, total, detail) => {
        const now = Date.now()
        if (Math.floor(current) === lastStep && detail?.file && now - lastSent < 120) return
        lastSent = now
        lastStep = Math.floor(current)
        op.progress(message, current, total, detail)
        if (!e.sender.isDestroyed()) e.sender.send('modpacks:export-progress', { message, current, total, detail })
      }), op.id)
      await savePublishedModpack({
        id: `${params.repoName}-${params.version}-${Date.now()}`,
        name: params.name,
        version: params.version,
        minecraft: params.minecraft,
        modloader: params.modloader,
        url,
        publishedAt: Date.now(),
        accessKey: params.accessKey || undefined,
        instanceId: params.instanceId
      })
      op.done(`Publicada la v${params.version}`)
      return url
    } catch (err) {
      if (err instanceof CancelError) { op.done('Exportación cancelada'); throw new Error('EXPORT_CANCELLED') }
      op.error(describeError(err, 'Error al exportar'))
      throw err
    }
  })

  // ── .fpack ────────────────────────────────────────────────────────────────────

  ipcMain.handle('fpack:read-manifest', async (_e, original: string) => {
    const fpackPath = await readableFpack(original)
    const urlFormat = await readFpackUrlFormat(fpackPath)
    if (urlFormat) return fetchManifest(urlFormat.manifestUrl, urlFormat.accessKey)
    return readFpackManifest(fpackPath)
  })

  ipcMain.handle('fpack:import', async (e, original: string, instanceName: string, accountId?: string) => {
    const fpackPath = await readableFpack(original)
    const urlFormat = await readFpackUrlFormat(fpackPath)
    const manifest = urlFormat
      ? await fetchManifest(urlFormat.manifestUrl, urlFormat.accessKey)
      : await readFpackManifest(fpackPath)
    const tooOld = launcherTooOld(manifest)
    if (tooOld) throw new Error(tooOld)
    const account = protectedAccount(manifest, accountId)
    const problem = await checkProtectedInstall(manifest, account)
    if (problem) throw new Error(problem)
    const instance = await createInstance({
      name: instanceName || manifest.name,
      minecraft: manifest.minecraft,
      modloader: manifest.modloader,
      modloaderVersion: manifest.modloaderVersion,
      description: manifest.description,
      modpackVersion: manifest.version,
      ...(urlFormat ? { modpackUrl: urlFormat.manifestUrl, modpackKey: urlFormat.accessKey } : {}),
    })
    const op = makeOpEmitter(`Importando ${instance.name}`, 'import-fpack')
    try {
      const r = await runCancellable(async () => {
        if (urlFormat) {
          return installModpack(instance.id, manifest, (current, total, message) => {
            op.progress(message, current, total)
            e.sender.send('fpack:progress', { current, total, message })
          }, { account })
        } else {
          return importFpack(fpackPath, instance.id, (current, total, message) => {
            op.progress(message, current, total)
            e.sender.send('fpack:progress', { current, total, message })
          }, { account })
        }
      })
      op.done(undefined, r?.javaWarning)
      void announceInstance(instance.id)
      // El .fpack que trae el instalador propio de un modpack: deja su acceso directo
      await afterFpackInstalled(original, instance.id)
    } catch (err) {
      if ((err as Error).name === 'CancelError') {
        op.done('Importación cancelada')
        await deleteInstance(instance.id).catch(() => {})
      } else {
        op.error(describeError(err, 'Error al importar'))
        await deleteInstance(instance.id).catch(() => {})
        throw err
      }
    }
    return instance
  })

  ipcMain.handle('fpack:choose-path', async (_e, instanceId: string) => {
    await guard(instanceId, 'export')
    const instances = await loadInstances()
    const inst = instances.find(i => i.id === instanceId)
    const defaultName = `${inst?.name ?? 'modpack'}.fpack`
    const result = await dialog.showSaveDialog({
      title: 'Guardar como .fpack',
      defaultPath: defaultName,
      filters: [{ name: 'Modpack fport1', extensions: ['fpack'] }],
    })
    return result.canceled ? null : (result.filePath ?? null)
  })

  ipcMain.handle('fpack:save-to', async (e, instanceId: string, outputPath: string, manifestOverride?: import('../shared/types').ModpackManifest, modpackUrlOverride?: string, accessKeyOverride?: string) => {
    await guard(instanceId, 'export')
    const fileName = path.basename(outputPath)
    const op = makeOpEmitter(`Guardando ${fileName}`, 'save-fpack')
    try {
      await saveFpackLocally(instanceId, outputPath, (message, current, total) => {
        op.progress(message, current, total)
        e.sender.send('fpack:save-progress', { message, current, total })
      }, manifestOverride, modpackUrlOverride, accessKeyOverride)
      op.done(outputPath)
    } catch (err) {
      op.error(describeError(err, 'Error al guardar'))
      throw err
    }
  })

  ipcMain.handle('fpack:browse', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Seleccionar archivo .fpack',
      filters: [{ name: 'Modpack (.fpack)', extensions: ['fpack'] }],
      properties: ['openFile']
    })
    return canceled || filePaths.length === 0 ? null : filePaths[0]
  })

  ipcMain.handle('qr:save-image', async (_e, dataUrl: string, suggestedName: string) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Guardar QR como imagen',
      defaultPath: path.join(app.getPath('downloads'), suggestedName),
      filters: [{ name: 'Imagen PNG', extensions: ['png'] }]
    })
    if (canceled || !filePath) return null
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '')
    await fs.promises.writeFile(filePath, Buffer.from(base64, 'base64'))
    return filePath
  })

  // ── Modrinth ─────────────────────────────────────────────────────────────────

  ipcMain.handle('modrinth:search', (_e, query, mcVersion, loader, categories, environment, projectType, limit, offset, index) =>
    searchMods(query, mcVersion, loader, categories, environment, projectType, limit, offset, index)
  )
  ipcMain.handle('modrinth:get-versions', (_e, projectId: string, mcVersion: string, loader: string, channel: 'all' | 'stable' = 'all') =>
    getModVersions(projectId, mcVersion, loader, channel)
  )
  ipcMain.handle('modrinth:install-mod', async (_e, instanceId: string, fileUrl: string, filename: string, subFolder?: string) => {
    await guard(instanceId, !subFolder || subFolder === 'mods' ? 'mods' : subFolder.startsWith('saves/') ? 'files' : 'packs')
    return installModFromUrl(instanceId, fileUrl, filename, subFolder)
  })
  ipcMain.handle('modrinth:get-categories', (_e, projectType?: string) => getModrinthCategories(projectType ?? 'mod'))
  ipcMain.handle('modrinth:get-installed-ids', (_e, instanceId: string, subFolder?: string, extensions?: string[]) =>
    getInstalledProjectIds(instanceId, subFolder, extensions)
  )
  ipcMain.handle('modrinth:get-installed-icons', (_e, instanceId: string, subFolder?: string, extensions?: string[]) =>
    getInstalledProjectIcons(instanceId, subFolder, extensions)
  )
  ipcMain.handle('modrinth:get-project', (_e, projectId: string) => getProject(projectId))
  ipcMain.handle('modrinth:get-members', (_e, projectId: string) => getProjectMembers(projectId))
  ipcMain.handle('modrinth:get-projects', (_e, projectIds: string[]) => getProjects(projectIds))
  ipcMain.handle('instances:get-size', (_e, instanceId: string) => getInstanceSize(instanceId))
  ipcMain.handle('modrinth:get-project-version', (_e, projectId: string, mcVersion: string, loader: string, channel: 'all' | 'stable' = 'all') =>
    getProjectVersionForInstall(projectId, mcVersion, loader, channel)
  )
  ipcMain.handle('modrinth:get-installed-mods-meta', (_e, instanceId: string, mcVersion: string, loader: string, subFolder?: string, extensions?: string[], force?: boolean) =>
    getInstalledModsMeta(instanceId, mcVersion, loader, subFolder, extensions, force)
  )

  ipcMain.handle('modrinth:install-mrpack', async (_e, instanceId: string, mrpackUrl: string) => {
    const op = makeOpEmitter('Instalando desde Modrinth', 'install-mrpack')
    try {
      const meta = await runCancellable(() => installMrpackFiles(instanceId, mrpackUrl, (current, total, message, detail) => op.progress(message, current, total, detail)))
      op.done('¡Modpack instalado!')
      return meta
    } catch (e) {
      if (e instanceof CancelError) { op.done(); return }
      op.error(describeError(e, 'Error'))
      throw e
    }
  })

  ipcMain.handle('modpacks:get-published', () => getPublishedModpacks())
  ipcMain.handle('modpacks:delete-published', (_e, id: string) => deletePublishedModpack(id))

  ipcMain.handle('modpacks:check-update', async (_e, instanceId: string, manifestUrl: string) => {
    const instances = await loadInstances()
    const instance = instances.find((i) => i.id === instanceId)
    const manifest = await fetchManifest(manifestUrl, instance?.modpackKey)
    if (!instance) return { hasUpdate: false, manifest }

    const hasUpdate =
      !instance.modpackVersion ||
      compareVersions(manifest.version, instance.modpackVersion) > 0

    return { hasUpdate, manifest, currentVersion: instance.modpackVersion }
  })

  // ── Settings ────────────────────────────────────────────────────────────────

  ipcMain.handle('settings:get', () => settingsStore.getAll())

  ipcMain.handle('settings:set', (_e, data: Partial<Settings>) => {
    settingsStore.setAll(data)
    if (typeof data.launchAtStartup === 'boolean') {
      app.setLoginItemSettings({ openAtLogin: data.launchAtStartup })
    }
    if (typeof data.telemetry === 'boolean') setTelemetryEnabled(data.telemetry)
    if (typeof data.aiLearning === 'boolean') setAiLearningEnabled(data.aiLearning)
    if (typeof data.devTools === 'boolean') {
      // Se aplica al momento en todas las ventanas
      for (const w of BrowserWindow.getAllWindows()) {
        if (data.devTools) w.webContents.openDevTools({ mode: 'detach' })
        else w.webContents.closeDevTools()
      }
    }
  })

  // ── AI analysis ─────────────────────────────────────────────────────────────

  registerAiChat(() => settingsStore.getAll())

  // ── Java ────────────────────────────────────────────────────────────────────

  ipcMain.handle('java:check', (_e, mcVersion: string) => checkJavaStatus(mcVersion))

  ipcMain.handle('java:ensure', async (_e, mcVersion: string) => {
    const op = makeOpEmitter(`Instalando Java para MC ${mcVersion}`, 'install-java')
    try {
      const result = await runCancellable(() => ensureJava(mcVersion, (current, total, msg) => op.progress(msg, current, total)))
      op.done()
      return result
    } catch (e) {
      if (e instanceof CancelError) { op.done(); return null }
      op.error(describeError(e, 'Error'))
      throw e
    }
  })

  // ── Player skin ─────────────────────────────────────────────────────────────

  ipcMain.handle('skin:get-head', async (_e, uuid: string) => {
    const axios = (await import('axios')).default
    const { nativeImage } = await import('electron')
    const uuidClean = uuid.replace(/-/g, '')

    // Try Mojang session server first — authoritative, always up-to-date skin
    try {
      const profileRes = await axios.get(
        `https://sessionserver.mojang.com/session/minecraft/profile/${uuidClean}`,
        { timeout: 6_000 }
      )
      const props = profileRes.data?.properties as Array<{ name: string; value: string }> | undefined
      const texturesProp = props?.find(p => p.name === 'textures')
      if (texturesProp) {
        const textures = JSON.parse(Buffer.from(texturesProp.value, 'base64').toString())
        const skinUrl: string | undefined = textures.textures?.SKIN?.url
        if (skinUrl) {
          const skinRes = await axios.get<Buffer>(skinUrl, { responseType: 'arraybuffer', timeout: 6_000 })
          const img = nativeImage.createFromBuffer(Buffer.from(skinRes.data))
          const { width } = img.getSize()
          const scale = width / 64  // standard skin is 64 wide
          // Face base layer: x=8, y=8, w=8, h=8 (scaled)
          // Return raw 8×8 face — CSS image-rendering:pixelated handles upscaling without blur
          const face = img.crop({ x: Math.round(8 * scale), y: Math.round(8 * scale), width: Math.round(8 * scale), height: Math.round(8 * scale) })
          return face.toDataURL()
        }
      }
    } catch { /* fall through to CDN fallbacks */ }

    // CDN fallbacks
    const cdnUrls = [
      `https://crafatar.com/avatars/${uuidClean}?size=64&overlay`,
      `https://mc-heads.net/avatar/${uuidClean}/64`,
      `https://minotar.net/avatar/${uuidClean}/64`,
    ]
    for (const url of cdnUrls) {
      try {
        const res = await axios.get<Buffer>(url, {
          responseType: 'arraybuffer',
          timeout: 6_000,
          headers: { 'User-Agent': 'ModpackLauncher/1.0' }
        })
        if (res.status === 200 && res.data?.byteLength > 100) {
          return `data:image/png;base64,${Buffer.from(res.data).toString('base64')}`
        }
      } catch { /* try next */ }
    }
    return null
  })

  ipcMain.handle('skin:get-profile-capes', async (_e, accessToken: string) => {
    try {
      const axios = (await import('axios')).default
      const res = await axios.get('https://api.minecraftservices.com/minecraft/profile', {
        headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': 'ModpackLauncher/1.0' },
        timeout: 10_000
      })
      const capes = (res.data.capes ?? []) as { id: string; state: string; url: string; alias: string }[]
      const results = await Promise.all(capes.map(async cape => {
        try {
          const img = await axios.get<Buffer>(cape.url, { responseType: 'arraybuffer', timeout: 8_000 })
          return { ...cape, texture: `data:image/png;base64,${Buffer.from(img.data).toString('base64')}` }
        } catch { return { ...cape, texture: null } }
      }))
      return results
    } catch { return [] }
  })

  ipcMain.handle('skin:equip-cape', async (_e, accessToken: string, capeId: string) => {
    const axios = (await import('axios')).default
    await axios.put(
      'https://api.minecraftservices.com/minecraft/profile/capes/active',
      { capeId },
      { headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', 'User-Agent': 'ModpackLauncher/1.0' }, timeout: 10_000 }
    )
  })

  ipcMain.handle('skin:remove-cape', async (_e, accessToken: string) => {
    const axios = (await import('axios')).default
    await axios.delete(
      'https://api.minecraftservices.com/minecraft/profile/capes/active',
      { headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': 'ModpackLauncher/1.0' }, timeout: 10_000 }
    )
  })

  ipcMain.handle('skin:get-texture', async (_e, uuid: string) => {
    try {
      const axios = (await import('axios')).default
      const profile = await axios.get(
        `https://sessionserver.mojang.com/session/minecraft/profile/${uuid}`,
        { timeout: 10_000, headers: { 'User-Agent': 'ModpackLauncher/1.0' } }
      )
      const prop = (profile.data.properties as { name: string; value: string }[])
        .find(p => p.name === 'textures')
      if (!prop) return null
      const textures = JSON.parse(Buffer.from(prop.value, 'base64').toString('utf-8'))
      const skinUrl = textures?.textures?.SKIN?.url
      const capeUrl = textures?.textures?.CAPE?.url ?? null
      const model = textures?.textures?.SKIN?.metadata?.model === 'slim' ? 'slim' : 'classic'
      if (!skinUrl) return null

      const fetchB64 = async (url: string) => {
        const r = await axios.get<Buffer>(url, { responseType: 'arraybuffer', timeout: 10_000, headers: { 'User-Agent': 'ModpackLauncher/1.0' } })
        return `data:image/png;base64,${Buffer.from(r.data).toString('base64')}`
      }

      const [skin, cape] = await Promise.all([
        fetchB64(skinUrl),
        capeUrl ? fetchB64(capeUrl).catch(() => null) : Promise.resolve(null)
      ])
      return { skin, cape, model }
    } catch {
      return null
    }
  })

  // ── Skin library + browser ──────────────────────────────────────────────────

  const skinLibraryPath = () => path.join(app.getPath('userData'), 'skins-library.json')
  function readLibrary(): any[] {
    try { return JSON.parse(fs.readFileSync(skinLibraryPath(), 'utf-8')) } catch { return [] }
  }

  ipcMain.handle('skins:list-library', () => readLibrary())

  ipcMain.handle('skins:save-to-library', (_e, entry: { name: string; model: 'classic' | 'slim'; data: string }) => {
    const lib = readLibrary()
    const newEntry = { id: uuidv4(), name: entry.name, model: entry.model, data: entry.data, addedAt: new Date().toISOString() }
    lib.push(newEntry)
    fs.writeFileSync(skinLibraryPath(), JSON.stringify(lib, null, 2))
    return newEntry
  })

  ipcMain.handle('skins:update-library', (_e, entry: { id: string; name: string; model: 'classic' | 'slim'; data?: string }) => {
    const lib = readLibrary()
    const index = lib.findIndex((e: any) => e.id === entry.id)
    if (index === -1) throw new Error('Skin not found')
    const updated = {
      ...lib[index],
      name: entry.name,
      model: entry.model,
      ...(entry.data ? { data: entry.data } : {})
    }
    lib[index] = updated
    fs.writeFileSync(skinLibraryPath(), JSON.stringify(lib, null, 2))
    return updated
  })

  ipcMain.handle('skins:delete-from-library', (_e, id: string) => {
    const lib = readLibrary().filter((e: any) => e.id !== id)
    fs.writeFileSync(skinLibraryPath(), JSON.stringify(lib, null, 2))
  })

  ipcMain.handle('skins:pick-file', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Seleccionar skin PNG',
      filters: [{ name: 'PNG', extensions: ['png'] }],
      properties: ['openFile']
    })
    if (canceled || !filePaths[0]) return null
    const data = fs.readFileSync(filePaths[0])
    return `data:image/png;base64,${data.toString('base64')}`
  })

  ipcMain.handle('skins:apply', async (_e, accountId: string, skinBase64: string, model: 'classic' | 'slim') => {
    const { accounts } = accountsStore.getAll()
    let account = accounts.find(a => a.id === accountId)
    if (!account || account.type !== 'microsoft') throw new Error('Cuenta Microsoft no encontrada')

    account = await freshAccount(account)

    const base64Data = skinBase64.replace(/^data:image\/png;base64,/, '')
    const skinBuffer = Buffer.from(base64Data, 'base64')
    const form = new FormData()
    form.append('variant', model)
    form.append('file', skinBuffer, { filename: 'skin.png', contentType: 'image/png' })
    await axios.post('https://api.minecraftservices.com/minecraft/profile/skins', form, {
      headers: { Authorization: `Bearer ${account.accessToken}`, ...form.getHeaders() }
    })
  })

  // Popular skin creators — used when no search query (usernames verified via NameMC)
  const POPULAR_PLAYERS = [
    // Devs de Minecraft
    'Notch', 'jeb_', 'Dinnerbone', 'Grumm',
    // Anglosajones
    'Dream', 'Technoblade', 'Ph1LzA', 'TommyInnit', 'GeorgeNotFound', 'Sapnap',
    // España
    'VegettaGaymer', 'Willyrex', 'SrAuronPlay', 'ElRichMC', 'Mikecrack',
    'alexby11', 'iRoier', 'sTaXxCraft', 'LuzuVlogs', 'Crisgreen',
    'Conterstine', 'Shadoune777', 'elrubius', 'iLuh',
    // Latinoamérica
    'WestCOL', 'Quackity', 'KillerCreeper_55', 'Bobicraft', 'Spreen',
    'ElJuaniquilador', 'Farfadox', 'dedreviil', 'EvilAFM',
    // Siempre último
    'Devora60',
  ]

  const MINECRAFT_DEFAULT_SKINS = [
    { name: 'Steve',   model: 'classic' as const, file: 'steve'   },
    { name: 'Alex',    model: 'slim'    as const, file: 'alex'    },
    { name: 'Ari',     model: 'slim'    as const, file: 'ari'     },
    { name: 'Efe',     model: 'classic' as const, file: 'efe'     },
    { name: 'Kai',     model: 'slim'    as const, file: 'kai'     },
    { name: 'Makena',  model: 'slim'    as const, file: 'makena'  },
    { name: 'Noor',    model: 'slim'    as const, file: 'noor'    },
    { name: 'Sunny',   model: 'classic' as const, file: 'sunny'   },
    { name: 'Zuri',    model: 'classic' as const, file: 'zuri'    },
  ]

  ipcMain.handle('skins:get-defaults', async () => {
    const axios = (await import('axios')).default
    const results = await Promise.allSettled(MINECRAFT_DEFAULT_SKINS.map(async skin => {
      const res = await axios.get<Buffer>(
        `https://assets.mojang.com/SkinTemplates/${skin.file}.png`,
        { responseType: 'arraybuffer', timeout: 10_000, headers: { 'User-Agent': 'ModpackLauncher/1.0' } }
      )
      return { ...skin, data: `data:image/png;base64,${Buffer.from(res.data).toString('base64')}` }
    }))
    return results.filter(r => r.status === 'fulfilled').map((r: any) => r.value)
  })

  ipcMain.handle('skins:search-skindex', async (_e, query: string) => {
    const axios = (await import('axios')).default

    const fetchPlayer = async (name: string) => {
      const profRes = await axios.get(
        `https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(name)}`,
        { timeout: 8_000, headers: { 'User-Agent': 'ModpackLauncher/1.0' } }
      )
      const { id: uuid, name: realName } = profRes.data
      const fullRes = await axios.get(
        `https://sessionserver.mojang.com/session/minecraft/profile/${uuid}`,
        { timeout: 8_000, headers: { 'User-Agent': 'ModpackLauncher/1.0' } }
      )
      const prop = (fullRes.data.properties as any[]).find((p: any) => p.name === 'textures')
      const textures = JSON.parse(Buffer.from(prop.value, 'base64').toString('utf-8'))
      const skinUrl = textures.textures?.SKIN?.url
      if (!skinUrl) throw new Error('no skin')
      const [imgRes, avatarRes] = await Promise.all([
        axios.get<Buffer>(skinUrl, {
          responseType: 'arraybuffer', timeout: 8_000,
          headers: { 'User-Agent': 'ModpackLauncher/1.0' }
        }),
        axios.get<Buffer>(`https://crafatar.com/avatars/${uuid}?size=96&overlay`, {
          responseType: 'arraybuffer', timeout: 8_000,
          headers: { 'User-Agent': 'ModpackLauncher/1.0' }
        }).catch(() => null)
      ])
      return {
        id: uuid,
        name: realName as string,
        renderUrl: avatarRes ? `data:image/png;base64,${Buffer.from(avatarRes.data).toString('base64')}` : '',
        textureData: `data:image/png;base64,${Buffer.from(imgRes.data).toString('base64')}`
      }
    }

    if (query.trim()) {
      const result = await fetchPlayer(query.trim())
      return [result]
    }

    // Popular players (best-effort, ignore individual failures)
    const results = await Promise.allSettled(POPULAR_PLAYERS.map(fetchPlayer))
    const skins = results.filter(r => r.status === 'fulfilled').map((r: any) => r.value)
    if (skins.length === 0) throw new Error('No se pudieron cargar los jugadores populares')
    return skins
  })

  ipcMain.handle('skins:fetch-skin-png', async (_e, skinId: string, renderUrl?: string) => {
    const axios = (await import('axios')).default
    // Try Nova Skin texture first
    const urls = [
      `https://minecraft.novaskin.me/skin/texture/${skinId}`,
      renderUrl,
      `https://www.minecraftskins.com/skin/download/${skinId}/`,
    ].filter(Boolean) as string[]
    for (const url of urls) {
      try {
        const res = await axios.get<Buffer>(url, {
          responseType: 'arraybuffer', timeout: 10_000,
          headers: { 'User-Agent': 'Mozilla/5.0' }
        })
        if (res.data.byteLength > 100)
          return `data:image/png;base64,${Buffer.from(res.data).toString('base64')}`
      } catch { /* try next */ }
    }
    throw new Error('No se pudo descargar la skin')
  })

  // ── Announcements ───────────────────────────────────────────────────────────

  // En el repositorio público de descargas: el del código puede ser privado
  const ANNOUNCEMENTS_URL = 'https://raw.githubusercontent.com/Fport1/modpacklauncher-updates/main/announcements.json'
  let announcementsCache: { data: any; fetchedAt: number } | null = null
  const visibilityPath = path.join(app.getPath('userData'), 'announcement-visibility.json')

  function readVisibility(): Record<string, boolean> {
    try { return JSON.parse(fs.readFileSync(visibilityPath, 'utf-8')) } catch { return {} }
  }

  ipcMain.handle('announcements:fetch', async () => {
    if (announcementsCache && Date.now() - announcementsCache.fetchedAt < 30 * 60 * 1000) {
      return applyVisibility(announcementsCache.data)
    }
    try {
      const axios = (await import('axios')).default
      const res = await axios.get(ANNOUNCEMENTS_URL, { timeout: 8_000, headers: { 'User-Agent': 'ModpackLauncher/1.0' } })
      announcementsCache = { data: res.data.announcements ?? [], fetchedAt: Date.now() }
      return applyVisibility(announcementsCache.data)
    } catch {
      return applyVisibility(announcementsCache?.data ?? [])
    }
  })

  function applyVisibility(data: any[]): any[] {
    const overrides = readVisibility()
    return data.map(a => Object.prototype.hasOwnProperty.call(overrides, a.id) ? { ...a, active: overrides[a.id] } : a)
  }

  ipcMain.handle('admin:set-visibility', (_e, id: string, active: boolean) => {
    const overrides = readVisibility()
    overrides[id] = active
    fs.writeFileSync(visibilityPath, JSON.stringify(overrides, null, 2))
    announcementsCache = null
  })

  ipcMain.handle('admin:publish-announcements', async (_e, announcements: any[]) => {
    const settings = settingsStore.getAll()
    const token = settings.githubToken
    if (!token) throw new Error('No hay token de GitHub configurado en Ajustes')
    const axiosLib = (await import('axios')).default
    const headers = { Authorization: `Bearer ${token}`, 'User-Agent': 'ModpackLauncher/1.0', Accept: 'application/vnd.github+json' }
    const apiUrl = 'https://api.github.com/repos/Fport1/modpacklauncher-updates/contents/announcements.json'
    const getRes = await axiosLib.get(apiUrl, { headers })
    const sha: string = getRes.data.sha
    const content = Buffer.from(JSON.stringify({ announcements }, null, 2) + '\n').toString('base64')
    await axiosLib.put(apiUrl, { message: 'chore: update announcements', content, sha }, { headers })
    // Sync local visibility overrides with published active flags
    const overrides = readVisibility()
    announcements.forEach(a => { overrides[a.id] = a.active !== false })
    fs.writeFileSync(visibilityPath, JSON.stringify(overrides, null, 2))
    announcementsCache = null
  })

  // ── Status ──────────────────────────────────────────────────────────────────

  ipcMain.handle('status:check', async () => {
    const axios = (await import('axios')).default
    const checks = [
      { id: 'minecraft.net',    name: 'Minecraft.net',           url: 'https://minecraft.net' },
      { id: 'xbox',             name: 'Autenticación Xbox Live', url: 'https://account.xbox.com/' },
      { id: 'api',              name: 'API de Mojang',           url: 'https://api.mojang.com/' },
      { id: 'session',          name: 'Sesiones de juego',       url: 'https://sessionserver.mojang.com/' },
      { id: 'textures',         name: 'Texturas y Skins',        url: 'https://textures.minecraft.net/' },
      { id: 'libraries',        name: 'Librerías del juego',     url: 'https://libraries.minecraft.net/' },
      { id: 'launchermeta',     name: 'Metadatos de versiones',  url: 'https://launchermeta.mojang.com/' },
    ]
    const results = await Promise.allSettled(checks.map(async (check) => {
      const start = Date.now()
      try {
        await axios.get(check.url, {
          timeout: 8_000,
          headers: { 'User-Agent': 'ModpackLauncher/1.0' },
          validateStatus: () => true,
        })
        return { ...check, status: 'up' as const, latency: Date.now() - start }
      } catch {
        return { ...check, status: 'down' as const, latency: Date.now() - start }
      }
    }))
    return results.map((r, i) =>
      r.status === 'fulfilled' ? r.value : { ...checks[i], status: 'down' as const, latency: 0 }
    )
  })

  ipcMain.handle('status:check-server', async (_e, host: string, port: number) => {
    const net = await import('net')
    // Try DNS SRV lookup first (_minecraft._tcp.host) so hostnames like hypixel.net work
    let resolvedHost = host
    let resolvedPort = port
    try {
      const dns = await import('dns/promises')
      const records = await dns.resolveSrv(`_minecraft._tcp.${host}`)
      if (records.length > 0) {
        resolvedHost = records[0].name
        resolvedPort = records[0].port
      }
    } catch { /* no SRV record — use host:port as-is */ }

    return new Promise<{ online: boolean; latency: number; players?: { online: number; max: number }; version?: string }>((resolve) => {
      const start = Date.now()
      const socket = new net.Socket()
      socket.setTimeout(5000)
      socket.connect(resolvedPort, resolvedHost, () => {
        const latency = Date.now() - start
        // Send MC handshake + status request to get player counts
        const host_buf = Buffer.from(host, 'utf8')
        const handshake = Buffer.alloc(host_buf.length + 9)
        let off = 0
        handshake[off++] = host_buf.length + 7  // packet length approx
        handshake[off++] = 0x00                 // packet id: handshake
        handshake[off++] = 0x6e                 // protocol version (varint, 110=1.9)
        handshake[off++] = host_buf.length
        host_buf.copy(handshake, off); off += host_buf.length
        handshake.writeUInt16BE(port, off); off += 2
        handshake[off++] = 0x01                 // next state: status
        const statusReq = Buffer.from([0x01, 0x00])
        const chunks: Buffer[] = []
        socket.write(Buffer.concat([handshake.slice(0, off), statusReq]))
        socket.on('data', chunk => { chunks.push(chunk) })
        socket.on('end', () => {
          socket.destroy()
          try {
            const raw = Buffer.concat(chunks).toString('utf8')
            const jsonStart = raw.indexOf('{')
            if (jsonStart !== -1) {
              const parsed = JSON.parse(raw.slice(jsonStart, raw.lastIndexOf('}') + 1))
              resolve({ online: true, latency, players: parsed?.players, version: parsed?.version?.name })
              return
            }
          } catch { /* fall through */ }
          resolve({ online: true, latency })
        })
        setTimeout(() => { socket.destroy(); resolve({ online: true, latency }) }, 1500)
      })
      socket.on('timeout', () => { socket.destroy(); resolve({ online: false, latency: 0 }) })
      socket.on('error', () => { socket.destroy(); resolve({ online: false, latency: 0 }) })
    })
  })

  // ── System ──────────────────────────────────────────────────────────────────

  ipcMain.handle('system:get-ram', () => Math.floor(os.totalmem() / 1024 / 1024))

  ipcMain.handle('system:get-display-hz', async () => {
    const { screen } = await import('electron')
    return screen.getPrimaryDisplay().displayFrequency
  })

  ipcMain.handle('system:get-displays', async () => {
    const { screen } = await import('electron')
    return screen.getAllDisplays().map(d => ({
      id: d.id,
      label: d.label || `Pantalla ${d.id}`,
      bounds: d.bounds,
      isPrimary: d.id === screen.getPrimaryDisplay().id
    }))
  })

  ipcMain.handle('instances:install-jar', async (_e, instanceId: string, sourcePath: string) => {
    await guard(instanceId, 'mods')
    const gameDir = await getInstanceGameDir(instanceId)
    const modsDir = path.join(gameDir, 'mods')
    await fs.promises.mkdir(modsDir, { recursive: true })
    const filename = path.basename(sourcePath)
    const dest = path.join(modsDir, filename)
    await fs.promises.copyFile(sourcePath, dest)
    return filename
  })

  ipcMain.handle('instances:backup-world', async (_e, instanceId: string, worldName: string) => {
    const AdmZip = (await import('adm-zip')).default
    const gameDir = await getInstanceGameDir(instanceId)
    const worldDir = safeJoin(path.join(gameDir, 'saves'), worldName)
    const backupsDir = path.join(gameDir, 'backups')
    await fs.promises.mkdir(backupsDir, { recursive: true })
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const filename = `${worldName}_${timestamp}.zip`
    const dest = path.join(backupsDir, filename)
    // Con Rust el mundo se lee por partes (los de varios GB ya no llenan la memoria) y las
    // regiones, que ya van comprimidas, se guardan tal cual
    const { nativeAvailable, nativeZipCreate } = await import('./native')
    if (nativeAvailable()) {
      try {
        await nativeZipCreate(dest, { dirs: [{ dir: worldDir, prefix: worldName }], store: WORLD_STORED_EXT, level: 1, exclude: ['fport1-backups'] })
        return filename
      } catch (e) {
        console.warn('[backup] Con Rust falló, se hace en JavaScript:', (e as Error).message)
      }
    }
    const zip = new AdmZip()
    zip.addLocalFolder(worldDir, worldName)
    await new Promise<void>((resolve, reject) =>
      zip.writeZipPromise(dest).then(() => resolve()).catch(reject)
    )
    return filename
  })

  ipcMain.handle('instances:list-backups', async (_e, instanceId: string) => {
    const gameDir = await getInstanceGameDir(instanceId)
    const backupsDir = path.join(gameDir, 'backups')
    try {
      const entries = await fs.promises.readdir(backupsDir, { withFileTypes: true })
      const files = entries
        .filter(e => e.isFile() && e.name.endsWith('.zip'))
        .map(e => {
          const stat = fs.statSync(path.join(backupsDir, e.name))
          return { filename: e.name, size: stat.size, date: stat.mtimeMs }
        })
        .sort((a, b) => b.date - a.date)
      return files
    } catch { return [] }
  })

  ipcMain.handle('instances:delete-backup', async (_e, instanceId: string, filename: string) => {
    const gameDir = await getInstanceGameDir(instanceId)
    const target = path.join(gameDir, 'backups', path.basename(filename))
    await fs.promises.unlink(target)
  })

  // ── Mod source tracking ─────────────────────────────────────────────────────

  function normFilename(fn: string) {
    return fn.endsWith('.disabled') ? fn.slice(0, -'.disabled'.length) : fn
  }

  async function readModSources(gameDir: string): Promise<Record<string, { source: 'curseforge' | 'modrinth'; projectId?: number | string; fileId?: number | string }>> {
    try { return JSON.parse(await fs.promises.readFile(path.join(gameDir, 'mod-sources.json'), 'utf-8')) } catch { return {} }
  }

  async function writeModSource(gameDir: string, filename: string, info: { source: 'curseforge' | 'modrinth'; projectId?: number | string; fileId?: number | string }) {
    const filePath = path.join(gameDir, 'mod-sources.json')
    const sources = await readModSources(gameDir)
    sources[normFilename(filename)] = info
    await fs.promises.writeFile(filePath, JSON.stringify(sources, null, 2))
  }

  // ── CurseForge ──────────────────────────────────────────────────────────────


  /**
   * Enlace de descarga de un archivo de CurseForge. Si el autor desactivó la
   * distribución fuera de su web, la API responde sin enlace (o con 403): se
   * devuelve null para avisar en vez de fallar con un error críptico.
   */
  async function cfDownloadUrl(modId: number, fileId: number): Promise<string | null> {
    try {
      const r = await cfFetch(`/v1/mods/${modId}/files/${fileId}/download-url`)
      return typeof r?.data === 'string' && r.data ? r.data : null
    } catch (e) {
      if ((e as { response?: { status?: number } }).response?.status === 403) return null
      throw e
    }
  }

  ipcMain.handle('curseforge:get-mods', async (_e, modIds: number[]) => {
    if (!modIds.length) return []
    return (await cfPost<{ data?: unknown[] }>('/v1/mods', { modIds })).data ?? []
  })
  ipcMain.handle('curseforge:file-changelog', async (_e, modId: number, fileId: number) => {
    try { return (await cfFetch(`/v1/mods/${modId}/files/${fileId}/changelog`)).data as string } catch { return '' }
  })
  ipcMain.handle('curseforge:file-url', (_e, modId: number, fileId: number) => cfDownloadUrl(modId, fileId))

  // Buscadores de plugins sin cabeceras CORS: se consultan desde aquí
  ipcMain.handle('content:get-json', async (_e, url: string) => {
    if (!/^https:\/\/(hangar\.papermc\.io\/api\/v1\/|api\.spiget\.org\/v2\/|api\.github\.com\/repos\/Fport1\/)/.test(url)) throw new Error('Origen no permitido')
    const res = await axios.get(url, { timeout: 20_000, headers: { 'User-Agent': 'ModpackLauncher/1.9 (contact@fport1.dev)' } })
    return res.data
  })

  ipcMain.handle('curseforge:search', async (_e, { query, gameVersion, classId, sortField, offset, modLoaderType, categoryId }: {
    query: string; gameVersion?: string; classId: number; sortField?: number; offset?: number; modLoaderType?: number; categoryId?: number
  }) => {
    const params = new URLSearchParams({
      gameId: '432',
      searchFilter: query,
      classId: String(classId),
      pageSize: '20',
      index: String(offset ?? 0),
      sortField: String(sortField ?? 6),
      sortOrder: 'desc',
    })
    if (gameVersion) params.set('gameVersion', gameVersion)
    if (modLoaderType !== undefined) params.set('modLoaderType', String(modLoaderType))
    if (categoryId !== undefined) params.set('categoryId', String(categoryId))
    return cfFetch(`/v1/mods/search?${params}`)
  })

  ipcMain.handle('curseforge:get-mod', async (_e, modId: number) =>
    cfFetch(`/v1/mods/${modId}`)
  )

  ipcMain.handle('curseforge:get-mod-description', async (_e, modId: number) =>
    cfFetch(`/v1/mods/${modId}/description`)
  )

  ipcMain.handle('curseforge:get-files', async (_e, modId: number, gameVersion: string | undefined, modLoaderType: number | undefined) => {
    const params = new URLSearchParams({ pageSize: '50' })
    if (gameVersion) params.set('gameVersion', gameVersion)
    if (modLoaderType !== undefined) params.set('modLoaderType', String(modLoaderType))
    return cfFetch(`/v1/mods/${modId}/files?${params}`)
  })

  ipcMain.handle('curseforge:get-categories', async (_e, classId: number) =>
    cfFetch(`/v1/categories?gameId=432&classId=${classId}`)
  )

  ipcMain.handle('curseforge:install-modpack', async (e, instanceId: string, modId: number, fileId: number) => {
    const op = makeOpEmitter('Instalando desde CurseForge', 'install-curseforge')
    const tmpDir = path.join(os.tmpdir(), `cf-modpack-${Date.now()}`)
    try {
      const downloadUrl = await cfDownloadUrl(modId, fileId)
      if (!downloadUrl) throw new Error('El autor de este modpack no permite descargarlo fuera de CurseForge. Descárgalo desde su web.')
      await fs.promises.mkdir(tmpDir, { recursive: true })
      const zipPath = path.join(tmpDir, 'modpack.zip')

      op.progress('Descargando modpack de CurseForge...', 0, 1)
      const zipRes = await axios.get(downloadUrl, {
        responseType: 'arraybuffer',
        onDownloadProgress: (p) => {
          if (p.total) op.progress('Descargando modpack...', p.loaded, p.total)
        }
      })
      await fs.promises.writeFile(zipPath, Buffer.from(zipRes.data as ArrayBuffer))

      op.progress('Extrayendo modpack...', 0, 1)
      const AdmZip = (await import('adm-zip')).default
      const zip = new AdmZip(zipPath)
      zip.extractAllTo(tmpDir, true)

      const manifest = JSON.parse(await fs.promises.readFile(path.join(tmpDir, 'manifest.json'), 'utf-8'))
      // La instancia se crea antes de saber qué pide el modpack: se ajusta aquí
      // a su versión de Minecraft y su loader («neoforge-21.1.77», «fabric-0.16.5»…)
      {
        const loaderId: string = (manifest.minecraft?.modLoaders ?? []).find((l: { primary?: boolean }) => l.primary)?.id ?? manifest.minecraft?.modLoaders?.[0]?.id ?? ''
        const m = /^(forge|neoforge|fabric|quilt)-(.+)$/i.exec(loaderId)
        const inst = (await loadInstances()).find((i) => i.id === instanceId)
        if (inst) {
          await updateInstance({
            ...inst,
            minecraft: manifest.minecraft?.version || inst.minecraft,
            modloader: (m ? m[1].toLowerCase() : inst.modloader) as Instance['modloader'],
            modloaderVersion: m ? m[2] : inst.modloaderVersion
          })
        }
      }
      const gameDir = await getInstanceGameDir(instanceId)
      const modsDir = path.join(gameDir, 'mods')
      await fs.promises.mkdir(modsDir, { recursive: true })
      const requiredFiles = ((manifest.files ?? []) as { projectID: number; fileID: number; required: boolean }[]).filter(f => f.required)
      let done = 0
      const blocked: number[] = []
      for (const file of requiredFiles) {
        try {
          const modUrl = await cfDownloadUrl(file.projectID, file.fileID)
          if (!modUrl) { blocked.push(file.projectID); done++; continue }
          const filename = path.basename(decodeURIComponent(modUrl.split('/').pop() ?? `${file.projectID}.jar`))
          const modData = await axios.get(modUrl, { responseType: 'arraybuffer' })
          await fs.promises.writeFile(safeJoin(modsDir, filename), Buffer.from(modData.data as ArrayBuffer))
        } catch { /* skip failed mods */ }
        done++
        op.progress(`Instalando mods... ${done}/${requiredFiles.length}`, done, requiredFiles.length)
      }

      const overridesDir = path.join(tmpDir, 'overrides')
      try { await fs.promises.cp(overridesDir, gameDir, { recursive: true, force: true }) } catch { /* no overrides */ }

      await fs.promises.rm(tmpDir, { recursive: true, force: true })
      op.done(blocked.length
        ? `Modpack instalado, pero faltan ${blocked.length} mods que sus autores solo dejan bajar desde CurseForge`
        : '¡Modpack de CurseForge instalado!')
      return manifest
    } catch (ex) {
      await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
      if (ex instanceof CancelError) { op.done(); return }
      op.error(describeError(ex, 'Error'))
      throw ex
    }
  })

  ipcMain.handle('curseforge:install-mod', async (_e, instanceId: string, modId: number, fileId: number, subFolder?: string) => {
    await guard(instanceId, !subFolder || subFolder === 'mods' ? 'mods' : subFolder.startsWith('saves/') ? 'files' : 'packs')
    const modUrl = await cfDownloadUrl(modId, fileId)
    if (!modUrl) throw new Error('El autor no permite descargarlo fuera de CurseForge. Descárgalo desde su web.')
    const filename = path.basename(decodeURIComponent(modUrl.split('/').pop() ?? `${modId}.jar`))
    const gameDir = await getInstanceGameDir(instanceId)
    const destDir = safeJoin(gameDir, subFolder ?? 'mods')
    await fs.promises.mkdir(destDir, { recursive: true })
    const data = await axios.get(modUrl, { responseType: 'arraybuffer' })
    await fs.promises.writeFile(safeJoin(destDir, filename), Buffer.from(data.data as ArrayBuffer))
    await writeModSource(gameDir, filename, { source: 'curseforge', projectId: modId, fileId })
    return filename
  })

  ipcMain.handle('instances:get-mod-sources', async (_e, instanceId: string) => {
    const gameDir = await getInstanceGameDir(instanceId)
    return readModSources(gameDir)
  })

  // ── Almacenamiento ──────────────────────────────────────────────────────────

  // ── Transferencia de archivos (FTP / SFTP) ───────────────────────────────

  /**
   * Progreso de transferencia a como mucho 10 avisos por segundo: basic-ftp y
   * los streams avisan por cada trozo, y un fichero grande son miles de
   * mensajes IPC que solo sirven para atascar la interfaz.
   */
  const throttledProgress = (op: ReturnType<typeof makeOpEmitter>, label: string) => {
    let last = 0
    return (done: number, total: number): void => {
      const now = Date.now()
      if (now - last < 100 && done < total) return
      last = now
      op.progress(label, done, total)
    }
  }

  ipcMain.handle('ftp:sites', () => listSites())
  ipcMain.handle('ftp:save-site', (_e, input: FtpSiteInput) => saveSite(input))
  ipcMain.handle('ftp:delete-site', (_e, id: string) => deleteSite(id))
  ipcMain.handle('ftp:connect', (_e, siteId: string, password?: string) => ftpConnect(siteId, password))
  ipcMain.handle('ftp:disconnect', () => ftpDisconnect())
  ipcMain.handle('ftp:status', () => ftpState())
  ipcMain.handle('ftp:list', (_e, dir: string) => ftpList(dir))
  ipcMain.handle('ftp:remove', (_e, target: string, isDir: boolean) => ftpRemove(target, isDir))
  ipcMain.handle('ftp:rename', (_e, from: string, to: string) => ftpRename(from, to))
  ipcMain.handle('ftp:mkdir', (_e, target: string) => ftpMkdir(target))
  ipcMain.handle('ftp:download', async (_e, remote: string, localDir: string, entry: RemoteEntry) => {
    const op = makeOpEmitter(`Descargando ${entry.name}`, 'ftp-download')
    try {
      const target = await ftpDownload(remote, localDir, entry, throttledProgress(op, entry.name))
      op.done('Descarga completa')
      return target
    } catch (err) {
      op.error(describeError(err, 'Error al descargar'))
      throw err
    }
  })
  ipcMain.handle('ftp:upload', async (_e, localPath: string, remoteDir: string) => {
    const name = path.basename(localPath)
    const op = makeOpEmitter(`Subiendo ${name}`, 'ftp-upload')
    try {
      const target = await ftpUpload(localPath, remoteDir, throttledProgress(op, name))
      op.done('Subida completa')
      return target
    } catch (err) {
      op.error(describeError(err, 'Error al subir'))
      throw err
    }
  })
  // Transferencias archivo a archivo, varias a la vez y con cola visible (ftpTransfer.ts)
  ipcMain.handle('ftp:transfer', async (_e, kind: 'up' | 'down' | 'delete', sources: { path: string; isDir?: boolean; size?: number }[], dest: string) => {
    const { startTransfer } = await import('./ftpTransfer')
    return startTransfer(kind, sources, dest)
  })
  ipcMain.handle('ftp:local-jar-sides', async (_e, paths: string[]) => (await import('./modrinth')).identifyLocalJarSides(paths))
  ipcMain.handle('ftp:transfers', async () => (await import('./ftpTransfer')).transferJobs())
  ipcMain.handle('ftp:transfer-cancel', async (_e, id: string) => (await import('./ftpTransfer')).cancelTransfer(id))
  ipcMain.handle('ftp:transfers-clear', async () => (await import('./ftpTransfer')).clearFinishedTransfers())
  // Estudio de modelos de WinterTales: solo para la cuenta del dueño (la misma de Admin)
  {
    const studio = async (): Promise<typeof import('./modelStudio')> => {
      const m = await import('./modelStudio')
      m.setStudioOwnerCheck(() => {
        const { accounts, activeId } = accountsStore.getAll()
        const acc = accounts.find((a) => a.id === activeId) ?? accounts[0]
        return acc?.type === 'microsoft' && acc.username.toLowerCase() === 'devora60'
      })
      return m
    }
    // Registro de mods de Horizon (Explorar → Horizon)
    const hzm = () => import('./horizonMods')
    ipcMain.handle('horizon-mods:index', async (_e, force?: boolean) => (await hzm()).horizonModsIndex(force))
    ipcMain.handle('horizon-mods:installed', async (_e, instanceId: string) => (await hzm()).horizonModsInstalled(instanceId))
    ipcMain.handle('horizon-mods:install', async (_e, instanceId: string, id: string, version?: string) => (await hzm()).horizonModInstall(instanceId, id, version, () => {}))
    ipcMain.handle('horizon-mods:remove', async (_e, instanceId: string, id: string) => (await hzm()).horizonModRemove(instanceId, id))
    ipcMain.handle('horizon-mods:toggle', async (_e, instanceId: string, id: string, on: boolean) => (await hzm()).horizonModToggle(instanceId, id, on))
    ipcMain.handle('studio:layers-get', async (_e, ref: string) => (await studio()).studioLayersGet(ref))
    ipcMain.handle('studio:layers-set', async (_e, ref: string, data: unknown) => (await studio()).studioLayersSet(ref, data))
    ipcMain.handle('studio:thumb-get', async (_e, id: string, stamp: string) => (await studio()).studioThumbGet(id, stamp))
    ipcMain.handle('studio:thumb-set', async (_e, id: string, stamp: string, url: string) => (await studio()).studioThumbSet(id, stamp, url))
    ipcMain.handle('studio:project', async () => (await studio()).studioProject())
    ipcMain.handle('studio:set-project', async (_e, dir: string) => (await studio()).studioSetProject(dir))
    ipcMain.handle('studio:set-test-instance', async (_e, id: string | null) => (await studio()).studioSetTestInstance(id))
    ipcMain.handle('studio:list', async () => (await studio()).studioList())
    ipcMain.handle('studio:read-model', async (_e, id: string) => (await studio()).studioReadModel(id))
    ipcMain.handle('studio:read-vanilla-model', async (_e, ref: string) => (await studio()).studioReadVanillaModel(ref))
    ipcMain.handle('studio:read-texture', async (_e, ref: string) => (await studio()).studioReadTexture(ref))
    ipcMain.handle('studio:list-textures', async () => (await studio()).studioListTextures())
    ipcMain.handle('studio:generated-by', async (_e, refs: string[]) => (await studio()).studioGeneratedBy(refs))
    ipcMain.handle('studio:save-model', async (_e, id: string, json: string, opts?: { handEdited?: boolean }) => (await studio()).studioSaveModel(id, json, opts))
    ipcMain.handle('studio:save-texture', async (_e, ref: string, png: string, opts?: { handEdited?: boolean }) => (await studio()).studioSaveTexture(ref, png, opts))
    ipcMain.handle('studio:draft-get', async (_e, id: string) => (await studio()).studioDraftGet(id))
    ipcMain.handle('studio:draft-set', async (_e, id: string, data: unknown) => (await studio()).studioDraftSet(id, data))
    ipcMain.handle('studio:draft-clear', async (_e, id: string) => (await studio()).studioDraftClear(id))
    ipcMain.handle('studio:test-in-game', async (_e, models: string[], textures: string[]) => (await studio()).studioTestInGame(models, textures))
    ipcMain.handle('studio:pick-project', async () => {
      const r = await dialog.showOpenDialog({ title: 'Carpeta del proyecto del mod', properties: ['openDirectory'] })
      return r.canceled ? null : r.filePaths[0]
    })
  }

  // Archivos de región (.mca): lista de chunks, NBT de uno, guardar y borrar (regionEditor.ts)
  ipcMain.handle('region:open', async (_e, side: 'local' | 'remote', file: string) => (await import('./regionEditor')).regionOpen(side, file))
  ipcMain.handle('region:list', async (_e, local: string) => (await import('./regionEditor')).regionList(local))
  ipcMain.handle('region:read', async (_e, local: string, index: number) => (await import('./regionEditor')).regionRead(local, index))
  ipcMain.handle('region:write', async (_e, local: string, index: number, doc: NbtDocument, compression: number) => (await import('./regionEditor')).regionWrite(local, index, doc, compression))
  ipcMain.handle('region:delete', async (_e, local: string, indices: number[]) => (await import('./regionEditor')).regionDelete(local, indices))
  ipcMain.handle('ftp:local-list', (_e, dir: string) => localList(dir))
  ipcMain.handle('ftp:local-parent', (_e, dir: string) => localParent(dir))
  ipcMain.handle('ftp:local-join', (_e, dir: string, name: string) => localJoin(dir, name))
  ipcMain.handle('ftp:local-start', () => getInstancesDir())
  ipcMain.handle('ftp:local-home', () => os.homedir())
  ipcMain.handle('ftp:read-text', (_e, remote: string) => ftpReadText(remote))
  ipcMain.handle('ftp:write-text', (_e, remote: string, content: string) => ftpWriteText(remote, content))
  ipcMain.handle('ftp:local-read-text', (_e, file: string) => localReadText(file))
  ipcMain.handle('ftp:local-write-text', (_e, file: string, content: string) => localWriteText(file, content))
  ipcMain.handle('ftp:local-mkdir', (_e, dir: string) => localMkdir(dir))
  ipcMain.handle('ftp:local-rename', (_e, from: string, to: string) => localRename(from, to))
  ipcMain.handle('ftp:local-trash', (_e, target: string) => localTrash(target))
  ipcMain.handle('ftp:local-reveal', (_e, target: string) => localReveal(target))
  ipcMain.handle('ftp:pick-local-dir', (e, defaultPath: string) => pickLocalDir(BrowserWindow.fromWebContents(e.sender) ?? currentMainWindow, defaultPath))
  // Cuadros en ventanas aparte y lo que comparten entre ellas
  ipcMain.handle('ftp:pane-open', (e, side: PaneSide) => openPaneWindow(side, BrowserWindow.fromWebContents(e.sender)))
  ipcMain.handle('ftp:pane-close', (_e, side: PaneSide) => closePaneWindow(side))
  ipcMain.handle('ftp:pane-state', () => paneState())
  ipcMain.handle('ftp:pane-dir-set', (_e, side: PaneSide, dir: string) => setPaneDir(side, dir))
  ipcMain.handle('ftp:pane-dirs', () => getPaneDirs())
  ipcMain.handle('ftp:drag-set', (_e, payload: unknown) => setDrag(payload))
  ipcMain.handle('ftp:drag-get', () => getDrag())
  ipcMain.handle('ftp:notify-changed', (_e, change: { side: PaneSide; dir: string; names?: string[] }) => notifyChanged(change))
  ipcMain.handle('ftp:log', (_e, line: { kind: 'info' | 'ok' | 'error'; text: string }) => pushLog(line))
  ipcMain.handle('ftp:reconnect', () => ftpReconnect())
  ipcMain.handle('ftp:downloads-dir', () => serverDownloadsDir())
  ipcMain.handle('ftp:read-image', (_e, remote: string) => ftpReadImage(remote))
  // Para archivos que pueden no estar (server-icon.png, usercache.json…): null
  // en vez de error, que si no Electron llena la consola con cada intento fallido
  ipcMain.handle('ftp:read-optional', async (_e, side: 'local' | 'remote', file: string, as: 'text' | 'image') => {
    try {
      if (side === 'remote') return as === 'text' ? await ftpReadText(file) : await ftpReadImage(file)
      return as === 'text' ? await localReadText(file) : await localReadImage(file)
    } catch {
      return null
    }
  })
  ipcMain.handle('ftp:local-read-image', (_e, file: string) => localReadImage(file))

  // Minecraft Bedrock (solo Windows)
  ipcMain.handle('bedrock:status', () => bedrockStatus())
  ipcMain.handle('bedrock:launch', async (e, edition: BedrockEdition) => {
    // Ventana con resolución fija: sin pantalla completa al arrancar y, al abrirse, se coloca
    const win = await getBedrockWindowSettings()
    const before = await bedrockStatus().catch(() => null)
    const alreadyOpen = !!before?.editions[edition]?.running
    if (win.enabled && !alreadyOpen) await disableBedrockFullscreen().catch(() => 0)
    await bedrockLaunch(edition)
    if (win.enabled) placeBedrockWindowAfterLaunch((r) => { if (!e.sender.isDestroyed()) e.sender.send('bedrock:window', r) }).catch(() => {})
  })
  ipcMain.handle('bedrock:window-get', () => getBedrockWindowSettings())
  ipcMain.handle('bedrock:window-set', (_e, s: BedrockWindowSettings) => setBedrockWindowSettings(s))
  ipcMain.handle('bedrock:window-apply', async (_e, s: BedrockWindowSettings) => applyBedrockWindow(await setBedrockWindowSettings(s)))
  ipcMain.handle('bedrock:store', (_e, edition: BedrockEdition, updates?: boolean) => bedrockOpenStore(edition, updates))
  /**
   * Si la cuenta de Microsoft tiene Bedrock comprado. Desde 2022 Java incluye
   * Bedrock, y la API de compras de Minecraft lo lista junto a Java.
   * null = no se pudo saber (sin red, cuenta sin conexión…).
   */
  ipcMain.handle('bedrock:owned', async (_e, accountId: string): Promise<boolean | null> => {
    const { accounts } = accountsStore.getAll()
    let account = accounts.find((a) => a.id === accountId)
    if (!account || account.type !== 'microsoft') return null
    try {
      account = await freshAccount(account)
      const { data } = await axios.get<{ items?: { name: string }[] }>('https://api.minecraftservices.com/entitlements/mcstore', {
        headers: { Authorization: `Bearer ${account.accessToken}` }, timeout: 15_000
      })
      return (data.items ?? []).some((i) => /bedrock/i.test(i.name))
    } catch {
      return null
    }
  })

  // Texturas de Minecraft para los editores sencillos
  ipcMain.handle('mc:textures', (_e, keys: string[]) => getTextures(keys))
  ipcMain.handle('mc:item-renders', (_e, ids: string[]) => getItemRenders(ids))
  ipcMain.handle('mc:lang', () => getLang(settingsStore.getAll().language === 'en' ? 'en_us' : 'es_es'))
  ipcMain.handle('mc:advancements', () => getAdvancementDefs())

  // Jugadores de un mundo (formato de antes y de la 26.1), logros y transferencias
  ipcMain.handle('world:layout', (_e, worldDir: string) => worldLayout(worldDir))
  ipcMain.handle('world:players', (_e, worldDir: string) =>
    listWorldPlayers(worldDir, accountsStore.getAll().accounts.map((a) => ({ uuid: a.uuid, username: a.username }))))
  ipcMain.handle('world:premium-uuid', (_e, name: string) => premiumUuidOf(name))
  ipcMain.handle('world:offline-uuid', (_e, name: string) => offlineUuid(name))
  ipcMain.handle('world:advancements-read', (_e, worldDir: string, uuid: string) => readAdvancements(worldDir, uuid))
  ipcMain.handle('world:advancements-write', (_e, worldDir: string, uuid: string, data: AdvancementProgress) => writeAdvancements(worldDir, uuid, data))
  ipcMain.handle('world:transfer', (_e, worldDir: string, from: string, to: string, areas: TransferArea[], toName?: string) =>
    transferPlayer(worldDir, from, to, areas, toName))
  // Limpiar un mundo: quitar los chunks por los que casi no ha pasado nadie (con Rust).
  // Antes de tocar nada se hace una copia del mundo entero en backupDir.
  ipcMain.handle('world:prune', async (_e, worldDir: string, opts: { minInhabited: number; dryRun: boolean; backupDir?: string }) => {
    const { nativeAvailable, nativeWorldPrune, nativeZipCreate } = await import('./native')
    if (!nativeAvailable()) throw new Error('Limpiar mundos necesita el programa auxiliar del launcher, que no está disponible en este equipo.')
    const name = path.basename(worldDir)
    if (opts.dryRun) return { ...(await nativeWorldPrune(worldDir, opts.minInhabited, true)), backup: null }
    // Con el mundo abierto en el juego, Minecraft volvería a escribir lo que se quita
    for (const inst of await loadInstances()) {
      if (!isInstanceRunning(inst.id)) continue
      const gd = await getInstanceGameDir(inst.id)
      if (path.resolve(worldDir).toLowerCase().startsWith(path.resolve(gd).toLowerCase() + path.sep)) {
        throw new Error(`Cierra «${inst.name}» antes de limpiar sus mundos.`)
      }
    }
    if (!opts.backupDir) throw new Error('Falta dónde guardar la copia de seguridad.')
    const op = makeOpEmitter(`Limpiando ${name}`, 'world-prune')
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      const backup = path.join(opts.backupDir, `${name}_antes-de-limpiar_${stamp}.zip`)
      await nativeZipCreate(backup, { dirs: [{ dir: worldDir, prefix: name }], store: WORLD_STORED_EXT, level: 1, exclude: ['fport1-backups'] },
        (p) => op.progress(`Copia de seguridad: ${p.msg}`, p.done, Math.max(p.total, 1) * 2))
      const res = await nativeWorldPrune(worldDir, opts.minInhabited, false, (p) => op.progress(`Limpiando ${p.msg}`, p.total + p.done, Math.max(p.total, 1) * 2))
      op.done('Mundo limpio')
      return { ...res, backup }
    } catch (err) {
      op.error(describeError(err, 'No se pudo limpiar el mundo'))
      throw err
    }
  })

  // Lo mismo en el mundo de un servidor conectado por FTP/SFTP
  ipcMain.handle('world:remote-layout', (_e, world: string) => remoteWorldLayout(world))
  ipcMain.handle('world:remote-players', (_e, world: string) =>
    listRemoteWorldPlayers(world, accountsStore.getAll().accounts.map((a) => ({ uuid: a.uuid, username: a.username }))))
  ipcMain.handle('world:remote-advancements-read', (_e, world: string, uuid: string) => readRemoteAdvancements(world, uuid))
  ipcMain.handle('world:remote-advancements-write', (_e, world: string, uuid: string, data: AdvancementProgress) => writeRemoteAdvancements(world, uuid, data))
  ipcMain.handle('world:remote-transfer', (_e, world: string, from: string, to: string, areas: TransferArea[], toName?: string) =>
    transferRemotePlayer(world, from, to, areas, toName))

  // Escribir bytes (el icono del servidor ya convertido a 64×64, por ejemplo)
  ipcMain.handle('ftp:write-bytes', async (_e, side: 'local' | 'remote', file: string, data: Uint8Array) => {
    if (side === 'remote') await ftpWriteBytes(file, Buffer.from(data))
    else await fs.promises.writeFile(file, Buffer.from(data))
  })
  ipcMain.handle('ftp:pick-image', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? currentMainWindow
    const options: Electron.OpenDialogOptions = {
      title: 'Elegir imagen',
      properties: ['openFile'],
      filters: [{ name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }]
    }
    const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return r.canceled ? null : r.filePaths[0] ?? null
  })
  // Contexto para IAs (Claude Code, Codex, Gemini…)
  ipcMain.handle('ai-context:status', (_e, instanceId: string) => aiContextStatus(instanceId))
  ipcMain.handle('ai-context:prepare', async (_e, instanceId: string) => {
    const op = makeOpEmitter('Preparando el modpack para IA', 'ai-context')
    try {
      const r = await prepareAiContext(instanceId, (msg) => op.progress(msg, 0, 1))
      op.done(`Listo: ${r.mods ?? 0} mods documentados`)
      return r
    } catch (e) {
      op.error(describeError(e, 'No se pudo preparar'))
      throw e
    }
  })

  // Abre una IA de terminal (Claude Code, Codex, Gemini) ya conectada al launcher en la carpeta del juego
  ipcMain.handle('ai:open-terminal', async (_e, instanceId: string, tool: 'claude' | 'codex' | 'gemini' | 'grok', question?: AiQuestion) => {
    const inst = (await loadInstances()).find((i) => i.id === instanceId)
    if (!inst) throw new Error('Instancia no encontrada')
    const gameDir = await getInstanceGameDir(instanceId)
    await writeToolConfigs(inst, gameDir)
    // Si no está instalada, el modal enseña cómo instalarla (y puede abrir una terminal que lo haga)
    const exe = await resolveCommand(tool)
    if (!exe) return { missing: await toolMissing(tool) }
    const run = (exe === tool ? tool : process.platform === 'win32' ? `"${exe}"` : `'${exe.replace(/'/g, `'\\''`)}'`)
      + (question ? ` "${await writeAiQuestion(instanceId, question.text, question.attachment)}"` : '')
    await openInTerminal({ title: `${inst.name} · ${tool}`, cwd: gameDir, win: run, unix: run })
    return { opened: true }
  })

  // La IA del launcher en general: su carpeta con AGENTS.md de todas las instancias y el MCP sin instancia
  ipcMain.handle('ai:open-launcher-terminal', async (_e, tool: AiTool, question?: AiQuestion) => {
    const dir = await prepareLauncherWorkspace()
    const exe = await resolveCommand(tool)
    if (!exe) return { missing: await toolMissing(tool) }
    const run = (exe === tool ? tool : process.platform === 'win32' ? `"${exe}"` : `'${exe.replace(/'/g, `'\\''`)}'`)
      + (question ? ` "${await writeAiQuestion(null, question.text, question.attachment)}"` : '')
    await openInTerminal({ title: `Modpack Launcher · ${tool}`, cwd: dir, win: run, unix: run })
    return { opened: true }
  })
  ipcMain.handle('ai:launcher-folder', async () => shell.openPath(await prepareLauncherWorkspace()))

  // Abre una terminal que instala esa IA con su orden oficial (o dice que falta Node.js)
  ipcMain.handle('ai:install-tool', (_e, tool: AiTool) => installTool(tool))

  // Cuenta de GitHub para publicar las creaciones (la clave no sale del proceso principal)
  ipcMain.handle('github:status', () => githubStatus())
  ipcMain.handle('github:set-token', (_e, token: string) => githubSetToken(token))
  ipcMain.handle('github:logout', () => githubLogout())
  ipcMain.handle('github:device-start', () => githubDeviceStart())
  ipcMain.handle('github:device-wait', () => githubDeviceWait())
  ipcMain.handle('github:device-cancel', () => githubDeviceCancel())
  ipcMain.handle('github:repos', () => githubRepos())
  ipcMain.handle('github:create-repo', (_e, input: RepoInput) => githubCreateRepo(input))
  ipcMain.handle('github:update-repo', (_e, repo: string, patch: { description?: string; homepage?: string; topics?: string[] }) => githubUpdateRepo(repo, patch))
  ipcMain.handle('github:publish-release', (e, input: ReleaseInput) =>
    githubPublishRelease(input, (f) => { if (!e.sender.isDestroyed()) e.sender.send('github:progress', f) }))
  ipcMain.handle('github:update-release', (_e, repo: string, releaseId: number, patch: { name?: string; body?: string; prerelease?: boolean; tag?: string; oldTag?: string }) => githubUpdateRelease(repo, releaseId, patch))
  // Lee el archivo a publicar: versión, loaders, versiones de Minecraft (cruzadas con la lista oficial) y dependencias
  ipcMain.handle('fport1:analyze', async (_e, fileName: string, data: ArrayBuffer) => {
    const a = analyzeUpload(fileName, data)
    let gameVersions: string[] = a.minecraftExact ?? []
    if (!gameVersions.length && a.minecraftRange) {
      const all = await getAvailableVersions().catch(() => [])
      gameVersions = all.filter((v) => v.type === 'release' && inMcRange(v.id, a.minecraftRange!)).map((v) => v.id)
    }
    return { ...a, gameVersions }
  })
  ipcMain.handle('github:delete-asset', (_e, repo: string, assetId: number) => githubDeleteAsset(repo, assetId))
  ipcMain.handle('github:delete-release', (_e, repo: string, releaseId: number, tag: string) => githubDeleteRelease(repo, releaseId, tag))
  ipcMain.handle('github:put-media', (_e, filePath: string, data: ArrayBuffer, message: string) => githubPutMedia(filePath, data, message))
  ipcMain.handle('github:delete-media', (_e, ghPath: string, message: string) => githubDeleteMedia(ghPath, message))

  // Datapacks de un mundo
  ipcMain.handle('world-datapacks:list', (_e, instanceId: string, world: string) => listWorldDatapacks(instanceId, world))
  ipcMain.handle('world-datapacks:set-enabled', (_e, instanceId: string, world: string, id: string, on: boolean) => {
    // Con el juego abierto, Minecraft sobrescribe level.dat al guardar y el cambio se perdería
    if (hasRunningInstances()) throw new Error('Cierra Minecraft antes: al guardar el mundo se perdería el cambio.')
    return setWorldDatapackEnabled(instanceId, world, id, on)
  })
  ipcMain.handle('world-datapacks:delete', (_e, instanceId: string, world: string, filename: string) => deleteWorldDatapack(instanceId, world, filename))
  ipcMain.handle('world-datapacks:add', (_e, instanceId: string, world: string, sources: string[]) => addWorldDatapacks(instanceId, world, sources))
  ipcMain.handle('world-datapacks:pick', async (e, instanceId: string, world: string) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? currentMainWindow
    const opts: Electron.OpenDialogOptions = { title: 'Añadir datapacks', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Datapacks', extensions: ['zip'] }] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? [] : addWorldDatapacks(instanceId, world, r.filePaths)
  })
  ipcMain.handle('instances:saves-path', async (_e, instanceId: string) => path.join(await getInstanceGameDir(instanceId), 'saves'))

  // Asistencia remota
  ipcMain.handle('assist:host-start', (_e, instanceId: string) => assistHostStart(instanceId))
  ipcMain.handle('assist:host-stop', () => assistHostStop())
  ipcMain.handle('assist:host-op', (_e, op: string, args: Record<string, unknown>) => assistHostOp(op, args))
  ipcMain.handle('assist:helper-start', (e, info: AssistInstanceInfo, hostName: string) => assistHelperStart(e.sender, info, hostName))
  ipcMain.handle('assist:helper-closed', () => assistHelperClosed())

  // NBT (playerdata, scoreboard, level.dat…)
  ipcMain.handle('nbt:read-remote', (_e, remote: string) => nbtReadRemote(remote))
  ipcMain.handle('nbt:write-remote', (_e, remote: string, doc: NbtDocument) => nbtWriteRemote(remote, doc))
  ipcMain.handle('nbt:read-local', (_e, file: string) => nbtReadLocal(file))
  ipcMain.handle('nbt:write-local', (_e, file: string, doc: NbtDocument) => nbtWriteLocal(file, doc))

  // Mods y plugins del servidor
  ipcMain.handle('ftp:server-detect', (_e, root: string, force?: boolean) => serverDetect(root, force))
  ipcMain.handle('ftp:server-set-override', (_e, override: ServerOverride | null) => serverSetOverride(override))
  ipcMain.handle('ftp:server-list-jars', (_e, folder: string) => serverListJars(folder))
  ipcMain.handle('ftp:server-identify', (e, folder: string, minecraft: string, loaders: string) =>
    serverIdentifyJars(folder, minecraft, loaders, (done, total) => {
      if (!e.sender.isDestroyed()) e.sender.send('ftp:identify-progress', { folder, done, total })
    })
  )
  ipcMain.handle('ftp:server-install', async (_e, url: string, filename: string, folder: string, sha1?: string) => {
    const op = makeOpEmitter(`Instalando ${filename} en el servidor`, 'ftp-upload')
    try {
      const target = await serverInstallFromUrl(url, filename, folder, sha1, throttledProgress(op, filename))
      op.done('Instalado en el servidor')
      return target
    } catch (err) {
      op.error(describeError(err, 'Error al instalar en el servidor'))
      throw err
    }
  })

  ipcMain.handle('models:overrides-get', () => readModelOverrides())
  ipcMain.handle('models:overrides-set', (_e, data: Record<string, unknown>) => writeModelOverrides(data))

  ipcMain.handle('storage:scan', () => scanStorage(currentMainWindow))
  ipcMain.handle('storage:children', (_e, rel: string) => listStorageChildren(rel ?? ''))
  ipcMain.handle('storage:disk', () => getDiskInfo())
  ipcMain.handle('storage:open', (_e, rel?: string) => openStoragePath(rel))
  ipcMain.handle('storage:reveal', (_e, rel: string) => revealStoragePath(rel))
  ipcMain.handle('storage:delete', (_e, rel: string) => deleteStoragePath(rel))

  // ── App updates ─────────────────────────────────────────────────────────────

  ipcMain.handle('updater:check', async () => {
    const settings = settingsStore.getAll()
    return checkForUpdates(settings.updateManifestUrl)
  })

  ipcMain.handle('updater:open-download', (_e, manifest: UpdateManifest) => {
    openDownloadPage(manifest)
  })

  ipcMain.handle('updater:download-and-install', async (e, manifest: UpdateManifest) => {
    const op = makeOpEmitter(`Descargando v${manifest.version}`, 'download-update')
    try {
      await downloadAndInstall(manifest, (pct) => {
        op.progress(`Descargando actualización... ${pct}%`, pct, 100)
        e.sender.send('updater:download-progress', pct)
      })
      op.done()
    } catch (err) {
      op.error(describeError(err, 'Error'))
      throw err
    }
  })

  ipcMain.handle('textures:save-to-folder', async (_e, files: { name: string; dataUrl: string }[]) => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'], title: 'Seleccionar carpeta de destino' })
    if (result.canceled || !result.filePaths.length) return null
    const folder = result.filePaths[0]
    for (const file of files) {
      const base64 = file.dataUrl.replace(/^data:image\/\w+;base64,/, '')
      await fs.promises.writeFile(path.join(folder, file.name), Buffer.from(base64, 'base64'))
    }
    return folder
  })

  // ── Friends ──────────────────────────────────────────────────────────────────

  ipcMain.handle('friends:list', () => getFriends())

  ipcMain.handle('friends:add', (_e, friend: Friend) => addFriend(friend))

  ipcMain.handle('friends:remove', (_e, uuid: string) => removeFriend(uuid))

  ipcMain.handle('friends:lookup', async (_e, username: string) => {
    const axiosLib = (await import('axios')).default
    try {
      const res = await axiosLib.get(
        `https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(username.trim())}`,
        { timeout: 8_000, headers: { 'User-Agent': 'ModpackLauncher/1.0' } }
      )
      return { uuid: res.data.id as string, username: res.data.name as string }
    } catch {
      return null
    }
  })

  // ── macOS Tools ───────────────────────────────────────────────────────────

  function getMacArch(): 'arm64' | 'x64' {
    // Native arm64 build — definitive
    if (process.arch === 'arm64') return 'arm64'
    // x64 build: could be Intel OR Apple Silicon + Rosetta 2
    // sysctl.proc_translated === '1' means running under Rosetta
    try {
      const { execSync } = require('child_process')
      const translated = execSync('sysctl -n sysctl.proc_translated', { timeout: 1000 }).toString().trim()
      if (translated === '1') return 'arm64'
    } catch {}
    // Final fallback: actual machine arch from uname
    try {
      const { execSync } = require('child_process')
      const machineArch = execSync('uname -m', { timeout: 1000 }).toString().trim()
      if (machineArch === 'arm64') return 'arm64'
    } catch {}
    return 'x64'
  }

  ipcMain.handle('tools:check-vlc', async () => {
    if (process.platform !== 'darwin') return true
    const { access } = await import('fs/promises')
    const { execFile } = await import('child_process')
    const { promisify } = await import('util')
    const exec = promisify(execFile)
    const home = os.homedir()
    const candidates = [
      '/Applications/VLC.app/Contents/MacOS/VLC',
      path.join(home, 'Applications', 'VLC.app', 'Contents', 'MacOS', 'VLC'),
    ]
    for (const bin of candidates) {
      try {
        await access(bin)
        if (getMacArch() === 'arm64') {
          const { stdout } = await exec('file', [bin])
          if (!stdout.includes('arm64')) return false // Intel-only VLC on Apple Silicon
        }
        return true
      } catch {
        // not found at this path
      }
    }
    return false
  })

  ipcMain.handle('tools:get-arch', () => {
    if (process.platform !== 'darwin') return process.arch
    return getMacArch()
  })

  ipcMain.handle('tools:install-vlc', async (_e, arch: 'arm64' | 'x64') => {
    const op = makeOpEmitter('Instalando VLC', 'install-vlc')
    const tmpPath = path.join(os.tmpdir(), `vlc-installer-${Date.now()}.dmg`)
    const archStr = arch === 'arm64' ? 'arm64' : 'intel64'
    const VLC_VERSION = '3.0.21'
    const url = `https://download.videolan.org/pub/videolan/vlc/${VLC_VERSION}/macosx/vlc-${VLC_VERSION}-${archStr}.dmg`

    let mountPoint = ''
    try {
      // 1 — download
      op.progress('Descargando VLC...', 0, 100)
      const response = await axios.get(url, { responseType: 'stream', timeout: 600_000 })
      const total = parseInt(String(response.headers['content-length'] ?? '0'), 10)
      let downloaded = 0

      await new Promise<void>((resolve, reject) => {
        const writer = fs.createWriteStream(tmpPath)
        response.data.on('data', (chunk: Buffer) => {
          downloaded += chunk.length
          if (total > 0) op.progress(`Descargando VLC... ${Math.round((downloaded / total) * 100)}%`, downloaded, total)
        })
        response.data.pipe(writer)
        writer.on('finish', resolve)
        writer.on('error', reject)
        response.data.on('error', reject)
      })

      // 2 — mount
      op.progress('Montando imagen de disco...', total, total)
      const { execFile } = await import('child_process')
      const { promisify } = await import('util')
      const exec = promisify(execFile)

      const { stdout } = await exec('hdiutil', ['attach', '-nobrowse', '-noverify', tmpPath])
      const volMatch = stdout.split('\n').reverse().find(l => l.includes('/Volumes/'))
      if (!volMatch) throw new Error('No se pudo montar el DMG de VLC')
      mountPoint = volMatch.replace(/^.*\t/, '').trim()

      // 3 — copy
      op.progress('Instalando VLC en /Applications...', total, total)
      const vlcSrc = path.join(mountPoint, 'VLC.app')
      const vlcDst = '/Applications/VLC.app'
      await fs.promises.rm(vlcDst, { recursive: true, force: true }).catch(() => {})
      await exec('ditto', [vlcSrc, vlcDst])

      op.done('VLC instalado correctamente')
    } catch (err) {
      op.error(describeError(err, 'Error al instalar VLC'))
      throw err
    } finally {
      if (mountPoint) {
        const { execFile } = await import('child_process')
        const { promisify } = await import('util')
        promisify(execFile)('hdiutil', ['detach', mountPoint, '-force']).catch(() => {})
      }
      await fs.promises.rm(tmpPath, { force: true }).catch(() => {})
    }
  })

  // ── Asset browsing (models page) ────────────────────────────────────────────

  ipcMain.handle('assets:sources', () => listAssetSources())
  ipcMain.handle('modrinth:get-installed-info', (_e, instanceId: string, subFolder: string, extensions: string[]) =>
    getInstalledProjectInfo(instanceId, subFolder, extensions)
  )
  ipcMain.handle('assets:list', (_e, sourceId: string, dir: string) => listAssetDir(sourceId, dir))
  ipcMain.handle('assets:read', (_e, sourceId: string, filePath: string) => readAssetFile(sourceId, filePath))

  // ── Console / Dev logs ────────────────────────────────────────────────────

  ipcMain.handle('console:get-logs', () => getLogBuffer())
  // Errores de la interfaz: se guardan con los del proceso principal (también en disco)
  ipcMain.on('console:renderer-error', (_e, message: string) => logRendererError(message))
  ipcMain.handle('console:show-errors-log', () => shell.showItemInFolder(errorsLogPath()))
}

/**
 * Cuenta a la que se ata un modpack con «cuenta obligatoria»: la elegida al instalar o, si
 * no se eligió, la activa. Sin reglas de cuenta no se ata a ninguna.
 */
/** Lo que ya va comprimido dentro de un mundo y se guarda tal cual en los backups (las regiones no: tienen mucho relleno). */
const WORLD_STORED_EXT = ['png', 'jar', 'zip', 'gz']

function protectedAccount(manifest: ModpackManifest, accountId?: string): { uuid: string; name: string } | undefined {
  if (!manifest.protection?.account) return undefined
  const { accounts, activeId } = accountsStore.getAll()
  const acc = accounts.find((a) => a.id === (accountId ?? activeId)) ?? accounts[0]
  if (!acc) throw new Error('Este modpack necesita una cuenta: añade una en Ajustes antes de instalarlo.')
  return { uuid: acc.uuid, name: acc.username }
}

function addAccount(account: MinecraftAccount): void {
  const { accounts } = accountsStore.getAll()
  const filtered = accounts.filter((a) => a.uuid !== account.uuid)
  accountsStore.set('accounts', [...filtered, account])
  accountsStore.set('activeId', account.id)
}

function updateAccount(account: MinecraftAccount): void {
  const { accounts } = accountsStore.getAll()
  accountsStore.set(
    'accounts',
    accounts.map((a) => (a.id === account.id ? account : a))
  )
}

// ── Renovación de cuentas de Microsoft ──────────────────────────────────────
// El token de Minecraft dura 24 h. Se renueva solo, en segundo plano, antes de
// que caduque, y siempre a partir de la cuenta guardada en disco: el renderer
// puede tener una copia vieja con un refresh token que Microsoft ya sustituyó.
// La renovación conserva el id de la cuenta; si no, updateAccount no la
// encontraba, la renovación se perdía y la sesión «caducaba» en cada arranque.

const refreshing = new Map<string, Promise<MinecraftAccount>>()

function broadcastAccount(account: MinecraftAccount): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('auth:account-updated', account)
  }
}

async function freshAccount(account: MinecraftAccount, force = false): Promise<MinecraftAccount> {
  if (account.type !== 'microsoft') return account
  const stored = accountsStore.getAll().accounts.find((a) => a.id === account.id) ?? account
  if (!force && !isTokenExpired(stored)) return stored

  // Dos renovaciones a la vez con el mismo refresh token: la segunda usaría
  // uno ya consumido. Se comparte la que está en curso.
  const pending = refreshing.get(stored.id)
  if (pending) return pending

  const job = (async () => {
    try {
      const refreshed = await refreshMicrosoftToken(stored)
      refreshed.id = stored.id
      updateAccount(refreshed)
      broadcastAccount(refreshed)
      return refreshed
    } catch (err) {
      // Solo si Microsoft rechaza el refresh token hace falta volver a entrar;
      // un fallo de red no cierra nada, se reintenta más tarde.
      if (err instanceof Error && /caducado/.test(err.message)) {
        const marked = { ...stored, needsLogin: true }
        updateAccount(marked)
        broadcastAccount(marked)
      }
      throw err
    } finally {
      refreshing.delete(stored.id)
    }
  })()
  refreshing.set(stored.id, job)
  return job
}

/** Renueva las cuentas a las que les queda menos de una hora. */
function refreshAccountsSoon(): void {
  const { accounts } = accountsStore.getAll()
  for (const a of accounts) {
    if (a.type !== 'microsoft' || a.needsLogin || !a.refreshToken) continue
    if (a.expiresAt && a.expiresAt - Date.now() > 60 * 60 * 1000) continue
    freshAccount(a, true).catch((e) => console.warn('[auth] No se pudo renovar', a.username, e?.message ?? e))
  }
}
