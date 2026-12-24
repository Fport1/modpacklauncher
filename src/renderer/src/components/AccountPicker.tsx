import { useState } from 'react'
import { useStore } from '../store'
import SkinAvatar from './SkinAvatar'
import type { MinecraftAccount } from '../../../shared/types'
import G from './ui/Glyph'

// Selector de cuenta de Minecraft: la elegida con su cara y, al pulsar, las demás
// debajo. La lista se abre dentro del propio cuadro (no flotando) para que nunca
// quede cortada en una ventana pequeña.

function Face({ acc }: { acc: MinecraftAccount }): JSX.Element {
  return (
    <span className="w-9 h-9 rounded-lg overflow-hidden bg-accent/15 flex items-center justify-center flex-shrink-0">
      {acc.type === 'microsoft'
        ? <SkinAvatar uuid={acc.uuid} username={acc.username} />
        : <span className="text-accent text-sm font-bold">{acc.username[0].toUpperCase()}</span>}
    </span>
  )
}

function Info({ acc }: { acc: MinecraftAccount }): JSX.Element {
  return (
    <span className="flex-1 min-w-0">
      <span data-no-translate className="block text-sm font-semibold text-text-primary truncate">{acc.username}</span>
      <span className="block text-[11px] text-text-muted">{acc.type === 'microsoft' ? 'Premium' : 'No premium'}</span>
    </span>
  )
}

export default function AccountPicker({ value, onChange }: { value: string | null; onChange: (id: string) => void }): JSX.Element | null {
  const accounts = useStore((s) => s.accounts)
  const [open, setOpen] = useState(false)
  const current = accounts.find((a) => a.id === value) ?? accounts[0]
  if (!current) return null
  const several = accounts.length > 1

  return (
    <div className={`rounded-xl border bg-bg-primary overflow-hidden transition-colors ${open ? 'border-accent/60' : 'border-border'}`}>
      <button type="button" onClick={() => several && setOpen((v) => !v)} aria-expanded={several ? open : undefined}
        className={`w-full flex items-center gap-3 px-3 py-2.5 text-left ${several ? 'hover:bg-bg-hover transition-colors' : 'cursor-default'}`}>
        <Face acc={current} />
        <Info acc={current} />
        {several && (
          <span className="flex items-center gap-1.5 text-xs text-text-muted">
            Cambiar
            <G n="chevronDown" className={`transition-transform ${open ? 'rotate-180' : ''}`} />
          </span>
        )}
      </button>
      {open && several && (
        <div role="listbox" className="border-t border-border max-h-52 overflow-y-auto p-1.5 space-y-0.5">
          {accounts.map((acc) => {
            const on = acc.id === current.id
            return (
              <button key={acc.id} type="button" role="option" aria-selected={on}
                onClick={() => { onChange(acc.id); setOpen(false) }}
                className={`w-full flex items-center gap-3 px-2 py-1.5 rounded-lg text-left transition-colors ${on ? 'bg-accent/10' : 'hover:bg-bg-hover'}`}>
                <Face acc={acc} />
                <Info acc={acc} />
                {on && <G n="check" className="text-accent mr-1" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
