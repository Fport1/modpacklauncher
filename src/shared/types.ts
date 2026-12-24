export type Modloader = 'vanilla' | 'forge' | 'fabric' | 'quilt' | 'neoforge'
export type AccountType = 'microsoft' | 'offline'

export interface MinecraftAccount {
  id: string
  username: string
  uuid: string
  accessToken: string
  type: AccountType
  refreshToken?: string
  expiresAt?: number
  /** Microsoft rechazó el refresh token: hay que volver a iniciar sesión. */
  needsLogin?: boolean
}

export interface Instance {
  /** Regenerar el contexto para IAs al cambiar los mods. */
  aiAutoContext?: boolean
  id: string
  name: string
  dirName?: string
  minecraft: string
  modloader: Modloader
  modloaderVersion?: string
  description?: string
  icon?: string
  lastPlayed?: number
  playtime?: number
  createdAt: number
  modpackUrl?: string
  modpackVersion?: string
  modpackKey?: string
  javaPath?: string
  maxMemory?: number
  minMemory?: number
  width?: number
  height?: number
  jvmArgs?: string
  /** Lo último que puso el modpack en RAM y argumentos: si el valor actual coincide, se puede actualizar */
  packJava?: PackJavaSettings
  displayId?: number
  group?: string
  groupColor?: string
  /**
   * Sigue sola la última versión: al jugar se pone la última release o snapshot que haya.
   * Sin esto la versión es fija.
   */
  versionTrack?: 'release' | 'snapshot'
  /** Instancia especial: la carpeta .minecraft del launcher oficial. */
  kind?: 'dotminecraft' | 'horizon'
  /** Instancia Horizon (Minecraft en Rust): versión fija; sin ella, siempre la más nueva */
  horizonTag?: string
  /**
   * Modpack protegido por su creador (solo para enseñarlo: lo que manda es el registro
   * cifrado del proceso principal, que no se puede editar a mano).
   */
  protection?: InstanceProtection
}

/** Id fijo de la instancia que representa la carpeta .minecraft del launcher oficial. */
export const DOT_MINECRAFT_ID = 'dot-minecraft'

export interface PackFile {
  path: string
  url: string
  sha256?: string
  side?: 'client' | 'server' | 'both'
}

export interface ModpackManifest {
  id: string
  name: string
  version: string
  description?: string
  author?: string
  thumbnail?: string
  minecraft: string
  modloader: Modloader
  modloaderVersion?: string
  filesZip?: string
  files?: PackFile[]
  // Legacy format support
  mods?: ModEntry[]
  configs?: ConfigEntry[]
  changelog?: string
  // fpack linking — if set, import fetches a fresh manifest from this URL
  sourceUrl?: string
  sourceKey?: string
  /** Reglas del creador: caducidad, cuenta obligatoria y qué puede cambiar quien lo instale */
  protection?: ModpackProtection
  /** files.zip va cifrado (modpacks protegidos): AES-256-GCM, todo en base64 */
  filesZipCipher?: { key: string; iv: string; tag: string }
  /** RAM (MB) y argumentos JVM del creador, como valores de la instancia que no pisan los del jugador */
  java?: PackJavaSettings
  /** Actualización obligatoria: al pulsar Jugar se actualiza antes de abrir el juego */
  forceUpdate?: boolean
  /** Versión mínima del launcher para instalarlo, actualizarlo o jugarlo */
  minLauncher?: string
}

export interface PackJavaSettings {
  maxMemory?: number
  minMemory?: number
  jvmArgs?: string
}

/**
 * Lo que el creador de un modpack permite o exige. Si un modpack trae esto, la instancia
 * queda protegida: no se puede duplicar, exportar ni sacar su contenido, y solo se cambia
 * lo que `allow` deja.
 */
export interface ModpackProtection {
  /** Momento (UTC, ms) en que el modpack se borra solo */
  expiresAt?: number
  /** Zona horaria del creador, para enseñar a qué hora suya caduca */
  expiresTz?: string
  /** Solo se puede jugar con la cuenta elegida al instalar; `until` (UTC, ms) la libera */
  account?: { until?: number }
  allow: {
    /** Cambiar ajustes del juego: controles, vídeo, sonido… */
    options: boolean
    /** Añadir o quitar resource packs y shaders */
    packs: boolean
    /** Añadir mods propios (los del modpack nunca se pueden quitar) */
    mods: boolean
    /** Abrir la carpeta y ver o editar la configuración de los mods */
    files: boolean
  }
}

/** Lo que una instancia protegida enseña de sus reglas (la llave nunca sale del proceso principal). */
export interface InstanceProtection extends ModpackProtection {
  /** La cuenta a la que quedó atada al instalar */
  boundAccount?: { uuid: string; name: string }
}

export interface ModEntry {
  name: string
  filename: string
  url: string
  sha256?: string
  required?: boolean
  side?: 'client' | 'server' | 'both'
}

export interface ConfigEntry {
  path: string
  url: string
  sha256?: string
}

export interface Friend {
  id: string
  username: string
  uuid: string
  addedAt: number
}

export interface AIConfig {
  id: string
  label: string
  provider: 'claude' | 'openai' | 'gemini' | 'grok' | 'ollama'
  model: string
  apiKey?: string
  ollamaUrl?: string
}

/** Una IA con la que se puede chatear */
export interface AiEngine {
  id: string
  label: string
  detail: string
  provider: AIConfig['provider']
}

/** Un cambio que propone la IA: no se hace hasta que el jugador pulsa su botón */
export interface AiChatProposal {
  id: string
  label: string
  reason?: string
  /** Contenido nuevo del archivo, si es uno */
  preview?: string
}

export interface AiChatReply {
  text: string
  proposals: AiChatProposal[]
  /** Lo que ha mirado antes de contestar */
  looked: string[]
}

export interface Settings {
  javaPath: string
  maxMemory: number
  minMemory: number
  closeOnLaunch: boolean
  activeAccountId?: string
  checkUpdatesOnStart: boolean
  updateManifestUrl: string
  githubToken?: string
  modInstallChannel: 'all' | 'stable'
  launchAtStartup: boolean
  aiConfigs: AIConfig[]
  /** IA predeterminada: el id de una de aiConfigs, o «chatgpt» para la cuenta conectada */
  aiDefaultId?: string
  /** Usar la cuenta de ChatGPT (la sesión la guarda Codex, no el launcher) */
  aiChatgpt?: boolean
  language: 'es' | 'en'
  showConsole: boolean
  /** Cerrar la interfaz con la ventana minimizada para liberar memoria. auto: salvo con sesión en Amigos (dejarían de llegar los avisos de mensajes) */
  uiSleep?: 'auto' | 'always' | 'never'
  /** Herramientas de desarrollo de Chromium (enseñan, entre otras cosas, el tamaño de la ventana al cambiarlo). */
  devTools: boolean
  /** Estadísticas de uso anónimas. */
  telemetry: boolean
  /** Compartir anónimamente huellas de crashes y lecciones de la IA para que aprenda con todos. */
  aiLearning: boolean
}

export interface DownloadProgress {
  type: 'download' | 'extract' | 'install'
  current: number
  total: number
  message: string
  unit?: 'bytes' | 'items'
  done?: boolean
  error?: string
}

export interface PublishedModpack {
  id: string
  name: string
  version: string
  minecraft: string
  modloader: string
  url: string
  publishedAt: number
  accessKey?: string
  /** Instancia desde la que se publicó (para poder guardar su .fpack desde Mis instancias) */
  instanceId?: string
}

export interface ModpackSubscription {
  url: string
  instanceId: string
  lastChecked?: number
  latestVersion?: string
}

// ── Instance file listings (shared between main and preload/renderer) ──────

export interface ModMeta {
  name?: string
  author?: string
  iconBase64?: string
  /** Ids de mod que declara el jar (incluye los que «provee»). */
  modIds?: string[]
  /** Ids de mod que necesita obligatoriamente (sin minecraft, java ni el loader). */
  requires?: string[]
}

export interface ModFile {
  filename: string
  size: number
  enabled: boolean
  date: number
  meta?: ModMeta
}

export interface WorldFolder {
  name: string
  lastPlayed?: number
  iconBase64?: string
  size?: number
}

export interface ScreenshotFile {
  filename: string
  filePath: string
  date: number
  size: number
}

export interface ConfigFile {
  name: string
  size: number
  date: number
  isDir: boolean
}

export interface CrashReport {
  filename: string
  date: number
}

export interface GameDirEntry {
  name: string
  relativePath: string
  isDir: boolean
  size?: number
}

// ── Asset browsing (vanilla jars + resource packs) ─────────────────────────

export interface AssetSource {
  id: string
  label: string
  kind: 'jar' | 'zip' | 'folder'
  /** For packs: name of the instance that contains it */
  instanceName?: string
}

export interface AssetEntry {
  name: string
  isDir: boolean
  size?: number
}

declare const __APP_VERSION__: string
export const APP_VERSION: string = __APP_VERSION__

export const DEFAULT_SETTINGS: Settings = {
  javaPath: '',
  maxMemory: 4096,
  minMemory: 512,
  closeOnLaunch: false,
  checkUpdatesOnStart: true,
  updateManifestUrl: 'https://raw.githubusercontent.com/Fport1/modpacklauncher-updates/main/update.json',
  modInstallChannel: 'all',
  launchAtStartup: false,
  aiConfigs: [],
  language: 'es',
  showConsole: false,
  devTools: false,
  telemetry: true,
  aiLearning: true,
}

export const OFFLINE_USERNAME_REGEX = /^[a-zA-Z0-9\-_!.]{1,32}$/

export type OperationType =
  | 'install-modpack' | 'update-modpack' | 'install-mrpack' | 'install-curseforge'
  | 'export-modpack' | 'import-fpack' | 'save-fpack'
  | 'install-minecraft' | 'install-java' | 'install-vlc'
  | 'duplicate-instance' | 'download-update' | 'delete-instance'
  | 'ftp-upload' | 'ftp-download' | 'transfer-content'

/** Detalle de una descarga en curso, para enseñar qué está pasando exactamente. */
export interface OpDetail {
  /** Fase actual en palabras («Assets del juego», «Librerías»…). */
  phase?: string
  bytes?: number
  totalBytes?: number
  /** Bytes por segundo (media de los últimos segundos). */
  speed?: number
  /** Segundos que faltan, si se puede calcular. */
  eta?: number
  file?: string
  filesDone?: number
  filesTotal?: number
}

export interface OpLogLine {
  at: number
  text: string
}

export interface Operation {
  id: string
  name: string
  type: OperationType
  status: 'running' | 'done' | 'error'
  message?: string
  current?: number
  total?: number
  error?: string
  /** Aviso al terminar (p. ej. que se bajó la RAM): la tarjeta se queda más tiempo */
  warning?: string
  startedAt: number
  detail?: OpDetail
  /** Historial de pasos (se va llenando con cada mensaje distinto). */
  log?: OpLogLine[]
  /** Última vez que llegó cualquier novedad: sirve para avisar si se queda parada. */
  updatedAt?: number
}

// ── Almacenamiento ───────────────────────────────────────────────────────────

export interface StorageChild {
  name: string
  /** Ruta relativa a la carpeta del launcher. */
  rel: string
  bytes: number
  isDir: boolean
  childCount: number
}

export interface StorageScanProgress {
  bytes: number
  files: number
  /** Último fichero medido, para dar señal de vida durante el escaneo. */
  current: string
  done: boolean
}

export interface DiskInfo {
  total: number
  free: number
  used: number
  /** Lo que ocupa el launcher. */
  launcher: number
  /** El resto de lo ocupado: sistema, otras apps y archivos del usuario. */
  others: number
}

// ── Transferencia de archivos (FTP / SFTP) ───────────────────────────────────

export type FtpProtocol = 'ftp' | 'ftps' | 'sftp'

export interface FtpSite {
  id: string
  name: string
  protocol: FtpProtocol
  host: string
  port: number
  user: string
  /** Cifrada con el llavero del sistema, en base64. Nunca sale del proceso principal. */
  password?: string
  /** Carpeta remota en la que empezar al conectar. */
  remoteDir?: string
}

/** Lo que manda la interfaz al guardar un sitio: la contraseña va en claro, una sola vez. */
export interface FtpSiteInput {
  id?: string
  name: string
  protocol: FtpProtocol
  host: string
  port: number
  user: string
  password?: string
  remoteDir?: string
}

export interface FtpSiteSummary extends Omit<FtpSite, 'password'> {
  hasPassword: boolean
}

// ── Estudio de modelos (WinterTales) ──

export interface StudioProject {
  dir: string
  /** Si existe src/main/resources/assets/<modid> */
  exists: boolean
  modid: string
  testInstanceId: string | null
}

export interface StudioModelEntry {
  /** "block/poker_table_0" */
  id: string
  kind: 'block' | 'item'
  name: string
  /** Ruta relativa al proyecto */
  file: string
  size: number
  mtime: number
  /** Cubos propios (0 = solo hereda de su padre) */
  elements: number
  parent?: string
  /** Scripts de tools/ que parecen generarlo */
  generatedBy: string[]
  /** Está en tools/hand-edited.json: los scripts no lo tocan */
  handEdited: boolean
}

export interface StudioTexture {
  ref: string
  dataUrl: string
  w: number
  h: number
  /** Del mod (se puede guardar); las de Minecraft no */
  editable: boolean
  file?: string
}

/** Un chunk de un archivo de región (.mca). */
export interface RegionChunkInfo {
  /** 0..1023 dentro de la región */
  index: number
  /** Coordenadas del chunk en el mundo */
  x: number
  z: number
  sectors: number
  bytes: number
  /** Última vez que el juego lo guardó (segundos Unix) */
  timestamp: number
  compression: number
  external: boolean
  dataVersion: number | null
  /** minecraft:full = generado del todo */
  status: string | null
  /** Ticks que ha habido un jugador cerca */
  inhabited: number | null
  lastUpdate: number | null
  error: string | null
}

/** Una subida, descarga o borrado del panel de servidores, archivo a archivo. */
export interface TransferJobState {
  id: string
  kind: 'up' | 'down' | 'delete'
  label: string
  /** Carpeta de destino (la del servidor al subir, la local al bajar) */
  dest: string
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled'
  files: number
  filesDone: number
  bytes: number
  bytesDone: number
  /** Bytes por segundo de los últimos segundos */
  speed: number
  active: { name: string; size: number; transferred: number }[]
  /** Los siguientes en la cola */
  next: string[]
  pending: number
  failed: { name: string; error: string }[]
  /** Mientras se recorren las carpetas */
  scanning?: string
  startedAt: number
  finishedAt?: number
}

export interface RemoteEntry {
  name: string
  isDir: boolean
  size: number
  modified: number | null
}

export interface LocalEntry {
  name: string
  isDir: boolean
  size: number
  modified: number
}

/** Estado de la conexión del gestor de servidores, igual en todas las ventanas. */
export interface FtpConnectionState {
  connected: boolean
  siteId: string | null
  label: string
  /** 'assist' = la instancia de un amigo por asistencia remota. */
  kind: 'site' | 'assist'
  root: string
  cwd: string
  /** Se cayó y no se pudo recuperar sola. */
  lost: boolean
  reason?: string
  reconnecting: boolean
}

/** Minecraft Bedrock (Minecraft for Windows) instalado desde la Store. */
export type BedrockEdition = 'release' | 'preview'

export interface BedrockStatus {
  /** false fuera de Windows. */
  supported: boolean
  editions: Partial<Record<BedrockEdition, {
    /** Versión del paquete de la Store (p. ej. 1.26.5101.0). */
    version: string
    packageFamilyName: string
    appId: string
    running: boolean
  }>>
}

/** Lo que el amigo comparte de su instancia al pedir ayuda. */
export interface AssistInstanceInfo {
  instanceName: string
  minecraft: string
  loader: string
}

/** Dónde van los mods o los plugins de un servidor y qué loaders de Modrinth acepta. */
export interface ServerContentSlot {
  /** Separados por comas: un Paper acepta "paper,spigot,bukkit". */
  loaders: string
  folder: string
}

export interface ServerInfo {
  kind: 'mods' | 'plugins' | 'hybrid' | 'proxy' | 'vanilla' | 'unknown'
  /** fabric, forge, neoforge, quilt, paper, purpur, folia, spigot, bukkit, velocity… */
  loader: string
  label: string
  minecraft: string
  mods: ServerContentSlot | null
  plugins: ServerContentSlot | null
  /** Qué archivos llevaron a la conclusión, para enseñarlo y que se pueda corregir. */
  evidence: string[]
  /** true si el usuario lo fijó a mano en lugar de detectarlo. */
  manual?: boolean
}

/** Corrección manual de la detección, guardada por sitio. */
export interface ServerOverride {
  loader: string
  minecraft: string
}

/**
 * Un archivo NBT abierto. `root` tiene la forma de prismarine-nbt:
 * `{ type, name, value }`, con los long como `[alto, bajo]` y las listas como
 * `{ type: 'list', value: { type: <tipo de los elementos>, value: [...] } }`.
 */
export interface NbtDocument {
  root: NbtTag & { name: string }
  format: 'big' | 'little' | 'littleVarint'
  compression: 'gzip' | 'zlib' | 'none'
}

export type NbtTagType =
  | 'byte' | 'short' | 'int' | 'long' | 'float' | 'double' | 'string'
  | 'list' | 'compound' | 'byteArray' | 'shortArray' | 'intArray' | 'longArray'

/** Un trozo de textura dibujado en un rectángulo (0 a 1) de una cara o del icono. */
export interface RenderPart {
  url: string
  /** Tamaño de la imagen entera */
  iw: number
  ih: number
  /** Recorte en píxeles de la imagen */
  sx: number
  sy: number
  sw: number
  sh: number
  /** Dónde va, de 0 a 1 */
  dx: number
  dy: number
  dw: number
  dh: number
  /** Color que multiplica (hierba, hojas, cuero teñido…) */
  tint?: string
  /** Darle la vuelta en vertical (modelos de entidad boca abajo) */
  flipY?: boolean
}
export interface RenderFace { parts: RenderPart[] }
/** Cómo se dibuja un objeto en el inventario: plano (icono) o como bloque en 3D. */
export type ItemRender =
  | { kind: 'flat'; parts: RenderPart[] }
  | { kind: 'cube'; sx: number; sy: number; sz: number; top: RenderFace; left: RenderFace; right: RenderFace }

/** Un logro del juego tal como viene en data/minecraft/advancement. */
export interface AdvancementDef {
  id: string
  /** story, nether, end, adventure, husbandry… */
  tab: string
  parent?: string
  criteria: string[]
  requirements?: string[][]
  display?: {
    icon: string
    title: unknown
    description: unknown
    frame: 'task' | 'goal' | 'challenge'
    background?: string
    hidden: boolean
  }
}

/** Progreso de un jugador: advancements/<uuid>.json */
export type AdvancementProgress = Record<string, { criteria: Record<string, string>; done: boolean } | number>

/** Dónde guarda cada cosa un mundo (cambió en la 26.1). */
export interface WorldLayout {
  modern: boolean
  playerData: string
  advancements: string
  stats: string
  scoreboard: string
}

export interface WorldPlayer {
  uuid: string
  name?: string
  /** Las cuentas premium tienen UUID versión 4; las no premium, versión 3 (sacada del nombre). */
  premium: boolean
  /** De dónde salió el nombre */
  nameFrom?: 'usercache' | 'mojang' | 'bukkit' | 'launcher' | 'offline-match'
  file: string
  hasAdvancements: boolean
  hasStats: boolean
  modified: number
}

export type TransferArea = 'inventory' | 'enderchest' | 'xp' | 'advancements' | 'recipes' | 'stats' | 'position'

export interface NbtTag {
  type: NbtTagType
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  value: any
}

/** Lo que Modrinth sabe de un .jar del servidor, identificado por su sha1. */
export interface ServerJarMeta {
  /** De dónde se identificó (sin valor = Modrinth). */
  source?: 'modrinth' | 'curseforge' | 'fport1'
  cfModId?: number
  cfFileId?: number
  f1ProjectId?: string
  f1VersionId?: string
  projectId: string
  versionId: string
  title: string
  versionNumber: string
  iconUrl: string | null
  clientSide: string
  serverSide: string
  hasUpdate: boolean
}

/** Algo que ha hecho (o intentado) una IA en una instancia, a través del launcher. */
export interface AiActivity { instanceId: string; text: string; at: number; kind: 'info' | 'change' | 'denied' | 'error' }

/** Bedrock en ventana con una resolución exacta (área de juego en píxeles) */
export interface BedrockWindowSettings { enabled: boolean; width: number; height: number; borderless: boolean; position: 'center' | 'topleft' | { x: number; y: number } }

/** Cuenta de GitHub conectada al launcher (la clave nunca llega a la ventana) */
export interface GithubStatus { connected: boolean; login?: string; name?: string; avatarUrl?: string; method?: 'device' | 'token'; canPrivate?: boolean; deviceFlow: boolean }
export interface GithubRepo { fullName: string; private: boolean; description: string; htmlUrl: string; defaultBranch: string; license?: string }

/** IAs de terminal que el launcher abre en una instancia */
export type AiToolId = 'claude' | 'codex' | 'gemini' | 'grok'
/** Lo que falta para usar una IA que no está instalada y cómo instalarla en este sistema */
export interface AiToolMissing { tool: AiToolId; name: string; docs: string; command: string; needsNode: boolean; after?: string }

/**
 * Partida abierta con el mod fport1-social conectada al launcher por su canal en vivo.
 * Nunca lleva el puerto ni la clave del mod: eso se queda en el proceso principal.
 */
export interface LiveStatus {
  instanceId: string
  /** client | integrated | dedicated */
  side: string
  /** read | player | operator */
  permission: string
  serverHasMod: boolean
  capabilities: string[]
  mc?: string
  loader?: string
  modVersion?: string
  protocol?: number
  connectedAt: number
}

// ── Transferir contenido entre instancias ───────────────────────────────────

export type TransferKey = 'mods' | 'resourcepacks' | 'shaderpacks' | 'saves' | 'config' | 'screenshots' | 'options' | 'servers'

export interface TransferItem {
  name: string
  size: number
  isDir: boolean
  /** Ya hay algo con el mismo nombre en el destino */
  exists: boolean
  /** En el destino hay otro archivo que parece el mismo mod en otra versión */
  similar?: string
}

export interface TransferCategory {
  key: TransferKey
  label: string
  hint: string
  single: boolean
  items: TransferItem[]
}

export interface TransferPlan {
  source: { id: string; name: string; minecraft: string; modloader: string }
  target: { id: string; name: string; minecraft: string; modloader: string }
  categories: TransferCategory[]
  sourceRunning: boolean
  targetRunning: boolean
}

export interface TransferRequest {
  sourceId: string
  targetId: string
  /** Qué elementos de cada categoría */
  selection: { key: TransferKey; names: string[] }[]
  mode: 'copy' | 'move'
  /** Si ya existe en el destino: reemplazarlo o dejar el del destino */
  conflict: 'overwrite' | 'skip'
}

export interface TransferResult {
  done: number
  skipped: number
  failed: { name: string; error: string }[]
}

/** Proyecto del registro de mods de Horizon (horizon-rust.github.io/horizon-mods) */
export interface HorizonModProject {
  id: string
  kind: 'resourcepack' | 'native-mod' | 'mod' | 'modpack' | 'shader'
  name: string
  summary: string
  description: string
  authors: string[]
  license?: string
  source?: string
  icon?: string
  categories: string[]
  tags: string[]
  screenshots: string[]
  downloads: number
  rating?: number
  ratingCount?: number
  /** Se puede instalar desde el launcher (los nativos necesitan compilar Horizon) */
  installable: boolean
  updated: string
  versions: { version: string; published: string; changelog: string; game: string; side?: string; capabilities: string[]; file: { name: string; url: string; size: number; sha256: string } }[]
}

export interface HorizonModInstalled { id: string; version: string; kind: string; file: string; enabled: boolean }
