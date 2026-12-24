import { create } from 'zustand'
import type { Instance, MinecraftAccount, Settings, DownloadProgress, Friend, Operation, OperationType } from '../../../shared/types'
import { DEFAULT_SETTINGS } from '../../../shared/types'

interface UpdateInfo {
  version: string
  releaseNotes?: string
  date?: string
  files: { win32?: string; darwin?: string; linux?: string }
}

export interface AiChatSeed { text: string; attachment?: { name: string; text: string } }

interface AppState {
  instances: Instance[]
  accounts: MinecraftAccount[]
  activeAccountId?: string
  settings: Settings
  progress: DownloadProgress | null
  progressStartedAt: number | null
  operations: Map<string, Operation>
  pendingUpdate: UpdateInfo | null
  updateModalOpen: boolean
  gameLogs: Record<string, string[]>
  runningInstances: Set<string>
  openDetailInstanceId: string | null
  sidebarCompact: boolean
  pendingFpackFile: string | null
  /** Chat con la IA: sigue vivo aunque se oculte. seed: con qué empieza (un crash, por ejemplo) */
  aiChat: { key: number; open: boolean; instanceId: string | null; seed?: AiChatSeed; hiddenAt?: number } | null
  /** Exportación abierta (vive en App para seguir aunque se cambie de página) */
  exportSession: { key: number; instance: Instance; minimized: boolean; busy: boolean; waiting?: string } | null
  /** Enlace modpacklauncher://install que espera a abrirse en Modpacks */
  pendingModpackUrl: { url: string; shortcut: boolean } | null
  /** Chats de fport1social con mensajes sin leer (para el aviso del menú). */
  chatUnread: number
  /** Chat que hay que abrir al entrar en Amigos (p. ej. desde una notificación). */
  pendingChatCid: string | null
  /** Chat abierto ahora mismo en Amigos (para no avisar de ese). */
  activeChatCid: string | null
  setActiveChatCid: (cid: string | null) => void
  setChatUnread: (n: number) => void
  setPendingChatCid: (cid: string | null) => void

  setInstances: (instances: Instance[]) => void
  addInstance: (instance: Instance) => void
  updateInstance: (instance: Instance) => void
  removeInstance: (id: string) => void

  setAccounts: (accounts: MinecraftAccount[]) => void
  addAccount: (account: MinecraftAccount) => void
  /** Sustituye la cuenta en su sitio, sin cambiar la activa. */
  replaceAccount: (account: MinecraftAccount) => void
  removeAccount: (id: string) => void
  setActiveAccountId: (id: string | undefined) => void

  setSettings: (settings: Partial<Settings>) => void
  addProgress: (progress: DownloadProgress) => void
  clearProgress: () => void
  upsertOperation: (update: Partial<Operation> & { id: string }) => void
  removeOperation: (id: string) => void
  setPendingUpdate: (update: UpdateInfo | null) => void
  setUpdateModalOpen: (open: boolean) => void
  appendGameLogs: (instanceId: string, lines: string[]) => void
  setGameLogs: (instanceId: string, lines: string[]) => void
  clearGameLog: (instanceId: string) => void
  setInstanceRunning: (instanceId: string, running: boolean) => void
  setOpenDetailInstanceId: (id: string | null) => void
  setSidebarCompact: (compact: boolean) => void
  setPendingFpackFile: (path: string | null) => void
  openAiChat: (instanceId: string | null, seed?: AiChatSeed, fresh?: boolean) => void
  hideAiChat: () => void
  openExport: (instance: Instance) => void
  patchExport: (patch: Partial<{ minimized: boolean; busy: boolean; waiting: string }>) => void
  closeExport: () => void
  setPendingModpackUrl: (req: { url: string; shortcut: boolean } | null) => void

  friends: Friend[]
  setFriends: (friends: Friend[]) => void
  addFriendLocal: (friend: Friend) => void
  removeFriendLocal: (uuid: string) => void
}

export const useStore = create<AppState>((set) => ({
  instances: [],
  accounts: [],
  activeAccountId: undefined,
  settings: DEFAULT_SETTINGS,
  progress: null,
  progressStartedAt: null,
  operations: new Map(),
  pendingUpdate: null,
  updateModalOpen: false,
  gameLogs: {},
  runningInstances: new Set(),
  openDetailInstanceId: null,
  sidebarCompact: localStorage.getItem('ml-sidebar-compact') === 'true',
  pendingFpackFile: null,
  exportSession: null,
  aiChat: null,
  pendingModpackUrl: null,
  chatUnread: 0,
  activeChatCid: null,
  pendingChatCid: null,
  friends: [],

  setInstances: (instances) => set({ instances }),
  addInstance: (instance) => set((s) => ({ instances: [instance, ...s.instances] })),
  updateInstance: (instance) =>
    set((s) => ({ instances: s.instances.map((i) => (i.id === instance.id ? instance : i)) })),
  removeInstance: (id) => set((s) => ({ instances: s.instances.filter((i) => i.id !== id) })),

  setAccounts: (accounts) => set({ accounts }),
  addAccount: (account) =>
    set((s) => ({
      accounts: [...s.accounts.filter((a) => a.id !== account.id), account],
      activeAccountId: account.id
    })),
  replaceAccount: (account) =>
    set((s) => ({ accounts: s.accounts.map((a) => (a.id === account.id ? account : a)) })),
  removeAccount: (id) =>
    set((s) => ({
      accounts: s.accounts.filter((a) => a.id !== id),
      activeAccountId: s.activeAccountId === id ? s.accounts[0]?.id : s.activeAccountId
    })),
  setActiveAccountId: (id) => set({ activeAccountId: id }),

  setSettings: (settings) => set((s) => ({ settings: { ...s.settings, ...settings } })),
  addProgress: (progress) =>
    set((s) => ({
      progress,
      progressStartedAt: s.progress === null ? Date.now() : s.progressStartedAt
    })),
  clearProgress: () => set({ progress: null, progressStartedAt: null }),
  upsertOperation: (update) => set((s) => {
    const existing = s.operations.get(update.id)
    const now = Date.now()
    const merged: Operation = existing
      ? { ...existing, ...update }
      : { name: '', type: 'install-modpack' as OperationType, status: 'running', startedAt: now, ...update } as Operation
    merged.updatedAt = now
    // Historial de pasos: cada mensaje distinto queda apuntado con su hora. Los que solo
    // cambian en números («...hace 12 s», «3/40») no se repiten.
    const text = update.error ?? update.message
    if (text) {
      const log = existing?.log ?? []
      const key = (t: string): string => t.replace(/\d+([.,]\d+)?/g, '#')
      if (!log.length || key(log[log.length - 1].text) !== key(text)) {
        merged.log = [...log, { at: now, text }].slice(-80)
      }
    }
    const next = new Map(s.operations)
    next.set(update.id, merged)
    // Una exportación que terminó en segundo plano se queda hasta que se mire: lleva el enlace
    const keep = merged.type === 'export-modpack' && !!s.exportSession?.minimized
    if (keep) {
      /* la quita el usuario o al abrir el resultado */
    } else if (merged.status === 'done') {
      setTimeout(() => useStore.getState().removeOperation(update.id), merged.warning ? 20_000 : 3000)
    } else if (merged.status === 'error' && existing?.status !== 'error') {
      // Los errores (un juego que crashea al arrancar…) también se van solos, con tiempo para
      // leerlos; el detalle queda en la consola de la instancia
      setTimeout(() => {
        if (useStore.getState().operations.get(update.id)?.status === 'error') useStore.getState().removeOperation(update.id)
      }, 20_000)
    }
    return { operations: next }
  }),
  removeOperation: (id) => set((s) => {
    const next = new Map(s.operations)
    next.delete(id)
    return { operations: next }
  }),
  setPendingUpdate: (update) => set({ pendingUpdate: update }),
  setUpdateModalOpen: (open) => set({ updateModalOpen: open }),
  appendGameLogs: (instanceId, lines) =>
    set((s) => {
      const merged = [...(s.gameLogs[instanceId] ?? []), ...lines]
      return { gameLogs: { ...s.gameLogs, [instanceId]: merged.length > 2000 ? merged.slice(-2000) : merged } }
    }),
  setGameLogs: (instanceId, lines) =>
    set((s) => ({ gameLogs: { ...s.gameLogs, [instanceId]: lines.slice(-2000) } })),
  clearGameLog: (instanceId) =>
    set((s) => ({ gameLogs: { ...s.gameLogs, [instanceId]: [] } })),
  setInstanceRunning: (instanceId, running) =>
    set((s) => {
      const next = new Set(s.runningInstances)
      running ? next.add(instanceId) : next.delete(instanceId)
      return { runningInstances: next }
    }),
  setOpenDetailInstanceId: (id) => set({ openDetailInstanceId: id }),
  setPendingFpackFile: (path) => set({ pendingFpackFile: path }),
  // La misma instancia y sin nada nuevo que preguntar: se vuelve a la conversación que había
  openAiChat: (instanceId, seed, fresh) => set((s) => {
    const cur = s.aiChat
    if (cur && cur.instanceId === instanceId && !seed && !fresh) return { aiChat: { ...cur, open: true } }
    return { aiChat: { key: (cur?.key ?? 0) + 1, open: true, instanceId, seed } }
  }),
  hideAiChat: () => set((s) => (s.aiChat ? { aiChat: { ...s.aiChat, open: false, hiddenAt: Date.now() } } : {})),
  openExport: (instance) => set((s) => {
    const cur = s.exportSession
    // Se exporta de uno en uno: si hay otra en marcha se enseña esa y se dice por qué
    if (cur?.busy) return { exportSession: { ...cur, minimized: false, waiting: cur.instance.id === instance.id ? undefined : instance.name } }
    return { exportSession: { key: (cur?.key ?? 0) + 1, instance, minimized: false, busy: false } }
  }),
  patchExport: (patch) => set((s) => (s.exportSession ? { exportSession: { ...s.exportSession, ...patch } } : {})),
  closeExport: () => set({ exportSession: null }),
  setPendingModpackUrl: (req) => set({ pendingModpackUrl: req }),
  setChatUnread: (n) => set({ chatUnread: n }),
  setActiveChatCid: (cid) => set({ activeChatCid: cid }),
  setPendingChatCid: (cid) => set({ pendingChatCid: cid }),
  setSidebarCompact: (compact) => {
    localStorage.setItem('ml-sidebar-compact', String(compact))
    set({ sidebarCompact: compact })
  },

  setFriends: (friends) => set({ friends }),
  addFriendLocal: (friend) => set((s) => ({
    friends: s.friends.find(f => f.uuid === friend.uuid) ? s.friends : [...s.friends, friend]
  })),
  removeFriendLocal: (uuid) => set((s) => ({ friends: s.friends.filter(f => f.uuid !== uuid) })),
}))

export const activeAccount = (state: AppState) =>
  state.accounts.find((a) => a.id === state.activeAccountId)
