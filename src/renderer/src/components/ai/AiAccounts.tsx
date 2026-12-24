import { useEffect, useRef, useState } from 'react'
import type { AiToolId, AiToolMissing } from '../../../../shared/types'
import { useStore } from '../../store'
import { CLAUDE_PATH, OPENAI_PATH } from '../aiLogos'
import G from '../ui/Glyph'

// Cuentas de IA: ChatGPT se conecta y se usa dentro del launcher (a través de Codex, la
// herramienta oficial de OpenAI). Claude no deja usar su suscripción dentro de otras apps, así
// que con la cuenta se abre su programa oficial, ya conectado al launcher.

const clean = (e: unknown): string => e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'Algo ha fallado'
const PLAN: Record<string, string> = { free: 'Gratis', go: 'Go', plus: 'Plus', pro: 'Pro', team: 'Team', business: 'Business', enterprise: 'Enterprise', edu: 'Edu' }

type Status = Awaited<ReturnType<typeof window.api.aiChat.chatgptStatus>>

/** Guarda en Ajustes si se usa la cuenta de ChatGPT */
async function setUse(on: boolean): Promise<void> {
  const { settings, setSettings } = useStore.getState()
  const patch = { aiChatgpt: on, ...(!on && settings.aiDefaultId === 'chatgpt' ? { aiDefaultId: undefined } : {}) }
  await window.api.settings.set(patch)
  setSettings(patch)
}

export default function AiAccounts({ onAddKey, onOpenClaude, onReady }: {
  /** Llevar a añadir una clave de API */
  onAddKey?: () => void
  /** Abrir Claude Code; por defecto, el del launcher en general */
  onOpenClaude?: () => Promise<{ opened: true } | { missing: AiToolMissing }>
  /** La cuenta de ChatGPT quedó lista para usarse */
  onReady?: () => void
}): JSX.Element {
  const using = useStore((s) => !!s.settings.aiChatgpt)
  const [st, setSt] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [missing, setMissing] = useState<AiToolMissing | null>(null)
  const [installing, setInstalling] = useState(false)
  const alive = useRef(true)

  async function check(): Promise<Status | null> {
    const s = await window.api.aiChat.chatgptStatus().catch((e) => { if (alive.current) setError(clean(e)); return { installed: true, connected: false } as Status })
    if (alive.current) setSt(s)
    return s
  }
  useEffect(() => { alive.current = true; void check(); return () => { alive.current = false; window.api.aiChat.chatgptCancel().catch(() => {}) } }, [])

  // Recién instalado Codex en la terminal: se detecta solo
  useEffect(() => {
    if (!installing) return
    const t = setInterval(() => { void check().then((s) => { if (s?.installed && alive.current) { setInstalling(false); setMissing(null) } }) }, 5000)
    return () => clearInterval(t)
  }, [installing])

  async function connect(): Promise<void> {
    setBusy(true); setError('')
    try {
      const s = await window.api.aiChat.chatgptLogin()
      if (!alive.current) return
      setSt(s)
      if (s.connected) { await setUse(true); onReady?.() }
    } catch (e) { if (alive.current) setError(clean(e)) }
    finally { if (alive.current) setBusy(false) }
  }

  async function install(tool: AiToolId): Promise<void> {
    setError('')
    try {
      const m = await window.api.aiAgent.installTool(tool)
      setMissing(m)
      if (!m.needsNode && tool === 'codex') setInstalling(true)
    } catch (e) { setError(clean(e)) }
  }

  async function openClaude(): Promise<void> {
    setError('')
    try {
      const r = await (onOpenClaude ? onOpenClaude() : window.api.aiAgent.openLauncherTerminal('claude'))
      setMissing('missing' in r ? r.missing : null)
    } catch (e) { setError(clean(e)) }
  }

  const ready = st?.connected && using
  const main = 'px-4 py-2 rounded-xl text-sm font-semibold transition-colors disabled:opacity-60 whitespace-nowrap'

  return (
    <div className="space-y-2.5">
      <div className={`flex items-center gap-3.5 p-4 rounded-2xl border ${ready ? 'border-accent/40 bg-accent/5' : 'border-border bg-bg-primary/60'}`}>
        <span className="w-10 h-10 rounded-xl bg-white/10 text-text-primary flex items-center justify-center flex-shrink-0"><svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor"><path d={OPENAI_PATH} /></svg></span>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-text-primary">ChatGPT</p>
          <p className="text-xs text-text-muted leading-snug">
            {!st ? 'Comprobando…'
              : ready ? <><span data-no-translate>{st.email ?? 'Cuenta conectada'}</span>{st.plan && PLAN[st.plan] ? ` · ${PLAN[st.plan]}` : ''}</>
              : busy ? 'Inicia sesión en la página que se ha abierto en tu navegador.'
              : st.connected ? <>Ya hay una sesión en este equipo{st.email ? <> (<span data-no-translate>{st.email}</span>)</> : ''}.</>
              : st.installed ? 'Inicia sesión con tu cuenta: usa tu plan, sin claves de API.'
              : 'Usa tu plan de ChatGPT, sin claves de API. Hace falta Codex, el programa oficial de OpenAI.'}
          </p>
        </div>
        {!st ? null
          : ready ? <button onClick={() => void setUse(false)} className={`${main} border border-border text-text-secondary hover:text-text-primary`}>Dejar de usar</button>
          : busy ? <button onClick={() => window.api.aiChat.chatgptCancel().catch(() => {}).finally(() => setBusy(false))} className={`${main} border border-border text-text-secondary hover:text-text-primary`}>Cancelar</button>
          : st.installed ? <button onClick={connect} className={`${main} bg-accent hover:bg-accent-hover text-white`}>{st.connected ? 'Usar esta cuenta' : 'Conectar'}</button>
          : <button onClick={() => install('codex')} className={`${main} bg-accent hover:bg-accent-hover text-white`}>Instalar Codex</button>}
      </div>

      <div className="flex items-center gap-3.5 p-4 rounded-2xl border border-border bg-bg-primary/60">
        <span className="w-10 h-10 rounded-xl bg-[#d97757]/20 text-[#e8a488] flex items-center justify-center flex-shrink-0"><svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor"><path d={CLAUDE_PATH} /></svg></span>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-text-primary">Claude</p>
          <p className="text-xs text-text-muted leading-snug">Anthropic no deja usar tu plan de Claude dentro de otras apps. Con tu cuenta se abre Claude Code en su ventana, ya conectado al launcher. Para chatear aquí dentro hace falta una clave de API.</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <button onClick={openClaude} className={`${main} bg-[#d97757] hover:bg-[#c96747] text-white`}>Abrir Claude</button>
          {onAddKey && <button onClick={onAddKey} className="text-xs text-text-muted hover:text-text-primary transition-colors">Usar clave de API</button>}
        </div>
      </div>

      {missing && (
        <div className="p-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 space-y-2.5">
          <p className="text-sm font-semibold text-amber-100">{`${missing.name} no está instalado en este equipo`}</p>
          <p className="text-xs text-amber-200/80">{missing.needsNode
            ? 'Se instala con npm, que viene con Node.js, y no lo tienes. Descarga Node.js (la versión LTS), instálalo, cierra y vuelve a abrir el launcher, y pulsa otra vez.'
            : installing ? 'Se ha abierto una terminal que lo instala. Cuando termine podrás conectar tu cuenta aquí mismo.'
            : 'Se instala con su orden oficial en una terminal que se abre sola.'}</p>
          <div className="flex items-center gap-3">
            {missing.needsNode
              ? <button onClick={() => window.api.shell.openExternal('https://nodejs.org/')} className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-xs font-bold">Descargar Node.js</button>
              : <button onClick={() => install(missing.tool)} className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-xs font-bold">{installing ? 'Instalar de nuevo' : 'Instalar'}</button>}
            <button onClick={() => { setMissing(null); setInstalling(false) }} className="text-xs text-amber-200/70 hover:text-amber-100">Cerrar</button>
          </div>
        </div>
      )}
      {error && !error.includes('CODEX_MISSING') && <p className="text-xs text-red-400"><G n="warning" /> {error}</p>}
    </div>
  )
}
