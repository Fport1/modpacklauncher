import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { nav } from './nav'
import { HashRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom'
import ErrorBoundary from './components/ErrorBoundary'
import TitleBar from './components/TitleBar'
import Sidebar from './components/Sidebar'
import OperationsPanel from './components/OperationsPanel'
import UpdateModal from './components/UpdateModal'
import HomePage from './pages/HomePage'
import { useStore } from './store'
import AiAgentHost from './components/AiAgentHost'
import Onboarding from './components/Onboarding'
import LaunchRequests from './components/LaunchRequests'
import { setAutoTranslate } from './i18n/autoTranslate'
import G from './components/ui/Glyph'
import { installCanSleep } from './lib/canSleep'

// Cada página se carga al abrirla. Juntas son varios megas (los visores 3D, el chat, los
// editores) que estaban en memoria aunque no se entrara nunca en ellas.
const InstancesPage = lazy(() => import('./pages/InstancesPage'))
const AssistHostPanel = lazy(() => import('./components/assist/AssistHostPanel'))
const ModpacksPage = lazy(() => import('./pages/ModpacksPage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
const SkinsPage = lazy(() => import('./pages/SkinsPage'))
const SkinEditorPage = lazy(() => import('./pages/SkinEditorPage'))
const StatusPage = lazy(() => import('./pages/StatusPage'))
const DiscoverPage = lazy(() => import('./pages/DiscoverPage'))
const AdminPage = lazy(() => import('./pages/AdminPage'))
const ModelStudioPage = lazy(() => import('./pages/ModelStudioPage'))
const ModelsPage = lazy(() => import('./pages/ModelsPage'))
const FriendsPage = lazy(() => import('./pages/FriendsPage'))
const ConsolePage = lazy(() => import('./pages/ConsolePage'))
const MacToolsPage = lazy(() => import('./pages/MacToolsPage'))
const FtpPage = lazy(() => import('./pages/FtpPage'))
const BedrockPage = lazy(() => import('./pages/BedrockPage'))
const ExportModpackModal = lazy(() => import('./components/ExportModpackModal'))
const ChatNotifier = lazy(() => import('./components/chat/ChatNotifier'))
const AiChatHost = lazy(() => import('./components/ai/AiChatHost'))

/** Un fallo al pintar una página solo se lleva esa página: la barra lateral sigue y al cambiar de página se reintenta. */
function PageBoundary({ children }: { children: React.ReactNode }) {
  const location = useLocation()
  const navigate = useNavigate()
  return <ErrorBoundary key={location.pathname} scope="page" onHome={() => navigate('/home')}>{children}</ErrorBoundary>
}

/** El cuadro de exportar, fuera de las páginas: se puede minimizar y seguir usando el launcher */
function ExportHost() {
  const session = useStore((s) => s.exportSession)
  if (!session) return null
  return <Suspense fallback={null}><ExportModpackModal key={session.key} instance={session.instance} onClose={() => useStore.getState().closeExport()} /></Suspense>
}

/** Avisos de mensajes: solo si hay sesión de fport1social (carga Firebase, que pesa) */
function SocialHost() {
  const [on, setOn] = useState(false)
  useEffect(() => {
    window.api.socialSession.has().then((v) => { if (v) setOn(true) }).catch(() => {})
    const signedIn = (): void => setOn(true)
    window.addEventListener('ml:social', signedIn)
    return () => window.removeEventListener('ml:social', signedIn)
  }, [])
  return on ? <Suspense fallback={null}><ChatNotifier /></Suspense> : null
}

/** La tarjeta de «Pedir ayuda»: se carga cuando se pide */
function AssistHost() {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const show = (): void => setOn(true)
    window.addEventListener('ml:ayuda', show)
    return () => window.removeEventListener('ml:ayuda', show)
  }, [])
  return on ? <Suspense fallback={null}><AssistHostPanel /></Suspense> : null
}

function AiHost() {
  const used = useStore((s) => !!s.aiChat)
  return used ? <Suspense fallback={null}><AiChatHost /></Suspense> : null
}

export function MouseNavHandler() {
  const navigate = useNavigate()

  useEffect(() => {
    // Atrás cierra primero lo que haya encima — un modal, una pestaña — porque
    // es lo que el usuario espera deshacer. Después va lo que la página quiera
    // recorrer por su cuenta (las carpetas del panel activo en Servidores), y
    // solo si no, el historial del router, que incluye también las pestañas de
    // cada página (ver lib/urlState).
    const goBack = (): void => {
      if (nav.interceptOverlay('back')) return
      if (nav.size() > 0) nav.pop()
      else if (!nav.intercept('back')) navigate(-1)
    }
    const goForward = (): void => {
      if (nav.interceptOverlay('forward')) return
      if (!nav.intercept('forward')) navigate(1)
    }

    // En Windows el mismo clic llega por dos vías: como evento de ratón al DOM
    // y, cuando se suelta el botón, como app-command derivado de él. Si se
    // cuentan las dos se retrocede dos pasos de golpe, que es lo que mandaba
    // al inicio. Se actúa solo con el evento del DOM y se descarta cualquier
    // app-command que llegue poco después de SOLTAR, no de pulsar: con una
    // pulsación algo larga, medir desde que se pulsa dejaba colarse el doble.
    let lastDomNav = 0
    const isSideButton = (e: MouseEvent): boolean => e.button === 3 || e.button === 4

    const onDown = (e: MouseEvent): void => {
      if (!isSideButton(e)) return
      e.preventDefault()
      lastDomNav = Date.now()
      if (e.button === 3) goBack()
      else goForward()
    }
    // Sin cancelar también el mouseup y el auxclick, Chromium puede hacer su
    // propia navegación de historial encima de la nuestra.
    const onUp = (e: MouseEvent): void => {
      if (!isSideButton(e)) return
      e.preventDefault()
      lastDomNav = Date.now()
    }

    document.addEventListener('mousedown', onDown, { capture: true })
    document.addEventListener('mouseup', onUp, { capture: true })
    document.addEventListener('auxclick', onUp, { capture: true })

    // Para ratones cuyo driver solo manda el app-command, sin evento de ratón.
    const recent = (): boolean => Date.now() - lastDomNav < 500
    const unsubBack = window.api.onNavBack(() => { if (!recent()) goBack() })
    const unsubForward = window.api.onNavForward(() => { if (!recent()) goForward() })

    return () => {
      document.removeEventListener('mousedown', onDown, { capture: true })
      document.removeEventListener('mouseup', onUp, { capture: true })
      document.removeEventListener('auxclick', onUp, { capture: true })
      unsubBack()
      unsubForward()
    }
  }, [navigate])

  return null
}

const AFK_THRESHOLD = 3 * 60 * 1000
const HOURLY_CHECK = 60 * 60 * 1000

export default function App() {
  // Solo las acciones, sin suscribirse: con useStore() a secas App (y con ella toda la
  // interfaz) se volvía a pintar con cada cambio del store, p. ej. cada línea del juego.
  const {
    setAccounts,
    setActiveAccountId,
    setSettings,
    upsertOperation,
    setPendingUpdate,
    setUpdateModalOpen,
    appendGameLogs,
    setGameLogs,
    clearGameLog,
    setInstanceRunning,
    setFriends,
    addFriendLocal
  } = useStore.getState()

  const [appReady, setAppReady] = useState(false)
  const [closeConfirm, setCloseConfirm] = useState(false)
  /** Avisos de modpacks protegidos que caducan (se ven en cualquier página) */
  const [expiryNotices, setExpiryNotices] = useState<{ key: string; text: string; tone: 'warn' | 'gone' }[]>([])

  const lastActivityRef = useRef(Date.now())
  const afkRef = useRef(false)
  const settingsRef = useRef(useStore.getState().settings)

  // Keep settingsRef in sync
  useEffect(() => {
    return useStore.subscribe((state) => {
      settingsRef.current = state.settings
    })
  }, [])

  async function silentCheckUpdate() {
    const s = settingsRef.current
    if (!s.updateManifestUrl) return
    try {
      const result = await window.api.updater.check()
      if (result.hasUpdate && result.manifest) {
        setPendingUpdate(result.manifest)
      }
    } catch {
      // ignore
    }
  }

  // Idioma: los textos escritos en los componentes se traducen al pintarse
  const language = useStore((st) => st.settings?.language ?? 'es')
  useEffect(() => { setAutoTranslate(language) }, [language])
  useEffect(() => installCanSleep(), [])

  // Un clic en una zona que no se puede seleccionar (fondo, huecos) quita la selección de
  // texto. Chromium no lo hace solo cuando el fondo es select-none, y el texto se quedaba
  // marcado. No se toca al pulsar campos de texto ni con el botón derecho (para «Copiar»).
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (e.button !== 0) return
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed) return
      const t = e.target as HTMLElement | null
      if (!t || t.closest('input, textarea, [contenteditable="true"], button, a, [role="button"], [role="menu"]')) return
      if (getComputedStyle(t).userSelect === 'none') sel.removeAllRanges()
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  useEffect(() => {
    async function init() {
      const [accountsData, settings, friendsList] = await Promise.all([
        window.api.auth.getAccounts(),
        window.api.settings.get(),
        window.api.friends.list().catch(() => [])
      ])
      setAccounts(accountsData.accounts)
      if (accountsData.activeId) setActiveAccountId(accountsData.activeId)
      setSettings(settings)
      settingsRef.current = settings
      setFriends(friendsList)

      // Al volver de minimizado la interfaz se abre otra vez: no se pregunta de nuevo a cada rato
      const checkedAt = Number(sessionStorage.getItem('ml-updates-at') ?? 0)
      if (settings.checkUpdatesOnStart && settings.updateManifestUrl && Date.now() - checkedAt > HOURLY_CHECK) {
        sessionStorage.setItem('ml-updates-at', String(Date.now()))
        try {
          const result = await window.api.updater.check()
          if (result.hasUpdate && result.manifest) {
            setPendingUpdate(result.manifest)
            setUpdateModalOpen(true)
          }
        } catch {
          // ignore
        }
      }

      setAppReady(true)
    }
    init()

    const unsubOps = window.api.ops.onUpdate((update) => {
      upsertOperation(update as Parameters<typeof upsertOperation>[0])
    })

    // Renovaciones de Microsoft hechas en segundo plano por el proceso principal
    const unsubAccount = window.api.auth.onAccountUpdated((a) => useStore.getState().replaceAccount(a))

    const unsubStarted = window.api.onGameStarted((id) => setInstanceRunning(id, true))
    const unsubLogReset = window.api.onGameLogReset((id) => clearGameLog(id))
    const unsubLog = window.api.onGameLog((id, lines) => appendGameLogs(id, lines))
    const unsubExit = window.api.onGameExit((id) => setInstanceRunning(id, false))
    const unsubInstUpdated = window.api.instances.onUpdated((inst) => useStore.getState().updateInstance(inst))
    const unsubProtection = window.api.onProtectionEvent((event, info) => {
      const at = new Date(info.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      const text = event === 'expiring'
        ? '«' + info.name + '» caduca a las ' + at + ': guarda la partida, el juego se cerrará y el modpack se borrará.'
        : '«' + info.name + '» caducó y se ha borrado, como decidió su creador.'
      if (event === 'expired') useStore.getState().removeInstance(info.id)
      const key = event + info.id
      setExpiryNotices((prev) => [...prev.filter((n) => n.key !== key), { key, text, tone: event === 'expiring' ? 'warn' : 'gone' }])
    })
    // Si la ventana se recargó (o se cayó y volvió) con un juego abierto, se recupera qué
    // instancias siguen abiertas y su registro: si no, salían como «Jugar».
    window.api.launcher.running().then((list) => {
      for (const r of list) {
        setInstanceRunning(r.id, true)
        setGameLogs(r.id, r.logs)
      }
    }).catch(() => {})

    // AFK + activity tracking
    function onActivity() {
      const wasAfk = afkRef.current
      lastActivityRef.current = Date.now()
      afkRef.current = false
      if (wasAfk) {
        silentCheckUpdate()
      }
    }

    window.addEventListener('mousemove', onActivity, { passive: true })
    window.addEventListener('keydown', onActivity, { passive: true })
    window.addEventListener('mousedown', onActivity, { passive: true })

    // AFK poll: mark afk after threshold
    const afkTimer = setInterval(() => {
      if (!afkRef.current && Date.now() - lastActivityRef.current > AFK_THRESHOLD) {
        afkRef.current = true
      }
    }, 30_000)

    // Hourly silent check (only when not afk and visible)
    const hourlyTimer = setInterval(() => {
      if (!afkRef.current && !document.hidden) {
        silentCheckUpdate()
      }
    }, HOURLY_CHECK)

    // Check on return from background
    function onVisibilityChange() {
      if (!document.hidden && !afkRef.current) {
        silentCheckUpdate()
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)

    // Handle close request from main process
    const unsubClose = window.api.window.onRequestClose(() => {
      const { operations } = useStore.getState()
      const hasRunning = [...operations.values()].some(op => op.status === 'running')
      if (hasRunning) {
        setCloseConfirm(true)
      } else {
        window.api.window.confirmClose()
      }
    })

    // Handle deep links (modpacklauncher:// protocol)
    const unsubDeepLink = window.api.onDeepLink(async (action, params) => {
      if (action === 'friend-add' && params.username && params.uuid) {
        const existing = useStore.getState().friends.find(f => f.uuid === params.uuid)
        if (!existing) {
          const friend = {
            id: params.uuid,
            username: params.username,
            uuid: params.uuid,
            addedAt: Date.now()
          }
          await window.api.friends.add(friend)
          addFriendLocal(friend)
        }
      }
    })

    return () => {
      unsubOps()
      unsubAccount()
      unsubStarted()
      unsubLog()
      unsubLogReset()
      unsubInstUpdated()
      unsubProtection()
      unsubExit()
      window.removeEventListener('mousemove', onActivity)
      window.removeEventListener('keydown', onActivity)
      window.removeEventListener('mousedown', onActivity)
      clearInterval(afkTimer)
      clearInterval(hourlyTimer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      unsubClose()
      unsubDeepLink()
    }
  }, [])

  if (!appReady) {
    return (
      <div className="flex flex-col h-screen overflow-hidden bg-bg-primary">
        <TitleBar />
        <div className="flex-1 flex flex-col items-center justify-center gap-4">
          <svg className="animate-spin w-8 h-8 text-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" strokeOpacity="0.2" />
            <path d="M21 12a9 9 0 00-9-9" />
          </svg>
          <p className="text-sm text-text-secondary">Comprobando actualizaciones...</p>
        </div>
      </div>
    )
  }

  return (
    <HashRouter>
      <LaunchRequests />
      <SocialHost />
      <AiAgentHost />
      <AiHost />
      <MouseNavHandler />
      <div className="flex flex-col h-screen overflow-hidden">
        <TitleBar />
        <Onboarding />
        <div className="flex flex-1 overflow-hidden">
          <Sidebar />
          <main className="flex-1 overflow-y-auto bg-bg-primary">
            <PageBoundary>
            <Suspense fallback={null}>
            <Routes>
              <Route path="/" element={<Navigate to="/home" replace />} />
              <Route path="/home" element={<HomePage />} />
              <Route path="/instances" element={<InstancesPage />} />
              <Route path="/modpacks" element={<ModpacksPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/skins" element={<SkinsPage />} />
              <Route path="/skin-editor" element={<SkinEditorPage />} />
              <Route path="/status" element={<StatusPage />} />
              <Route path="/discover" element={<DiscoverPage />} />
              <Route path="/models" element={<ModelsPage />} />
              <Route path="/ftp" element={<FtpPage />} />
              <Route path="/bedrock" element={<BedrockPage />} />
              <Route path="/block-preview" element={<Navigate to="/models" replace />} />
              <Route path="/friends" element={<FriendsPage />} />
              <Route path="/console" element={<ConsolePage />} />
              <Route path="/mac-tools" element={<MacToolsPage />} />
              <Route path="/admin" element={<AdminPage />} />
              <Route path="/studio" element={<ModelStudioPage />} />
            </Routes>
            </Suspense>
            </PageBoundary>
          </main>
        </div>
        <ExportHost />
        <OperationsPanel />
        <UpdateModal />
        {expiryNotices.length > 0 && (
          <div className="fixed top-12 left-1/2 -translate-x-1/2 z-[400] space-y-2 w-[min(520px,90vw)]">
            {expiryNotices.map((n) => (
              <div key={n.key} className={'flex items-start gap-3 px-4 py-3 rounded-xl border shadow-2xl text-sm ' + (n.tone === 'warn' ? 'bg-amber-950/95 border-amber-500/50 text-amber-100' : 'bg-bg-secondary border-border text-text-primary')}>
                <G n={n.tone === 'warn' ? 'hourglass' : 'trash'} />
                <span className="flex-1">{n.text}</span>
                <button onClick={() => setExpiryNotices((prev) => prev.filter((x) => x.key !== n.key))} className="text-text-muted hover:text-text-primary"><G n="x" /></button>
              </div>
            ))}
          </div>
        )}
        <AssistHost />
      </div>
      {closeConfirm && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[500]">
          <div className="bg-bg-secondary border border-border rounded-2xl p-6 w-[400px] shadow-2xl">
            <h2 className="text-base font-bold text-text-primary mb-2">¿Cerrar el launcher?</h2>
            <p className="text-sm text-text-muted mb-5">
              Hay una operación en curso. Si cierras ahora, podría interrumpirse y dejar archivos incompletos.
            </p>
            <div className="flex gap-3">
              <button onClick={() => setCloseConfirm(false)}
                className="flex-1 py-2 border border-border text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors">
                Cancelar
              </button>
              <button onClick={() => window.api.window.confirmClose()}
                className="flex-1 py-2 bg-red-500 hover:bg-red-400 text-white rounded-lg text-sm font-medium transition-colors">
                Cerrar de todas formas
              </button>
            </div>
          </div>
        </div>
      )}
    </HashRouter>
  )
}
