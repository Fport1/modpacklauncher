import { contextBridge, ipcRenderer } from 'electron'

/** Lo que se sabe de un archivo instalado (Modrinth, CurseForge o Fport1). */
export interface InstalledMeta {
  iconUrl?: string | null
  clientSide?: string
  serverSide?: string
  projectId?: string
  installedVersionId?: string
  hasUpdate?: boolean
  source?: 'modrinth' | 'curseforge' | 'fport1'
  title?: string
  pageUrl?: string
  update?: { kind: 'curseforge'; modId: number; fileId: number } | { kind: 'fport1'; url: string; filename: string }
  cfModId?: number
  cfFileId?: number
  f1ProjectId?: string
  f1VersionId?: string
}

/** Suscribirse a un canal y devolver la función para dejar de escuchar. */
function listen<T>(channel: string, cb: (payload: T) => void): () => void {
  const handler = (_e: Electron.IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, handler)
  return () => { ipcRenderer.removeListener(channel, handler) }
}
import type {
  Instance,
  MinecraftAccount,
  Settings,
  ModpackManifest,
  DownloadProgress,
  Friend
} from '../shared/types'
import type { ModFile, ModMeta, WorldFolder, ScreenshotFile, CrashReport, ConfigFile, AssetSource, AssetEntry, StorageChild, StorageScanProgress, DiskInfo, FtpSiteInput, FtpSiteSummary, RemoteEntry, LocalEntry, ServerInfo, ServerOverride, ServerJarMeta, NbtDocument, FtpConnectionState, AssistInstanceInfo, BedrockStatus, BedrockEdition, BedrockWindowSettings, AiActivity, AiToolId, AiToolMissing, AIConfig, AiEngine, AiChatReply, GithubRepo, GithubStatus, LiveStatus, TransferPlan, TransferRequest, TransferResult, TransferJobState, RegionChunkInfo, HorizonModProject, HorizonModInstalled, StudioProject, StudioModelEntry, StudioTexture, ItemRender, AdvancementDef, AdvancementProgress, WorldLayout, WorldPlayer, TransferArea } from '../shared/types'
export type { ModFile, ModMeta }

/** Acceso directo de una instancia cuyo modpack tiene versión nueva (ver src/main/shortcuts.ts). */
export interface ShortcutUpdateInfo {
  instanceId: string
  name: string
  modpackUrl: string
  currentVersion?: string
  latestVersion: string
}
/** Acceso directo que no pudo lanzar el juego. */
export interface ShortcutErrorInfo {
  instanceId: string
  name?: string
  message: string
}

const api = {
  // Window controls
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    maximize: () => ipcRenderer.send('window:maximize'),
    close: () => ipcRenderer.send('window:close'),
    onMaximized: (cb: (maximized: boolean) => void) => {
      ipcRenderer.on('window:maximized', (_e, v) => cb(v))
    },
    onRequestClose: (cb: () => void) => {
      const handler = () => cb()
      ipcRenderer.on('app:request-close', handler)
      return () => { ipcRenderer.removeListener('app:request-close', handler) }
    },
    confirmClose: () => ipcRenderer.send('app:confirm-close'),
  },

  // Auth
  auth: {
    loginMicrosoft: () => ipcRenderer.invoke('auth:login-microsoft') as Promise<MinecraftAccount>,
    loginOffline: (username: string) =>
      ipcRenderer.invoke('auth:login-offline', username) as Promise<MinecraftAccount>,
    logout: (accountId: string) => ipcRenderer.invoke('auth:logout', accountId),
    /** Modpacks protegidos que solo se pueden jugar con esta cuenta */
    boundInstances: (accountId: string) => ipcRenderer.invoke('auth:bound-instances', accountId) as Promise<string[]>,
    getAccounts: () =>
      ipcRenderer.invoke('auth:get-accounts') as Promise<{
        accounts: MinecraftAccount[]
        activeId?: string
      }>,
    setActive: (accountId: string) => ipcRenderer.invoke('auth:set-active', accountId),
    refresh: (account: MinecraftAccount) =>
      ipcRenderer.invoke('auth:refresh', account) as Promise<MinecraftAccount>,
    onAccountUpdated: (cb: (account: MinecraftAccount) => void) => listen<MinecraftAccount>('auth:account-updated', cb)
  },

  // Instances
  instances: {
    list: () => ipcRenderer.invoke('instances:list') as Promise<Instance[]>,
    /** El proceso principal cambió una instancia (p. ej. la puso en la última versión). */
    onUpdated: (cb: (instance: Instance) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, inst: Instance) => cb(inst)
      ipcRenderer.on('instances:updated', handler)
      return () => { ipcRenderer.removeListener('instances:updated', handler) }
    },
    create: (data: Omit<Instance, 'id' | 'createdAt'>) =>
      ipcRenderer.invoke('instances:create', data) as Promise<Instance>,
    update: (instance: Instance) => ipcRenderer.invoke('instances:update', instance),
    /** Acceso directo en el escritorio que abre la instancia como un juego. Devuelve dónde se creó. */
    createShortcut: (instanceId: string) => ipcRenderer.invoke('instances:create-shortcut', instanceId) as Promise<string>,
    delete: (instanceId: string) => ipcRenderer.invoke('instances:delete', instanceId),
    openFolder: (instanceId: string) => ipcRenderer.invoke('instances:open-folder', instanceId),
    getModSources: (instanceId: string) => ipcRenderer.invoke('instances:get-mod-sources', instanceId) as Promise<Record<string, { source: 'curseforge' | 'modrinth'; projectId?: number | string; fileId?: number | string }>>,
    listMods: (instanceId: string) => ipcRenderer.invoke('instances:list-mods', instanceId) as Promise<ModFile[]>,
    savesPath: (instanceId: string) => ipcRenderer.invoke('instances:saves-path', instanceId) as Promise<string>,
    listWorlds: (instanceId: string) => ipcRenderer.invoke('instances:list-worlds', instanceId) as Promise<WorldFolder[]>,
    listResourcepacks: (instanceId: string) => ipcRenderer.invoke('instances:list-resourcepacks', instanceId) as Promise<ModFile[]>,
    openModsFolder: (instanceId: string) => ipcRenderer.invoke('instances:open-mods-folder', instanceId),
    openSavesFolder: (instanceId: string) => ipcRenderer.invoke('instances:open-saves-folder', instanceId),
    openResourcepacksFolder: (instanceId: string) => ipcRenderer.invoke('instances:open-resourcepacks-folder', instanceId),
    listShaderpacks: (instanceId: string) => ipcRenderer.invoke('instances:list-shaderpacks', instanceId) as Promise<ModFile[]>,
    openShaderpacks: (instanceId: string) => ipcRenderer.invoke('instances:open-shaderpacks-folder', instanceId),
    listScreenshots: (instanceId: string) => ipcRenderer.invoke('instances:list-screenshots', instanceId) as Promise<ScreenshotFile[]>,
    openScreenshots: (instanceId: string) => ipcRenderer.invoke('instances:open-screenshots-folder', instanceId),
    listCrashReports: (instanceId: string) => ipcRenderer.invoke('instances:list-crash-reports', instanceId) as Promise<CrashReport[]>,
    readCrashReport: (instanceId: string, filename: string) => ipcRenderer.invoke('instances:read-crash-report', instanceId, filename) as Promise<string>,
    readLatestLog: (instanceId: string) => ipcRenderer.invoke('instances:read-latest-log', instanceId) as Promise<string>,
    openLogsFolder: (instanceId: string) => ipcRenderer.invoke('instances:open-logs-folder', instanceId),
    openCrashReportsFolder: (instanceId: string) => ipcRenderer.invoke('instances:open-crash-reports-folder', instanceId),
    listConfig: (instanceId: string, subPath?: string) => ipcRenderer.invoke('instances:list-config', instanceId, subPath) as Promise<ConfigFile[]>,
    openConfigFolder: (instanceId: string) => ipcRenderer.invoke('instances:open-config-folder', instanceId),
    readConfigFile: (instanceId: string, filePath: string) => ipcRenderer.invoke('instances:read-config-file', instanceId, filePath) as Promise<string>,
    writeConfigFile: (instanceId: string, filePath: string, content: string) => ipcRenderer.invoke('instances:write-config-file', instanceId, filePath, content) as Promise<void>,
    readOptions: (instanceId: string) => ipcRenderer.invoke('instances:read-options', instanceId) as Promise<string>,
    writeOptions: (instanceId: string, content: string) => ipcRenderer.invoke('instances:write-options', instanceId, content),
    listWorldFiles: (instanceId: string, relativePath?: string) => ipcRenderer.invoke('instances:list-world-files', instanceId, relativePath) as Promise<ConfigFile[]>,
    readWorldFile: (instanceId: string, relativePath: string) => ipcRenderer.invoke('instances:read-world-file', instanceId, relativePath) as Promise<string>,
    writeWorldFile: (instanceId: string, relativePath: string, content: string) => ipcRenderer.invoke('instances:write-world-file', instanceId, relativePath, content) as Promise<void>,
    copyFilesToWorld: (instanceId: string, relativePath: string, filePaths: string[]) => ipcRenderer.invoke('instances:copy-files-to-world', instanceId, relativePath, filePaths) as Promise<void>,
    toggleMod: (instanceId: string, filename: string) => ipcRenderer.invoke('instances:toggle-mod', instanceId, filename) as Promise<string>,
    deleteMod: (instanceId: string, filename: string) => ipcRenderer.invoke('instances:delete-mod', instanceId, filename),
    toggleResourcepack: (instanceId: string, filename: string) => ipcRenderer.invoke('instances:toggle-resourcepack', instanceId, filename) as Promise<string>,
    deleteResourcepack: (instanceId: string, filename: string) => ipcRenderer.invoke('instances:delete-resourcepack', instanceId, filename),
    toggleShaderpack: (instanceId: string, filename: string) => ipcRenderer.invoke('instances:toggle-shaderpack', instanceId, filename) as Promise<string>,
    deleteShaderpack: (instanceId: string, filename: string) => ipcRenderer.invoke('instances:delete-shaderpack', instanceId, filename),
    deleteWorld: (instanceId: string, worldName: string) => ipcRenderer.invoke('instances:delete-world', instanceId, worldName),
    deleteScreenshot: (instanceId: string, filename: string) => ipcRenderer.invoke('instances:delete-screenshot', instanceId, filename),
    duplicate: (instanceId: string, newName: string) => ipcRenderer.invoke('instances:duplicate', instanceId, newName) as Promise<Instance>,
    /** Qué se puede pasar de una instancia a otra (y qué ya existe en el destino). */
    transferPlan: (sourceId: string, targetId: string) => ipcRenderer.invoke('transfer:plan', sourceId, targetId) as Promise<TransferPlan>,
    transfer: (req: TransferRequest) => ipcRenderer.invoke('transfer:run', req) as Promise<TransferResult>,
    onDuplicateProgress: (cb: (step: number) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, step: number) => cb(step)
      ipcRenderer.on('instances:duplicate-progress', handler)
      return () => { ipcRenderer.removeListener('instances:duplicate-progress', handler) }
    },
    pickIcon: (instanceId: string) => ipcRenderer.invoke('instances:pick-icon', instanceId) as Promise<Instance | null>,
    getIcon: (instanceId: string) => ipcRenderer.invoke('instances:get-icon', instanceId) as Promise<string | null>,
    listDefaultIcons: () => ipcRenderer.invoke('instances:list-default-icons') as Promise<Array<{ name: string; base64: string; filePath: string }>>,
    checkName: (name: string, excludeId?: string) => ipcRenderer.invoke('instances:check-name', name, excludeId) as Promise<boolean>,
    listGameDir: (instanceId: string, subPath?: string) => ipcRenderer.invoke('instances:list-game-dir', instanceId, subPath) as Promise<Array<{ name: string; relativePath: string; isDir: boolean; size?: number }>>,
    getDefaultIcon: () => ipcRenderer.invoke('instances:get-default-icon') as Promise<string | null>,
    pickIconPreview: () => ipcRenderer.invoke('instances:pick-icon-preview') as Promise<{ filePath: string; base64: string } | null>,
    applyPendingIcon: (instanceId: string, filePath: string) => ipcRenderer.invoke('instances:apply-pending-icon', instanceId, filePath) as Promise<void>,
    setIconFromUrl: (instanceId: string, url: string) => ipcRenderer.invoke('instances:set-icon-from-url', instanceId, url) as Promise<void>,
    getSize: (instanceId: string) => ipcRenderer.invoke('instances:get-size', instanceId) as Promise<string>,
    installJar: (instanceId: string, sourcePath: string) => ipcRenderer.invoke('instances:install-jar', instanceId, sourcePath) as Promise<string>,
    backupWorld: (instanceId: string, worldName: string) => ipcRenderer.invoke('instances:backup-world', instanceId, worldName) as Promise<string>,
    listBackups: (instanceId: string) => ipcRenderer.invoke('instances:list-backups', instanceId) as Promise<{ filename: string; size: number; date: number }[]>,
    deleteBackup: (instanceId: string, filename: string) => ipcRenderer.invoke('instances:delete-backup', instanceId, filename) as Promise<void>
  },

  // Clipboard
  clipboard: {
    writeImagePath: (filePath: string) => ipcRenderer.invoke('clipboard:write-image-path', filePath),
    writeText: (text: string) => ipcRenderer.invoke('clipboard:write-text', text)
  },

  // Shell
  shell: {
    openExternal: (url: string) => ipcRenderer.invoke('shell:open-external', url)
  },

  // Launcher
  launcher: {
    launch: (instanceId: string) => ipcRenderer.invoke('launcher:launch', instanceId),
    launchExtra: (instanceId: string) => ipcRenderer.invoke('launcher:launch-extra', instanceId) as Promise<void>,
    kill: (instanceId: string) => ipcRenderer.invoke('launcher:kill', instanceId),
    running: () => ipcRenderer.invoke('launcher:running') as Promise<{ id: string; logs: string[] }[]>,
    repair: (instanceId: string) => ipcRenderer.invoke('launcher:repair', instanceId) as Promise<void>,
    installVersion: (version: string, modloader?: string, modloaderVersion?: string) =>
      ipcRenderer.invoke('launcher:install-version', version, modloader, modloaderVersion),
    getMcVersions: () =>
      ipcRenderer.invoke('launcher:get-mc-versions') as Promise<
        Array<{ id: string; type: string; releaseTime: string }>
      >,
    getLatestVersions: () =>
      ipcRenderer.invoke('launcher:get-latest-versions') as Promise<{ release: string; snapshot: string }>,
    getForgeVersions: (minecraft: string) =>
      ipcRenderer.invoke('launcher:get-forge-versions', minecraft) as Promise<string[]>,
    getFabricVersions: () =>
      ipcRenderer.invoke('launcher:get-fabric-versions') as Promise<Array<{ version: string; stable: boolean }>>,
    getQuiltVersions: () =>
      ipcRenderer.invoke('launcher:get-quilt-versions') as Promise<string[]>,
    getNeoForgeVersions: (minecraft: string) =>
      ipcRenderer.invoke('launcher:get-neoforge-versions', minecraft) as Promise<string[]>
  },

  // Modpacks
  modpacks: {
    fetch: (url: string, key?: string) => ipcRenderer.invoke('modpacks:fetch', url, key) as Promise<ModpackManifest>,
    /** opts.accountId: la cuenta a la que se ata un modpack con «cuenta obligatoria» */
    /** opts.shortcut: al terminar deja el acceso directo de la instancia en el escritorio */
    install: (instanceId: string, manifest: ModpackManifest, opts?: { accountId?: string; shortcut?: boolean }) =>
      ipcRenderer.invoke('modpacks:install', instanceId, manifest, opts),
    /** Si un modpack protegido se puede instalar (caducado, ya instalado, otra cuenta): el motivo o null */
    checkInstall: (manifest: ModpackManifest, accountId?: string) =>
      ipcRenderer.invoke('modpacks:check-install', manifest, accountId) as Promise<string | null>,
    update: (instanceId: string, manifestUrl: string) =>
      ipcRenderer.invoke('modpacks:update', instanceId, manifestUrl) as Promise<{
        upToDate: boolean
        manifest: ModpackManifest
        added?: string[]
        removed?: string[]
        updated?: string[]
      }>,
    checkUpdate: (instanceId: string, manifestUrl: string) =>
      ipcRenderer.invoke('modpacks:check-update', instanceId, manifestUrl) as Promise<{
        hasUpdate: boolean
        manifest: ModpackManifest
        currentVersion?: string
      }>,
    export: (params: {
      instanceId: string; name: string; version: string; description: string
      changelog: string; repoName: string; githubToken: string
      minecraft: string; modloader: string; modloaderVersion?: string
      selectedPaths: string[]; accessKey?: string
      gameOptions?: { controls: 'default' | 'mine'; settings: 'default' | 'mine'; groups?: Partial<Record<'video' | 'sound' | 'language' | 'input' | 'other', boolean>>; activePacks: boolean }; serverList?: boolean
      protection?: import('../shared/types').ModpackProtection
      includeJava?: boolean
      forceUpdate?: boolean
      requireLauncher?: boolean
    }) => ipcRenderer.invoke('modpacks:export', params) as Promise<string>,
    // Qué se puede exportar, explicado (modo fácil)
    exportHistory: (instanceId: string, repoName: string) => ipcRenderer.invoke('modpacks:export-history', instanceId, repoName) as Promise<string[]>,
    exportConfigGet: (instanceId: string) => ipcRenderer.invoke('modpacks:export-config-get', instanceId) as Promise<unknown | null>,
    exportConfigSave: (instanceId: string, config: unknown) => ipcRenderer.invoke('modpacks:export-config-save', instanceId, config) as Promise<void>,
    exportPlan: (instanceId: string) => ipcRenderer.invoke('modpacks:export-plan', instanceId) as Promise<{
      categories: { path: string; label: string; hint: string; size: number; files: number; group: 'content' | 'world' | 'personal' }[]
      worlds: { name: string; path: string; size: number }[]
      options: { exists: boolean; keybinds: number; activePacks: number }
      hasServerList: boolean
    }>,
    onExportProgress: (cb: (p: { message: string; current: number; total: number; detail?: import('../shared/types').OpDetail }) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, p: { message: string; current: number; total: number; detail?: import('../shared/types').OpDetail }) => cb(p)
      ipcRenderer.on('modpacks:export-progress', handler)
      return () => { ipcRenderer.removeListener('modpacks:export-progress', handler) }
    },
    getPublished: () => ipcRenderer.invoke('modpacks:get-published'),
    deletePublished: (id: string) => ipcRenderer.invoke('modpacks:delete-published', id)
  },

  // Modrinth
  modrinth: {
    search: (query: string, mcVersion: string, loader: string, categories: string[], environment: string, projectType?: string, limit?: number, offset?: number, index?: string) =>
      ipcRenderer.invoke('modrinth:search', query, mcVersion, loader, categories, environment, projectType ?? 'mod', limit ?? 20, offset ?? 0, index ?? 'relevance') as Promise<any>,
    getVersions: (projectId: string, mcVersion: string, loader: string, channel?: 'all' | 'stable') =>
      ipcRenderer.invoke('modrinth:get-versions', projectId, mcVersion, loader, channel ?? 'all') as Promise<any[]>,
    installMod: (instanceId: string, fileUrl: string, filename: string, subFolder?: string) =>
      ipcRenderer.invoke('modrinth:install-mod', instanceId, fileUrl, filename, subFolder) as Promise<void>,
    getCategories: (projectType?: string) =>
      ipcRenderer.invoke('modrinth:get-categories', projectType) as Promise<any[]>,
    getInstalledIds: (instanceId: string, subFolder?: string, extensions?: string[]) =>
      ipcRenderer.invoke('modrinth:get-installed-ids', instanceId, subFolder, extensions) as Promise<string[]>,
    getInstalledIcons: (instanceId: string, subFolder?: string, extensions?: string[]) =>
      ipcRenderer.invoke('modrinth:get-installed-icons', instanceId, subFolder, extensions) as Promise<Record<string, string | null>>,
    getInstalledInfo: (instanceId: string, subFolder: string, extensions: string[]) =>
      ipcRenderer.invoke('modrinth:get-installed-info', instanceId, subFolder, extensions) as Promise<Record<string, { name: string | null; iconUrl: string | null }>>,
    getInstalledModsMeta: (instanceId: string, mcVersion: string, loader: string, subFolder?: string, extensions?: string[], force?: boolean) =>
      ipcRenderer.invoke('modrinth:get-installed-mods-meta', instanceId, mcVersion, loader, subFolder, extensions, force) as Promise<Record<string, InstalledMeta>>,
    getProject: (projectId: string) =>
      ipcRenderer.invoke('modrinth:get-project', projectId) as Promise<any>,
    getMembers: (projectId: string) =>
      ipcRenderer.invoke('modrinth:get-members', projectId) as Promise<{ username: string; avatarUrl: string | null; role: string }[]>,
    getProjects: (projectIds: string[]) =>
      ipcRenderer.invoke('modrinth:get-projects', projectIds) as Promise<any[]>,
    getProjectVersion: (projectId: string, mcVersion: string, loader: string, channel?: 'all' | 'stable') =>
      ipcRenderer.invoke('modrinth:get-project-version', projectId, mcVersion, loader, channel ?? 'all') as Promise<any | null>,
    installMrpack: (instanceId: string, mrpackUrl: string) =>
      ipcRenderer.invoke('modrinth:install-mrpack', instanceId, mrpackUrl) as Promise<{ minecraft?: string; modloader?: string; modloaderVersion?: string } | undefined>,
  },

  // CurseForge
  curseforge: {
    search: (opts: { query: string; gameVersion?: string; classId: number; sortField?: number; offset?: number; modLoaderType?: number; categoryId?: number }) =>
      ipcRenderer.invoke('curseforge:search', opts) as Promise<any>,
    getMod: (modId: number) =>
      ipcRenderer.invoke('curseforge:get-mod', modId) as Promise<any>,
    getModDescription: (modId: number) =>
      ipcRenderer.invoke('curseforge:get-mod-description', modId) as Promise<any>,
    getFiles: (modId: number, gameVersion: string | undefined, modLoaderType: number | undefined) =>
      ipcRenderer.invoke('curseforge:get-files', modId, gameVersion, modLoaderType) as Promise<any>,
    getCategories: (classId: number) =>
      ipcRenderer.invoke('curseforge:get-categories', classId) as Promise<any>,
    installModpack: (instanceId: string, modId: number, fileId: number) =>
      ipcRenderer.invoke('curseforge:install-modpack', instanceId, modId, fileId) as Promise<any>,
    installMod: (instanceId: string, modId: number, fileId: number, subFolder?: string) =>
      ipcRenderer.invoke('curseforge:install-mod', instanceId, modId, fileId, subFolder) as Promise<string>,
    /** Enlace de descarga, o null si el autor no permite bajarlo fuera de CurseForge. */
    getMods: (modIds: number[]) => ipcRenderer.invoke('curseforge:get-mods', modIds) as Promise<any[]>,
    fileChangelog: (modId: number, fileId: number) => ipcRenderer.invoke('curseforge:file-changelog', modId, fileId) as Promise<string>,
    fileUrl: (modId: number, fileId: number) =>
      ipcRenderer.invoke('curseforge:file-url', modId, fileId) as Promise<string | null>,
  },

  // Settings
  settings: {
    get: () => ipcRenderer.invoke('settings:get') as Promise<Settings>,
    set: (data: Partial<Settings>) => ipcRenderer.invoke('settings:set', data)
  },

  // Progress events
  onProgress: (cb: (progress: DownloadProgress) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, data: DownloadProgress) => cb(data)
    ipcRenderer.on('progress', handler)
    return () => { ipcRenderer.removeListener('progress', handler) }
  },

  // Java
  java: {
    check: (mcVersion: string) =>
      ipcRenderer.invoke('java:check', mcVersion) as Promise<{
        found: boolean
        path?: string
        version?: number
        required: number
        managed: boolean
      }>,
    ensure: (mcVersion: string) => ipcRenderer.invoke('java:ensure', mcVersion) as Promise<string>
  },

  // System
  system: {
    getRam: () => ipcRenderer.invoke('system:get-ram') as Promise<number>,
    getDisplayHz: () => ipcRenderer.invoke('system:get-display-hz') as Promise<number>,
    getDisplays: () => ipcRenderer.invoke('system:get-displays') as Promise<{ id: number; label: string; bounds: { x: number; y: number; width: number; height: number }; isPrimary: boolean }[]>
  },

  // App updater
  updater: {
    check: () =>
      ipcRenderer.invoke('updater:check') as Promise<{
        hasUpdate: boolean
        currentVersion: string
        manifest?: {
          version: string
          releaseNotes?: string
          date?: string
          files: { win32?: string; darwin?: string; linux?: string }
        }
      }>,
    openDownload: (manifest: {
      version: string
      files: { win32?: string; darwin?: string; linux?: string }
    }) => ipcRenderer.invoke('updater:open-download', manifest),
    downloadAndInstall: (manifest: {
      version: string
      files: { win32?: string; darwin?: string; linux?: string }
    }) => ipcRenderer.invoke('updater:download-and-install', manifest) as Promise<void>,
    onDownloadProgress: (cb: (pct: number) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, pct: number) => cb(pct)
      ipcRenderer.on('updater:download-progress', handler)
      return () => { ipcRenderer.removeListener('updater:download-progress', handler) }
    }
  },

  // Player skin
  skin: {
    getHead: (uuid: string) => ipcRenderer.invoke('skin:get-head', uuid) as Promise<string | null>,
    getTexture: (uuid: string) => ipcRenderer.invoke('skin:get-texture', uuid) as Promise<{ skin: string; cape: string | null; model: 'classic' | 'slim' } | null>,
    getProfileCapes: (accessToken: string) => ipcRenderer.invoke('skin:get-profile-capes', accessToken) as Promise<{ id: string; state: string; url: string; alias: string; texture: string | null }[]>,
    equipCape: (accessToken: string, capeId: string) => ipcRenderer.invoke('skin:equip-cape', accessToken, capeId) as Promise<void>,
    removeCape: (accessToken: string) => ipcRenderer.invoke('skin:remove-cape', accessToken) as Promise<void>,
  },

  // Skin library + browser
  skins: {
    listLibrary: () => ipcRenderer.invoke('skins:list-library') as Promise<{ id: string; name: string; model: 'classic' | 'slim'; data: string; addedAt: string }[]>,
    saveToLibrary: (entry: { name: string; model: 'classic' | 'slim'; data: string }) => ipcRenderer.invoke('skins:save-to-library', entry) as Promise<{ id: string; name: string; model: 'classic' | 'slim'; data: string; addedAt: string }>,
    updateLibrary: (entry: { id: string; name: string; model: 'classic' | 'slim'; data?: string }) => ipcRenderer.invoke('skins:update-library', entry) as Promise<{ id: string; name: string; model: 'classic' | 'slim'; data: string; addedAt: string }>,
    deleteFromLibrary: (id: string) => ipcRenderer.invoke('skins:delete-from-library', id) as Promise<void>,
    pickFile: () => ipcRenderer.invoke('skins:pick-file') as Promise<string | null>,
    apply: (accountId: string, skinBase64: string, model: 'classic' | 'slim') => ipcRenderer.invoke('skins:apply', accountId, skinBase64, model) as Promise<void>,
    searchSkindex: (query: string, page: number) => ipcRenderer.invoke('skins:search-skindex', query, page) as Promise<{ id: string; name: string; renderUrl: string }[]>,
    fetchSkinPng: (skinId: string, renderUrl?: string) => ipcRenderer.invoke('skins:fetch-skin-png', skinId, renderUrl) as Promise<string>,
    getDefaults: () => ipcRenderer.invoke('skins:get-defaults') as Promise<{ name: string; model: 'classic' | 'slim'; data: string }[]>
  },

  // Announcements
  announcements: {
    fetch: () => ipcRenderer.invoke('announcements:fetch') as Promise<{
      id: string
      type: 'update' | 'info' | 'warning' | 'event' | 'sponsor'
      title: string
      summary: string
      date: string
      imageUrl: string | null
      linkUrl: string | null
      linkLabel: string | null
    }[]>
  },

  // Admin
  admin: {
    publishAnnouncements: (announcements: {
      id: string; type: string; title: string; summary: string
      date: string; imageUrl: string | null; linkUrl: string | null; linkLabel: string | null
      active?: boolean
    }[]) => ipcRenderer.invoke('admin:publish-announcements', announcements) as Promise<void>,
    setVisibility: (id: string, active: boolean) => ipcRenderer.invoke('admin:set-visibility', id, active) as Promise<void>
  },

  // Status
  status: {
    check: () => ipcRenderer.invoke('status:check') as Promise<{ id: string; name: string; url: string; status: 'up' | 'down'; latency: number }[]>,
    checkServer: (host: string, port: number) => ipcRenderer.invoke('status:check-server', host, port) as Promise<{ online: boolean; latency: number; players?: { online: number; max: number }; version?: string }>
  },

  // Texture export
  textures: {
    saveToFolder: (files: { name: string; dataUrl: string }[]) =>
      ipcRenderer.invoke('textures:save-to-folder', files) as Promise<string | null>,
  },

  // AI crash/log analysis
  ai: {
    analyze: (content: string, type: 'crash' | 'log', configId: string) =>
      ipcRenderer.invoke('ai:analyze', content, type, configId) as Promise<string>,
    listModels: (config: { provider: AIConfig['provider']; apiKey?: string; ollamaUrl?: string }) =>
      ipcRenderer.invoke('ai:list-models', config) as Promise<{ id: string; label: string }[]>,
  },

  // Chat con la IA dentro del launcher y cuenta de ChatGPT
  aiChat: {
    engines: () => ipcRenderer.invoke('ai-chat:engines') as Promise<AiEngine[]>,
    open: (instanceId: string | null, engine: string) => ipcRenderer.invoke('ai-chat:open', instanceId, engine) as Promise<string>,
    send: (chatId: string, engine: string, text: string, attachment?: { name: string; text: string }) =>
      ipcRenderer.invoke('ai-chat:send', chatId, engine, text, attachment) as Promise<AiChatReply>,
    run: (chatId: string, proposalId: string) => ipcRenderer.invoke('ai-chat:run', chatId, proposalId) as Promise<{ ok: boolean; text: string }>,
    stop: (chatId: string) => ipcRenderer.invoke('ai-chat:stop', chatId) as Promise<void>,
    close: (chatId: string) => ipcRenderer.invoke('ai-chat:close', chatId) as Promise<void>,
    onEvent: (cb: (e: { chatId: string; delta?: string; status?: string }) => void) => {
      const h = (_e: unknown, e: { chatId: string; delta?: string; status?: string }): void => cb(e)
      ipcRenderer.on('ai-chat:event', h)
      return () => { ipcRenderer.removeListener('ai-chat:event', h) }
    },
    chatgptStatus: () => ipcRenderer.invoke('ai-account:chatgpt-status') as Promise<{ installed: boolean; connected: boolean; email?: string; plan?: string }>,
    chatgptLogin: () => ipcRenderer.invoke('ai-account:chatgpt-login') as Promise<{ installed: boolean; connected: boolean; email?: string; plan?: string }>,
    chatgptCancel: () => ipcRenderer.invoke('ai-account:chatgpt-cancel') as Promise<void>,
  },

  // Friends
  friends: {
    list: () => ipcRenderer.invoke('friends:list') as Promise<Friend[]>,
    add: (friend: Friend) => ipcRenderer.invoke('friends:add', friend) as Promise<void>,
    remove: (uuid: string) => ipcRenderer.invoke('friends:remove', uuid) as Promise<void>,
    lookup: (username: string) => ipcRenderer.invoke('friends:lookup', username) as Promise<{ uuid: string; username: string } | null>,
  },

  // .fpack file install
  fpack: {
    onOpen: (cb: (filePath: string) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, p: string) => cb(p)
      ipcRenderer.on('fpack:open', handler)
      return () => { ipcRenderer.removeListener('fpack:open', handler) }
    },
    readManifest: (filePath: string) =>
      ipcRenderer.invoke('fpack:read-manifest', filePath) as Promise<ModpackManifest>,
    import: (filePath: string, instanceName: string, accountId?: string) =>
      ipcRenderer.invoke('fpack:import', filePath, instanceName, accountId) as Promise<import('../shared/types').Instance>,
    onProgress: (cb: (data: { current: number; total: number; message: string }) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, d: { current: number; total: number; message: string }) => cb(d)
      ipcRenderer.on('fpack:progress', handler)
      return () => { ipcRenderer.removeListener('fpack:progress', handler) }
    },
    choosePath: (instanceId: string) =>
      ipcRenderer.invoke('fpack:choose-path', instanceId) as Promise<string | null>,
    saveTo: (instanceId: string, outputPath: string, manifest?: ModpackManifest, modpackUrl?: string, accessKey?: string) =>
      ipcRenderer.invoke('fpack:save-to', instanceId, outputPath, manifest, modpackUrl, accessKey) as Promise<void>,
    onSaveProgress: (cb: (data: { message: string; current: number; total: number }) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, d: { message: string; current: number; total: number }) => cb(d)
      ipcRenderer.on('fpack:save-progress', handler)
      return () => { ipcRenderer.removeListener('fpack:save-progress', handler) }
    },
    browse: () => ipcRenderer.invoke('fpack:browse') as Promise<string | null>,
  },

  // QR utilities
  qr: {
    saveImage: (dataUrl: string, suggestedName: string) =>
      ipcRenderer.invoke('qr:save-image', dataUrl, suggestedName) as Promise<string | null>,
  },

  /**
   * Peticiones que llegan al abrir la app (doble clic en un .fpack, accesos directos
   * de instancia…). `ready` avisa de que ya se escucha y devuelve las que llegaron
   * antes; las siguientes llegan por `on`.
   */
  launchRequests: {
    ready: () => ipcRenderer.invoke('inbox:ready') as Promise<{ channel: string; args: unknown[] }[]>,
    onShortcutUpdate: (cb: (info: ShortcutUpdateInfo) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, info: ShortcutUpdateInfo) => cb(info)
      ipcRenderer.on('instance-shortcut:update', handler)
      return () => { ipcRenderer.removeListener('instance-shortcut:update', handler) }
    },
    onShortcutError: (cb: (info: ShortcutErrorInfo) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, info: ShortcutErrorInfo) => cb(info)
      ipcRenderer.on('instance-shortcut:error', handler)
      return () => { ipcRenderer.removeListener('instance-shortcut:error', handler) }
    },
    /** Enlace modpacklauncher://install?url=…: abrir la ventana de instalar ese modpack */
    onInstallUrl: (cb: (req: { url: string; shortcut: boolean }) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, req: { url: string; shortcut: boolean }) => cb(req)
      ipcRenderer.on('modpack:install-url', handler)
      return () => { ipcRenderer.removeListener('modpack:install-url', handler) }
    },
  },

  // Deep link events from main process (modpacklauncher:// protocol)
  onDeepLink: (cb: (action: string, params: Record<string, string>) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, action: string, params: Record<string, string>) => cb(action, params)
    ipcRenderer.on('deep-link', handler)
    return () => { ipcRenderer.removeListener('deep-link', handler) }
  },

  ftp: {
    /** Subir (sources: rutas locales), descargar o borrar (sources: entradas del servidor). Devuelve el id */
    transfer: (kind: 'up' | 'down' | 'delete', sources: { path: string; isDir?: boolean; size?: number }[], dest: string) =>
      ipcRenderer.invoke('ftp:transfer', kind, sources, dest) as Promise<string>,
    transfers: () => ipcRenderer.invoke('ftp:transfers') as Promise<TransferJobState[]>,
    /** De qué lado hace falta cada .jar de este equipo (para avisar de los mods solo de cliente) */
    localJarSides: (paths: string[]) => ipcRenderer.invoke('ftp:local-jar-sides', paths) as Promise<{ path: string; title?: string; clientSide?: string; serverSide?: string }[]>,
    cancelTransfer: (id: string) => ipcRenderer.invoke('ftp:transfer-cancel', id) as Promise<void>,
    clearTransfers: () => ipcRenderer.invoke('ftp:transfers-clear') as Promise<void>,
    onTransfers: (cb: (jobs: TransferJobState[]) => void) => {
      const h = (_e: unknown, jobs: TransferJobState[]): void => cb(jobs)
      ipcRenderer.on('ftp:transfers', h)
      return () => { ipcRenderer.removeListener('ftp:transfers', h) }
    },
    sites: () => ipcRenderer.invoke('ftp:sites') as Promise<FtpSiteSummary[]>,
    saveSite: (input: FtpSiteInput) => ipcRenderer.invoke('ftp:save-site', input) as Promise<string>,
    deleteSite: (id: string) => ipcRenderer.invoke('ftp:delete-site', id) as Promise<void>,
    connect: (siteId: string, password?: string) => ipcRenderer.invoke('ftp:connect', siteId, password) as Promise<{ cwd: string }>,
    disconnect: () => ipcRenderer.invoke('ftp:disconnect') as Promise<void>,
    status: () => ipcRenderer.invoke('ftp:status') as Promise<FtpConnectionState>,
    reconnect: () => ipcRenderer.invoke('ftp:reconnect') as Promise<boolean>,
    onConnection: (cb: (s: FtpConnectionState) => void) => listen('ftp:connection', cb),
    paneOpen: (side: 'local' | 'remote') => ipcRenderer.invoke('ftp:pane-open', side) as Promise<void>,
    paneClose: (side: 'local' | 'remote') => ipcRenderer.invoke('ftp:pane-close', side) as Promise<void>,
    paneState: () => ipcRenderer.invoke('ftp:pane-state') as Promise<{ local: boolean; remote: boolean }>,
    onPaneState: (cb: (s: { local: boolean; remote: boolean }) => void) => listen('ftp:pane-state', cb),
    paneDirSet: (side: 'local' | 'remote', dir: string) => ipcRenderer.invoke('ftp:pane-dir-set', side, dir) as Promise<void>,
    paneDirs: () => ipcRenderer.invoke('ftp:pane-dirs') as Promise<{ local: string; remote: string }>,
    onPaneDirs: (cb: (d: { local: string; remote: string }) => void) => listen('ftp:pane-dirs', cb),
    dragSet: (payload: unknown) => ipcRenderer.invoke('ftp:drag-set', payload) as Promise<void>,
    dragGet: () => ipcRenderer.invoke('ftp:drag-get') as Promise<unknown>,
    onDrag: (cb: (payload: unknown) => void) => listen('ftp:drag', cb),
    notifyChanged: (change: { side: 'local' | 'remote'; dir: string; names?: string[] }) => ipcRenderer.invoke('ftp:notify-changed', change) as Promise<void>,
    onChanged: (cb: (c: { side: 'local' | 'remote'; dir: string; names?: string[] }) => void) => listen('ftp:changed', cb),
    log: (kind: 'info' | 'ok' | 'error', text: string) => ipcRenderer.invoke('ftp:log', { kind, text }) as Promise<void>,
    onLog: (cb: (l: { kind: 'info' | 'ok' | 'error'; text: string; t: number }) => void) => listen('ftp:log', cb),
    list: (dir: string) => ipcRenderer.invoke('ftp:list', dir) as Promise<RemoteEntry[]>,
    download: (remote: string, localDir: string, entry: RemoteEntry) => ipcRenderer.invoke('ftp:download', remote, localDir, entry) as Promise<string>,
    upload: (localPath: string, remoteDir: string) => ipcRenderer.invoke('ftp:upload', localPath, remoteDir) as Promise<string>,
    remove: (target: string, isDir: boolean) => ipcRenderer.invoke('ftp:remove', target, isDir) as Promise<void>,
    rename: (from: string, to: string) => ipcRenderer.invoke('ftp:rename', from, to) as Promise<void>,
    mkdir: (target: string) => ipcRenderer.invoke('ftp:mkdir', target) as Promise<void>,
    localList: (dir: string) => ipcRenderer.invoke('ftp:local-list', dir) as Promise<LocalEntry[]>,
    localParent: (dir: string) => ipcRenderer.invoke('ftp:local-parent', dir) as Promise<string>,
    localJoin: (dir: string, name: string) => ipcRenderer.invoke('ftp:local-join', dir, name) as Promise<string>,
    localStart: () => ipcRenderer.invoke('ftp:local-start') as Promise<string>,
    localHome: () => ipcRenderer.invoke('ftp:local-home') as Promise<string>,
    readText: (remote: string) => ipcRenderer.invoke('ftp:read-text', remote) as Promise<string>,
    writeText: (remote: string, content: string) => ipcRenderer.invoke('ftp:write-text', remote, content) as Promise<void>,
    localReadText: (file: string) => ipcRenderer.invoke('ftp:local-read-text', file) as Promise<string>,
    localWriteText: (file: string, content: string) => ipcRenderer.invoke('ftp:local-write-text', file, content) as Promise<void>,
    localMkdir: (dir: string) => ipcRenderer.invoke('ftp:local-mkdir', dir) as Promise<void>,
    localRename: (from: string, to: string) => ipcRenderer.invoke('ftp:local-rename', from, to) as Promise<void>,
    localTrash: (target: string) => ipcRenderer.invoke('ftp:local-trash', target) as Promise<void>,
    localReveal: (target: string) => ipcRenderer.invoke('ftp:local-reveal', target) as Promise<void>,
    pickLocalDir: (defaultPath: string) => ipcRenderer.invoke('ftp:pick-local-dir', defaultPath) as Promise<string | null>,
    downloadsDir: () => ipcRenderer.invoke('ftp:downloads-dir') as Promise<string>,
    readImage: (remote: string) => ipcRenderer.invoke('ftp:read-image', remote) as Promise<string>,
    writeBytes: (side: 'local' | 'remote', file: string, data: Uint8Array) => ipcRenderer.invoke('ftp:write-bytes', side, file, data) as Promise<void>,
    pickImage: () => ipcRenderer.invoke('ftp:pick-image') as Promise<string | null>,
    readOptional: (side: 'local' | 'remote', file: string, as: 'text' | 'image') => ipcRenderer.invoke('ftp:read-optional', side, file, as) as Promise<string | null>,
    localReadImage: (file: string) => ipcRenderer.invoke('ftp:local-read-image', file) as Promise<string>,
    serverDetect: (root: string, force?: boolean) => ipcRenderer.invoke('ftp:server-detect', root, force) as Promise<ServerInfo>,
    serverSetOverride: (override: ServerOverride | null) => ipcRenderer.invoke('ftp:server-set-override', override) as Promise<void>,
    serverListJars: (folder: string) => ipcRenderer.invoke('ftp:server-list-jars', folder) as Promise<RemoteEntry[]>,
    serverIdentify: (folder: string, minecraft: string, loaders: string) =>
      ipcRenderer.invoke('ftp:server-identify', folder, minecraft, loaders) as Promise<Record<string, ServerJarMeta>>,
    serverInstall: (url: string, filename: string, folder: string, sha1?: string) =>
      ipcRenderer.invoke('ftp:server-install', url, filename, folder, sha1) as Promise<string>,
    onIdentifyProgress: (cb: (p: { folder: string; done: number; total: number }) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, p: { folder: string; done: number; total: number }) => cb(p)
      ipcRenderer.on('ftp:identify-progress', handler)
      return () => { ipcRenderer.removeListener('ftp:identify-progress', handler) }
    }
  },

  bedrock: {
    status: () => ipcRenderer.invoke('bedrock:status') as Promise<BedrockStatus>,
    launch: (edition: BedrockEdition) => ipcRenderer.invoke('bedrock:launch', edition) as Promise<void>,
    store: (edition: BedrockEdition, updates?: boolean) => ipcRenderer.invoke('bedrock:store', edition, updates) as Promise<void>,
    owned: (accountId: string) => ipcRenderer.invoke('bedrock:owned', accountId) as Promise<boolean | null>,
    // Ventana con resolución fija (pantallas raras, OBS)
    windowGet: () => ipcRenderer.invoke('bedrock:window-get') as Promise<BedrockWindowSettings>,
    windowSet: (s: BedrockWindowSettings) => ipcRenderer.invoke('bedrock:window-set', s) as Promise<BedrockWindowSettings>,
    windowApply: (s: BedrockWindowSettings) => ipcRenderer.invoke('bedrock:window-apply', s) as Promise<{ ok: boolean; message: string; clientWidth?: number; clientHeight?: number }>,
    onWindow: (cb: (r: { ok: boolean; message: string }) => void) => {
      const h = (_e: unknown, r: { ok: boolean; message: string }): void => cb(r)
      ipcRenderer.on('bedrock:window', h)
      return () => { ipcRenderer.removeListener('bedrock:window', h) }
    },
  },

  mc: {
    textures: (keys: string[]) => ipcRenderer.invoke('mc:textures', keys) as Promise<Record<string, string | null>>,
    /** Cómo dibujar cada objeto (plano o en 3D), resuelto con los modelos del juego */
    itemRenders: (ids: string[]) => ipcRenderer.invoke('mc:item-renders', ids) as Promise<Record<string, ItemRender | null>>,
    /** Textos del juego en el idioma del launcher */
    lang: () => ipcRenderer.invoke('mc:lang') as Promise<Record<string, string>>,
    advancements: () => ipcRenderer.invoke('mc:advancements') as Promise<AdvancementDef[]>,
  },

  /** Estudio de modelos de WinterTales (solo la cuenta del dueño; el proceso principal lo comprueba) */
  horizonMods: {
    index: (force?: boolean): Promise<HorizonModProject[]> => ipcRenderer.invoke('horizon-mods:index', force),
    installed: (instanceId: string): Promise<HorizonModInstalled[]> => ipcRenderer.invoke('horizon-mods:installed', instanceId),
    install: (instanceId: string, id: string, version?: string): Promise<HorizonModInstalled> => ipcRenderer.invoke('horizon-mods:install', instanceId, id, version),
    remove: (instanceId: string, id: string): Promise<void> => ipcRenderer.invoke('horizon-mods:remove', instanceId, id),
    toggle: (instanceId: string, id: string, on: boolean): Promise<void> => ipcRenderer.invoke('horizon-mods:toggle', instanceId, id, on),
  },
  studio: {
    layersGet: (ref: string): Promise<unknown> => ipcRenderer.invoke('studio:layers-get', ref),
    layersSet: (ref: string, data: unknown): Promise<void> => ipcRenderer.invoke('studio:layers-set', ref, data),
    thumbGet: (id: string, stamp: string): Promise<string | null> => ipcRenderer.invoke('studio:thumb-get', id, stamp),
    thumbSet: (id: string, stamp: string, url: string): Promise<void> => ipcRenderer.invoke('studio:thumb-set', id, stamp, url),
    project: () => ipcRenderer.invoke('studio:project') as Promise<StudioProject>,
    setProject: (dir: string) => ipcRenderer.invoke('studio:set-project', dir) as Promise<StudioProject>,
    pickProject: () => ipcRenderer.invoke('studio:pick-project') as Promise<string | null>,
    setTestInstance: (id: string | null) => ipcRenderer.invoke('studio:set-test-instance', id) as Promise<void>,
    list: () => ipcRenderer.invoke('studio:list') as Promise<StudioModelEntry[]>,
    readModel: (id: string) => ipcRenderer.invoke('studio:read-model', id) as Promise<string>,
    readVanillaModel: (ref: string) => ipcRenderer.invoke('studio:read-vanilla-model', ref) as Promise<string | null>,
    readTexture: (ref: string) => ipcRenderer.invoke('studio:read-texture', ref) as Promise<StudioTexture | null>,
    listTextures: () => ipcRenderer.invoke('studio:list-textures') as Promise<string[]>,
    /** Qué scripts de tools/ generan cada textura del mod */
    generatedBy: (refs: string[]) => ipcRenderer.invoke('studio:generated-by', refs) as Promise<Record<string, { scripts: string[]; handEdited: boolean }>>,
    saveModel: (id: string, json: string, opts?: { handEdited?: boolean }) => ipcRenderer.invoke('studio:save-model', id, json, opts) as Promise<{ backup: string | null }>,
    saveTexture: (ref: string, pngBase64: string, opts?: { handEdited?: boolean }) => ipcRenderer.invoke('studio:save-texture', ref, pngBase64, opts) as Promise<{ backup: string | null }>,
    draftGet: (id: string) => ipcRenderer.invoke('studio:draft-get', id) as Promise<{ savedAt: number; data: unknown } | null>,
    draftSet: (id: string, data: unknown) => ipcRenderer.invoke('studio:draft-set', id, data) as Promise<void>,
    draftClear: (id: string) => ipcRenderer.invoke('studio:draft-clear', id) as Promise<void>,
    testInGame: (models: string[], textures: string[]) => ipcRenderer.invoke('studio:test-in-game', models, textures) as Promise<{ instance: string; pack: string; files: number }>,
  },

  /** Archivos de región (.mca) del editor de mundos */
  region: {
    /** Devuelve la ruta local con la que trabajar (los del servidor se bajan a una copia) */
    open: (side: 'local' | 'remote', file: string) => ipcRenderer.invoke('region:open', side, file) as Promise<string>,
    list: (local: string) => ipcRenderer.invoke('region:list', local) as Promise<{ size: number; chunks: RegionChunkInfo[] }>,
    read: (local: string, index: number) => ipcRenderer.invoke('region:read', local, index) as Promise<NbtDocument & { regionCompression: number }>,
    write: (local: string, index: number, doc: NbtDocument, compression: number) => ipcRenderer.invoke('region:write', local, index, doc, compression) as Promise<void>,
    delete: (local: string, indices: number[]) => ipcRenderer.invoke('region:delete', local, indices) as Promise<void>,
  },

  world: {
    layout: (worldDir: string) => ipcRenderer.invoke('world:layout', worldDir) as Promise<WorldLayout>,
    players: (worldDir: string) => ipcRenderer.invoke('world:players', worldDir) as Promise<WorldPlayer[]>,
    premiumUuid: (name: string) => ipcRenderer.invoke('world:premium-uuid', name) as Promise<{ uuid: string; name: string } | null>,
    offlineUuid: (name: string) => ipcRenderer.invoke('world:offline-uuid', name) as Promise<string>,
    readAdvancements: (worldDir: string, uuid: string) => ipcRenderer.invoke('world:advancements-read', worldDir, uuid) as Promise<AdvancementProgress>,
    writeAdvancements: (worldDir: string, uuid: string, data: AdvancementProgress) => ipcRenderer.invoke('world:advancements-write', worldDir, uuid, data) as Promise<void>,
    /** Pasa lo de un jugador a otro; areas vacío = todo. Copia antes lo del destino a <mundo>/fport1-backups */
    transfer: (worldDir: string, from: string, to: string, areas: TransferArea[], toName?: string) =>
      ipcRenderer.invoke('world:transfer', worldDir, from, to, areas, toName) as Promise<{ backup: string; created: boolean; done: TransferArea[] }>,
    /** Quitar los chunks con menos de minInhabited ticks de jugador cerca; dryRun solo cuenta. Sin dryRun hace antes un zip del mundo en backupDir */
    prune: (worldDir: string, opts: { minInhabited: number; dryRun: boolean; backupDir?: string }) =>
      ipcRenderer.invoke('world:prune', worldDir, opts) as Promise<{ dryRun: boolean; backup: string | null; dims: { dim: string; regions: number; chunks: number; remove: number; unknown: number; bytesBefore: number; bytesAfter: number }[] }>,
    /** Lo mismo en el mundo de un servidor conectado (la ruta es la del servidor) */
    remote: {
      layout: (world: string) => ipcRenderer.invoke('world:remote-layout', world) as Promise<WorldLayout>,
      players: (world: string) => ipcRenderer.invoke('world:remote-players', world) as Promise<WorldPlayer[]>,
      readAdvancements: (world: string, uuid: string) => ipcRenderer.invoke('world:remote-advancements-read', world, uuid) as Promise<AdvancementProgress>,
      writeAdvancements: (world: string, uuid: string, data: AdvancementProgress) => ipcRenderer.invoke('world:remote-advancements-write', world, uuid, data) as Promise<void>,
      transfer: (world: string, from: string, to: string, areas: TransferArea[], toName?: string) =>
        ipcRenderer.invoke('world:remote-transfer', world, from, to, areas, toName) as Promise<{ backup: string; created: boolean; done: TransferArea[] }>,
    },
  },

  assist: {
    hostStart: (instanceId: string) => ipcRenderer.invoke('assist:host-start', instanceId) as Promise<AssistInstanceInfo>,
    hostStop: () => ipcRenderer.invoke('assist:host-stop') as Promise<void>,
    hostOp: (op: string, args: Record<string, unknown>) => ipcRenderer.invoke('assist:host-op', op, args) as Promise<unknown>,
    helperStart: (info: AssistInstanceInfo, hostName: string) => ipcRenderer.invoke('assist:helper-start', info, hostName) as Promise<void>,
    helperClosed: () => ipcRenderer.invoke('assist:helper-closed') as Promise<void>,
    onCall: (cb: (c: { id: string; op: string; args: Record<string, unknown> }) => void) => listen('assist:call', cb),
    reply: (reply: { id: string; ok: boolean; result?: unknown; error?: string }) => ipcRenderer.send('assist:reply', reply),
    onHangup: (cb: () => void) => listen('assist:hangup', cb)
  },

  nbt: {
    readRemote: (remote: string) => ipcRenderer.invoke('nbt:read-remote', remote) as Promise<NbtDocument>,
    writeRemote: (remote: string, doc: NbtDocument) => ipcRenderer.invoke('nbt:write-remote', remote, doc) as Promise<void>,
    readLocal: (file: string) => ipcRenderer.invoke('nbt:read-local', file) as Promise<NbtDocument>,
    writeLocal: (file: string, doc: NbtDocument) => ipcRenderer.invoke('nbt:write-local', file, doc) as Promise<void>
  },

  modelOverrides: {
    get: () => ipcRenderer.invoke('models:overrides-get') as Promise<Record<string, unknown>>,
    set: (data: Record<string, unknown>) => ipcRenderer.invoke('models:overrides-set', data) as Promise<void>
  },

  storage: {
    scan: () => ipcRenderer.invoke('storage:scan') as Promise<StorageScanProgress>,
    children: (rel: string) => ipcRenderer.invoke('storage:children', rel) as Promise<StorageChild[]>,
    disk: () => ipcRenderer.invoke('storage:disk') as Promise<DiskInfo>,
    open: (rel?: string) => ipcRenderer.invoke('storage:open', rel) as Promise<void>,
    reveal: (rel: string) => ipcRenderer.invoke('storage:reveal', rel) as Promise<void>,
    delete: (rel: string) => ipcRenderer.invoke('storage:delete', rel) as Promise<void>,
    onScanProgress: (cb: (p: StorageScanProgress) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, p: StorageScanProgress) => cb(p)
      ipcRenderer.on('storage:scan-progress', handler)
      return () => { ipcRenderer.removeListener('storage:scan-progress', handler) }
    }
  },

  // Botones laterales del ratón. En Windows muchos ratones no los mandan como
  // evento de ratón al DOM, sino como app-command del sistema, así que el
  // proceso principal los reenvía por aquí.
  onNavBack: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('nav:back', handler)
    return () => { ipcRenderer.removeListener('nav:back', handler) }
  },
  onNavForward: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('nav:forward', handler)
    return () => { ipcRenderer.removeListener('nav:forward', handler) }
  },

  // Cancel current operation
  /** opId: la operación de esa tarjeta; sin él, todas */
  cancel: (opId?: string) => ipcRenderer.invoke('operation:cancel', opId) as Promise<void>,

  // Operations panel events
  ops: {
    onUpdate: (cb: (update: Record<string, unknown>) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, data: Record<string, unknown>) => cb(data)
      ipcRenderer.on('ops:update', handler)
      return () => { ipcRenderer.removeListener('ops:update', handler) }
    }
  },

  // Asset browsing (models page)
  assets: {
    sources: () =>
      ipcRenderer.invoke('assets:sources') as Promise<{ versions: AssetSource[]; packs: AssetSource[]; mods: AssetSource[] }>,
    list: (sourceId: string, dir: string) =>
      ipcRenderer.invoke('assets:list', sourceId, dir) as Promise<AssetEntry[]>,
    read: (sourceId: string, filePath: string) =>
      ipcRenderer.invoke('assets:read', sourceId, filePath) as Promise<string | null>,
  },

  // macOS tools
  tools: {
    checkVlc: () => ipcRenderer.invoke('tools:check-vlc') as Promise<boolean>,
    getArch: () => ipcRenderer.invoke('tools:get-arch') as Promise<string>,
    installVlc: (arch: 'arm64' | 'x64') => ipcRenderer.invoke('tools:install-vlc', arch) as Promise<void>,
  },

  // Launcher console logs
  console: {
    getLogs: () => ipcRenderer.invoke('console:get-logs') as Promise<{ level: string; message: string; at: number }[]>,
    /** Guarda un error de la interfaz en el registro del launcher (también en disco) */
    reportError: (message: string) => ipcRenderer.send('console:renderer-error', message),
    /** Abre la carpeta del registro de errores */
    showErrorsLog: () => ipcRenderer.invoke('console:show-errors-log') as Promise<void>,
    onLog: (cb: (entry: { level: string; message: string; at: number }) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, entry: { level: string; message: string; at: number }) => cb(entry)
      ipcRenderer.on('console:log', handler)
      return () => { ipcRenderer.removeListener('console:log', handler) }
    },
    onHistory: (cb: (entries: { level: string; message: string; at: number }[]) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, entries: { level: string; message: string; at: number }[]) => cb(entries)
      ipcRenderer.on('console:history', handler)
      return () => { ipcRenderer.removeListener('console:history', handler) }
    },
  },

  // Sesión de fport1social, guardada por el proceso principal
  socialSession: {
    /** Si hay una sesión guardada, sin leerla */
    has: () => ipcRenderer.invoke('social-session:has') as Promise<boolean>,
    get: (key: string) => ipcRenderer.invoke('social-session:get', key) as Promise<unknown>,
    set: (key: string, value: unknown) => ipcRenderer.invoke('social-session:set', key, value) as Promise<void>,
    remove: (key: string) => ipcRenderer.invoke('social-session:remove', key) as Promise<void>,
    onChanged: (cb: (key: string, value: unknown) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, key: string, value: unknown) => cb(key, value)
      ipcRenderer.on('social-session:changed', handler)
      return () => { ipcRenderer.removeListener('social-session:changed', handler) }
    }
  },

  // Chat de fport1social: llamadas a la web y descargas de adjuntos
  social: {
    webPost: (endpoint: string, idToken: string, body: unknown) =>
      ipcRenderer.invoke('social:web-post', endpoint, idToken, body) as Promise<{ status: number; data: any }>,
    saveFile: (url: string, name: string) => ipcRenderer.invoke('social:save-file', url, name) as Promise<string | null>,
    downloadTemp: (url: string, filename: string) => ipcRenderer.invoke('fport1:download-temp', url, filename) as Promise<string>
  },

  // Fuentes de contenido sin API propia en el preload (Hangar, Spiget)
  content: {
    getJson: (url: string) => ipcRenderer.invoke('content:get-json', url) as Promise<any>
  },

  // Contexto del modpack para IAs
  aiContext: {
    status: (instanceId: string) => ipcRenderer.invoke('ai-context:status', instanceId) as Promise<{ exists: boolean; generatedAt?: number; mods?: number; stale?: boolean }>,
    prepare: (instanceId: string) => ipcRenderer.invoke('ai-context:prepare', instanceId) as Promise<{ exists: boolean; generatedAt?: number; mods?: number; stale?: boolean }>
  },

  // Cuenta de GitHub para publicar creaciones (la clave se queda en el proceso principal)
  github: {
    status: () => ipcRenderer.invoke('github:status') as Promise<GithubStatus>,
    setToken: (token: string) => ipcRenderer.invoke('github:set-token', token) as Promise<GithubStatus>,
    logout: () => ipcRenderer.invoke('github:logout') as Promise<GithubStatus>,
    deviceStart: () => ipcRenderer.invoke('github:device-start') as Promise<{ userCode: string; verificationUri: string; expiresIn: number }>,
    deviceWait: () => ipcRenderer.invoke('github:device-wait') as Promise<GithubStatus>,
    deviceCancel: () => ipcRenderer.invoke('github:device-cancel') as Promise<void>,
    repos: () => ipcRenderer.invoke('github:repos') as Promise<{ repos: GithubRepo[]; owners: string[] }>,
    createRepo: (input: { owner?: string; name: string; description?: string; private: boolean; license?: string; topics?: string[]; homepage?: string }) =>
      ipcRenderer.invoke('github:create-repo', input) as Promise<GithubRepo>,
    updateRepo: (repo: string, patch: { description?: string; homepage?: string; topics?: string[] }) => ipcRenderer.invoke('github:update-repo', repo, patch) as Promise<void>,
    publishRelease: (input: { repo?: string; tag: string; name: string; body: string; prerelease: boolean; file: { name: string; data: ArrayBuffer; contentType?: string } }) =>
      ipcRenderer.invoke('github:publish-release', input) as Promise<{ repo: string; tag: string; releaseId: number; assetId: number; url: string; htmlUrl: string }>,
    onProgress: (cb: (f: number) => void) => {
      const h = (_e: unknown, f: number): void => cb(f)
      ipcRenderer.on('github:progress', h)
      return () => { ipcRenderer.removeListener('github:progress', h) }
    },
    deleteRelease: (repo: string, releaseId: number, tag: string) => ipcRenderer.invoke('github:delete-release', repo, releaseId, tag) as Promise<void>,
    deleteAsset: (repo: string, assetId: number) => ipcRenderer.invoke('github:delete-asset', repo, assetId) as Promise<void>,
    updateRelease: (repo: string, releaseId: number, patch: { name?: string; body?: string; prerelease?: boolean; tag?: string; oldTag?: string }) => ipcRenderer.invoke('github:update-release', repo, releaseId, patch) as Promise<void>,
    // Lee un archivo a publicar (mod, plugin, modpack o pack) y saca versión, loaders, versiones de Minecraft y dependencias
    analyzeUpload: (fileName: string, data: ArrayBuffer) => ipcRenderer.invoke('fport1:analyze', fileName, data) as Promise<{
      versionNumber?: string; name?: string; loaders: string[]; minecraftRange?: string; gameVersions: string[]
      packFormat?: number; packKind?: 'resource' | 'data'; dependencies: { id: string; type: 'required' | 'optional' }[]; notas: string[]
    }>,
    putMedia: (filePath: string, data: ArrayBuffer, message: string) => ipcRenderer.invoke('github:put-media', filePath, data, message) as Promise<{ url: string; path: string }>,
    deleteMedia: (ghPath: string, message: string) => ipcRenderer.invoke('github:delete-media', ghPath, message) as Promise<void>,
  },

  // La IA trabajando en una instancia a través del launcher
  aiAgent: {
    // Si la IA no está instalada devuelve { missing } con la orden para instalarla en este sistema
    openTerminal: (instanceId: string, tool: AiToolId, question?: { text: string; attachment?: { name: string; text: string } }) => ipcRenderer.invoke('ai:open-terminal', instanceId, tool, question) as Promise<{ opened: true } | { missing: AiToolMissing }>,
    installTool: (tool: AiToolId) => ipcRenderer.invoke('ai:install-tool', tool) as Promise<AiToolMissing>,
    // IA del launcher en general (todas las instancias, guías y conversión de medios)
    openLauncherTerminal: (tool: AiToolId, question?: { text: string; attachment?: { name: string; text: string } }) => ipcRenderer.invoke('ai:open-launcher-terminal', tool, question) as Promise<{ opened: true } | { missing: AiToolMissing }>,
    openLauncherFolder: () => ipcRenderer.invoke('ai:launcher-folder') as Promise<string>,
    activity: (instanceId?: string) => ipcRenderer.invoke('ai:activity', instanceId) as Promise<AiActivity[]>,
    onActivity: (cb: (a: AiActivity) => void) => {
      const h = (_e: unknown, a: AiActivity): void => cb(a)
      ipcRenderer.on('ai:activity', h)
      return () => { ipcRenderer.removeListener('ai:activity', h) }
    },
    // Partidas abiertas con el mod fport1-social conectadas por el canal en vivo
    live: () => ipcRenderer.invoke('ai:live') as Promise<LiveStatus[]>,
    onLive: (cb: (instanceId: string, status: LiveStatus | null) => void) => {
      const h = (_e: unknown, m: { instanceId: string; status: LiveStatus | null }): void => cb(m.instanceId, m.status)
      ipcRenderer.on('ai:live', h)
      return () => { ipcRenderer.removeListener('ai:live', h) }
    }
  },

  // Datapacks de un mundo de una instancia
  worldDatapacks: {
    list: (instanceId: string, world: string) => ipcRenderer.invoke('world-datapacks:list', instanceId, world) as Promise<{
      id: string; filename: string | null; builtIn: boolean; enabled: boolean; description: string | null; iconBase64: string | null; size: number
    }[]>,
    setEnabled: (instanceId: string, world: string, id: string, on: boolean) => ipcRenderer.invoke('world-datapacks:set-enabled', instanceId, world, id, on) as Promise<void>,
    remove: (instanceId: string, world: string, filename: string) => ipcRenderer.invoke('world-datapacks:delete', instanceId, world, filename) as Promise<void>,
    add: (instanceId: string, world: string, sources: string[]) => ipcRenderer.invoke('world-datapacks:add', instanceId, world, sources) as Promise<string[]>,
    pick: (instanceId: string, world: string) => ipcRenderer.invoke('world-datapacks:pick', instanceId, world) as Promise<string[]>
  },

  // Game process events
  /** Modpacks protegidos que están a punto de caducar o que ya caducaron y se borraron */
  onProtectionEvent: (cb: (event: 'expiring' | 'expired', info: { id: string; name: string; expiresAt: number }) => void) => {
    const onExpiring = (_e: Electron.IpcRendererEvent, info: { id: string; name: string; expiresAt: number }) => cb('expiring', info)
    const onExpired = (_e: Electron.IpcRendererEvent, info: { id: string; name: string; expiresAt: number }) => cb('expired', info)
    ipcRenderer.on('protection:expiring', onExpiring)
    ipcRenderer.on('protection:expired', onExpired)
    return () => { ipcRenderer.removeListener('protection:expiring', onExpiring); ipcRenderer.removeListener('protection:expired', onExpired) }
  },
  onGameStarted: (cb: (instanceId: string) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, id: string) => cb(id)
    ipcRenderer.on('game:started', handler)
    return () => { ipcRenderer.removeListener('game:started', handler) }
  },
  /** Líneas nuevas del registro de una partida, agrupadas (llegan unas pocas veces por segundo). */
  onGameLog: (cb: (instanceId: string, lines: string[]) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, id: string, lines: string[]) => cb(id, lines)
    ipcRenderer.on('game:log-batch', handler)
    return () => { ipcRenderer.removeListener('game:log-batch', handler) }
  },
  /** Empieza una partida nueva de esa instancia: su registro se vacía. */
  onGameLogReset: (cb: (instanceId: string) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, id: string) => cb(id)
    ipcRenderer.on('game:log-reset', handler)
    return () => { ipcRenderer.removeListener('game:log-reset', handler) }
  },
  onGameExit: (cb: (instanceId: string, code: number | null) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, id: string, code: number | null) => cb(id, code)
    ipcRenderer.on('game:exit', handler)
    return () => { ipcRenderer.removeListener('game:exit', handler) }
  }
}

contextBridge.exposeInMainWorld('api', api)

export type API = typeof api
