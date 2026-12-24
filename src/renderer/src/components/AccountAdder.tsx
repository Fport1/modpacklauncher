import { useState } from 'react'
import { useStore } from '../store'
import { OFFLINE_USERNAME_REGEX } from '../../../shared/types'
import G from './ui/Glyph'

// Añadir la primera cuenta sin pasar por Ajustes: Microsoft (premium) o sin conexión.

const clean = (e: unknown): string => e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'No se pudo añadir la cuenta'

export default function AccountAdder({ onAdded }: { onAdded?: () => void }): JSX.Element {
  const [mode, setMode] = useState<'pick' | 'offline'>('pick')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function add(login: () => Promise<Awaited<ReturnType<typeof window.api.auth.loginOffline>>>): Promise<void> {
    setBusy(true); setError('')
    try {
      const acc = await login()
      useStore.getState().addAccount(acc)
      await window.api.auth.setActive(acc.id)
      onAdded?.()
    } catch (e) { setError(clean(e)) }
    finally { setBusy(false) }
  }

  function addOffline(): void {
    if (busy) return
    if (!OFFLINE_USERNAME_REGEX.test(name)) { setError('Solo letras, números y - _ ! . (sin espacios)'); return }
    void add(() => window.api.auth.loginOffline(name))
  }

  return (
    <div className="space-y-2.5">
      <button onClick={() => add(() => window.api.auth.loginMicrosoft())} disabled={busy}
        className="w-full flex items-center gap-3.5 p-4 rounded-2xl bg-accent hover:bg-accent-hover disabled:opacity-60 text-white text-left transition-colors">
        <svg width="22" height="22" viewBox="0 0 24 24" className="flex-shrink-0"><path fill="#f25022" d="M2 2h9.5v9.5H2z" /><path fill="#7fba00" d="M12.5 2H22v9.5h-9.5z" /><path fill="#00a4ef" d="M2 12.5h9.5V22H2z" /><path fill="#ffb900" d="M12.5 12.5H22V22h-9.5z" /></svg>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-bold">{busy && mode === 'pick' ? 'Termina en la ventana de Microsoft…' : 'Iniciar sesión con Microsoft'}</span>
          <span className="block text-xs text-white/80">Si compraste Minecraft. Entra en cualquier servidor y con tu skin.</span>
        </span>
      </button>
      {mode === 'pick' ? (
        <button onClick={() => { setMode('offline'); setError('') }} disabled={busy}
          className="w-full flex items-center gap-3.5 p-4 rounded-2xl border border-border hover:border-white/25 disabled:opacity-60 text-left transition-colors">
          <G n="user" size={22} className="text-text-muted" />
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-bold text-text-primary">No tengo Minecraft comprado</span>
            <span className="block text-xs text-text-muted">Solo eliges un nombre. Sirve para un jugador y servidores que admitan no premium.</span>
          </span>
        </button>
      ) : (
        <div className="p-4 rounded-2xl border border-border space-y-2">
          <label className="block text-xs text-text-muted">Tu nombre en el juego</label>
          <div className="flex gap-2">
            <input autoFocus value={name} onChange={(e) => { setName(e.target.value.replace(/\s/g, '')); setError('') }} onKeyDown={(e) => { if (e.key === 'Enter') addOffline() }} maxLength={32}
              className="flex-1 min-w-0 bg-bg-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent" />
            <button onClick={addOffline} disabled={busy || !name} className="px-4 py-2 bg-accent hover:bg-accent-hover disabled:bg-accent/40 text-white text-sm font-semibold rounded-lg transition-colors">Usar este nombre</button>
          </div>
        </div>
      )}
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  )
}
