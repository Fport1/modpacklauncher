import { useEffect, useLayoutEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store'
import AccountAdder from './AccountAdder'
import SkinAvatar from './SkinAvatar'
import G, { type GlyphName } from './ui/Glyph'

// Tutorial de la primera vez: bienvenida, la cuenta (lo único imprescindible) y un paseo por
// el menú señalando cada sitio. Sale solo en una instalación nueva y se puede repetir desde
// Ajustes. Y, mientras no haya cuenta, un aviso arriba en todas las páginas.

const DONE = 'ml-onboarding-done'

interface TourStop { target: string; route: string; icon: GlyphName; title: string; text: string }

const TOUR: TourStop[] = [
  { target: 'a[href="#/instances"]', route: '/instances', icon: 'gamepad', title: 'Instancias', text: 'Cada instancia es un Minecraft aparte: su versión, sus mods y sus mundos. Pulsa «Nueva instancia» para crear una y «Jugar» para abrirla. La primera vez descarga lo que falte, incluido Java.' },
  { target: 'a[href="#/modpacks"]', route: '/modpacks', icon: 'package', title: 'Modpacks', text: '¿Te han pasado un modpack? Pega aquí su enlace o abre su archivo .fpack. Se instala entero y luego se actualiza cuando el creador saca una versión nueva.' },
  { target: 'a[href="#/discover"]', route: '/discover', icon: 'search', title: 'Explorar', text: 'Busca mods, modpacks, texturas y shaders, e instálalos en la instancia que elijas. Ya salen los que valen para tu versión.' },
  { target: 'a[href="#/friends"]', route: '/friends', icon: 'users', title: 'Amigos', text: 'Habla con tus amigos y mira a qué están jugando.' },
  { target: '[data-tour="ai"]', route: '/home', icon: 'sparkles', title: 'La IA', text: 'Si el juego se cierra o va lento, pregúntale. Mira qué ha pasado y te propone cómo arreglarlo.' },
  { target: 'a[href="#/settings"]', route: '/settings', icon: 'settings', title: 'Tu cuenta y los ajustes', text: 'Aquí cambias de cuenta, la memoria del juego, el idioma y todo lo demás. Este tutorial también se puede repetir desde Ajustes.' },
]

export function startTutorial(): void { window.dispatchEvent(new Event('ml:tutorial')) }

export default function Onboarding(): JSX.Element {
  const navigate = useNavigate()
  const accounts = useStore((s) => s.accounts)
  const activeId = useStore((s) => s.activeAccountId)
  const account = accounts.find((a) => a.id === activeId) ?? accounts[0]
  // null = cerrado; 0 bienvenida, 1 cuenta, 2… paseo, y al final qué hacer primero
  const [step, setStep] = useState<number | null>(null)
  const [skipAsk, setSkipAsk] = useState(false)
  const [adding, setAdding] = useState(false)
  const end = 2 + TOUR.length

  useEffect(() => {
    if (!localStorage.getItem(DONE)) {
      // Quien ya usaba el launcher (tiene cuenta o instancias) no necesita que se lo expliquen
      window.api.instances.list().then((list) => {
        // La del Minecraft oficial aparece sola en un equipo que lo tenga: no cuenta
        if (useStore.getState().accounts.length || list.some((i) => i.kind !== 'dotminecraft')) localStorage.setItem(DONE, '1')
        else setStep(0)
      }).catch(() => {})
    }
    const again = (): void => { setSkipAsk(false); setStep(0) }
    window.addEventListener('ml:tutorial', again)
    return () => window.removeEventListener('ml:tutorial', again)
  }, [])

  function go(n: number): void {
    setSkipAsk(false)
    setStep(n)
    const stop = TOUR[n - 2]
    if (stop) navigate(stop.route)
  }
  function finish(to?: string): void {
    localStorage.setItem(DONE, '1')
    setStep(null)
    navigate(to ?? '/home')
  }

  if (step === null) return <>{accounts.length === 0 && <NoAccountBar onAdd={() => setAdding(true)} />}{adding && accounts.length === 0 && <AddDialog onClose={() => setAdding(false)} />}</>

  const stop = TOUR[step - 2]
  if (stop) return <TourCard key={step} stop={stop} n={step - 1} total={TOUR.length} onBack={() => go(step - 1)} onNext={() => go(step + 1)} onSkip={() => go(end)} />

  return (
    <div className="fixed inset-0 z-[600] bg-black/75 backdrop-blur-sm flex items-center justify-center px-4 pt-14 pb-4">
      <div className="w-[520px] max-w-full max-h-full overflow-y-auto bg-bg-secondary border border-border rounded-3xl shadow-2xl p-7">
        {step === 0 && (
          <>
            <Badge icon="rocket" />
            <h2 className="text-2xl font-bold text-text-primary mt-5">Te damos la bienvenida a Modpack Launcher</h2>
            <p className="text-sm text-text-secondary mt-2 leading-relaxed">Con este programa juegas a Minecraft Java, con mods o sin ellos, y te unes a los modpacks de otros con un enlace. En un minuto te enseñamos lo básico.</p>
            <div className="flex gap-3 mt-7">
              <button onClick={() => go(accounts.length ? end : 1)} className={SECOND}>Saltar</button>
              <button onClick={() => go(1)} className={MAIN}>Empezar</button>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <Badge icon="user" />
            <p className="text-[11px] font-bold uppercase tracking-widest text-amber-300 mt-5">Imprescindible para jugar</p>
            <h2 className="text-2xl font-bold text-text-primary mt-1">Pon tu cuenta de Minecraft</h2>
            {account ? (
              <>
                <p className="text-sm text-text-secondary mt-2">Ya está. Jugarás con esta cuenta:</p>
                <div className="flex items-center gap-3.5 p-4 mt-4 rounded-2xl border border-accent/50 bg-accent/10">
                  <span className="w-12 h-12 rounded-xl overflow-hidden bg-accent/20 flex items-center justify-center">
                    {account.type === 'microsoft' ? <SkinAvatar uuid={account.uuid} username={account.username} /> : <span className="text-lg text-accent font-bold">{account.username[0].toUpperCase()}</span>}
                  </span>
                  <span className="flex-1 min-w-0"><span data-no-translate className="block font-bold text-text-primary truncate">{account.username}</span><span className="block text-xs text-text-muted">{account.type === 'microsoft' ? 'Premium' : 'No premium'}</span></span>
                  <G n="checkCircle" size={22} className="text-accent" />
                </div>
              </>
            ) : (
              <>
                <p className="text-sm text-text-secondary mt-2 leading-relaxed">Sin una cuenta el juego no se puede abrir. Elige la tuya:</p>
                <div className="mt-4"><AccountAdder /></div>
              </>
            )}
            {skipAsk && !account && (
              <p className="mt-4 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/40 text-sm text-amber-100"><G n="warning" /> Sin cuenta no podrás jugar. Puedes ponerla después con el aviso que verás arriba.</p>
            )}
            <div className="flex gap-3 mt-6">
              <button onClick={() => go(0)} className={SECOND}>Atrás</button>
              {account ? <button onClick={() => go(2)} className={MAIN}>Siguiente</button>
                : <button onClick={() => (skipAsk ? go(2) : setSkipAsk(true))} className={SECOND}>{skipAsk ? 'Seguir sin cuenta' : 'Ahora no'}</button>}
            </div>
          </>
        )}

        {step === end && (
          <>
            <Badge icon="party" />
            <h2 className="text-2xl font-bold text-text-primary mt-5">¿Por dónde quieres empezar?</h2>
            {!account && (
              <button onClick={() => go(1)} className="w-full flex items-center gap-3 mt-4 px-4 py-3 rounded-xl bg-amber-500/15 border border-amber-500/50 text-left text-sm text-amber-100 hover:bg-amber-500/20">
                <G n="warning" size={18} /><span className="flex-1">Aún no has puesto tu cuenta y no podrás jugar. <b>Ponerla ahora</b></span>
              </button>
            )}
            <div className="space-y-2.5 mt-4">
              {([
                ['/modpacks', 'package', 'Instalar un modpack', 'Tengo un enlace, un archivo .fpack o un código QR'],
                ['/instances', 'gamepad', 'Crear una instancia', 'Minecraft normal o con los mods que yo elija'],
                ['/discover', 'search', 'Ver qué hay', 'Buscar modpacks y mods'],
              ] as [string, GlyphName, string, string][]).map(([to, icon, title, hint]) => (
                <button key={to} onClick={() => finish(to)} className="w-full flex items-center gap-3.5 p-3.5 rounded-2xl border border-border hover:border-accent/60 hover:bg-bg-hover text-left transition-colors">
                  <span className="w-10 h-10 rounded-xl bg-accent/15 text-accent flex items-center justify-center flex-shrink-0"><G n={icon} size={20} /></span>
                  <span className="flex-1 min-w-0"><span className="block text-sm font-bold text-text-primary">{title}</span><span className="block text-xs text-text-muted">{hint}</span></span>
                  <G n="chevronRight" className="text-text-muted" />
                </button>
              ))}
            </div>
            <button onClick={() => finish()} className="w-full mt-4 text-sm text-text-muted hover:text-text-primary transition-colors">Ir al inicio</button>
          </>
        )}
      </div>
    </div>
  )
}

const MAIN = 'flex-1 py-3 bg-accent hover:bg-accent-hover text-white rounded-xl text-sm font-bold transition-colors'
const SECOND = 'flex-1 py-3 border border-border text-text-secondary hover:text-text-primary rounded-xl text-sm transition-colors'

function Badge({ icon }: { icon: GlyphName }): JSX.Element {
  return <span className="w-14 h-14 rounded-2xl bg-accent/15 text-accent flex items-center justify-center"><G n={icon} size={28} /></span>
}

/** Señala un botón del menú: todo lo demás se oscurece y la explicación sale al lado. */
function TourCard({ stop, n, total, onBack, onNext, onSkip }: { stop: TourStop; n: number; total: number; onBack: () => void; onNext: () => void; onSkip: () => void }): JSX.Element {
  const [box, setBox] = useState<DOMRect | null>(null)
  useLayoutEffect(() => {
    const place = (): void => {
      const el = document.querySelector(`aside ${stop.target}`)
      el?.scrollIntoView({ block: 'nearest' })
      setBox(el?.getBoundingClientRect() ?? null)
    }
    place()
    const t = setTimeout(place, 150)
    window.addEventListener('resize', place)
    return () => { clearTimeout(t); window.removeEventListener('resize', place) }
  }, [stop.target])
  useEffect(() => {
    const k = (e: KeyboardEvent): void => { if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); onNext() } else if (e.key === 'ArrowLeft') onBack() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onNext, onBack])

  const H = 250
  const top = box ? Math.max(56, Math.min(window.innerHeight - H - 16, box.top + box.height / 2 - 60)) : 80
  return (
    <div className="fixed inset-0 z-[600]">
      {box
        ? <div className="absolute rounded-2xl ring-2 ring-accent pointer-events-none" style={{ left: box.left - 5, top: box.top - 5, width: box.width + 10, height: box.height + 10, boxShadow: '0 0 0 9999px rgba(0,0,0,0.72)' }} />
        : <div className="absolute inset-0 bg-black/70" />}
      <div className="absolute w-[380px] max-w-[calc(100vw-110px)] bg-bg-secondary border border-accent/40 rounded-2xl shadow-2xl p-5" style={{ left: (box?.right ?? 72) + 20, top }}>
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-accent/15 text-accent flex items-center justify-center"><G n={stop.icon} size={20} /></span>
          <h2 className="flex-1 text-base font-bold text-text-primary">{stop.title}</h2>
          <span className="text-xs text-text-muted tabular-nums">{n} / {total}</span>
        </div>
        <p className="text-sm text-text-secondary leading-relaxed mt-3">{stop.text}</p>
        <div className="flex items-center gap-2 mt-4">
          <button onClick={onSkip} className="text-xs text-text-muted hover:text-text-primary mr-auto">Saltar el paseo</button>
          <button onClick={onBack} className="px-3.5 py-2 rounded-xl border border-border text-sm text-text-secondary hover:text-text-primary">Atrás</button>
          <button onClick={onNext} className="px-4 py-2 rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-bold">Siguiente</button>
        </div>
      </div>
    </div>
  )
}

/** Aviso fijo mientras no haya ninguna cuenta */
function NoAccountBar({ onAdd }: { onAdd: () => void }): JSX.Element {
  return (
    <div className="flex items-center gap-3 px-5 py-2.5 bg-amber-500/15 border-b border-amber-500/50 flex-shrink-0">
      <G n="warning" size={18} className="text-amber-300" />
      <p className="flex-1 text-sm text-amber-100"><b>Falta tu cuenta de Minecraft.</b> <span>Sin ella no se puede jugar.</span></p>
      <button onClick={onAdd} className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-sm font-bold transition-colors">Poner mi cuenta</button>
    </div>
  )
}

function AddDialog({ onClose }: { onClose: () => void }): JSX.Element {
  return (
    <div className="fixed inset-0 z-[600] bg-black/70 backdrop-blur-sm flex items-center justify-center px-4 pt-14 pb-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="w-[480px] max-w-full max-h-full overflow-y-auto bg-bg-secondary border border-border rounded-2xl shadow-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-text-primary">Pon tu cuenta de Minecraft</h2>
          <button onClick={onClose} title="Cerrar" className="w-8 h-8 flex items-center justify-center rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-hover"><G n="x" size={16} /></button>
        </div>
        <AccountAdder onAdded={onClose} />
      </div>
    </div>
  )
}
