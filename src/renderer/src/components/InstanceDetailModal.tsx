import { useEffect, useRef, useState, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../store'
import { shallow } from 'zustand/shallow'
import type { Instance } from '../../../shared/types'
import type { InstalledMeta } from '../../../preload'
import { startHosting } from '../lib/assist/session'
import NbtFileView, { type NbtKind } from './ftp/NbtFileView'
import { fileKindOf, localJoin, PLAYER_FILE } from './ftp/shared'
import type { CloseRequest } from './ftp/EditorShell'
import ZoomableImage from './ZoomableImage'
import { nav } from '../nav'
import { useT } from '../i18n'
import { IconCube, IconSettings, IconGlobe, IconPalette, IconSun, IconCamera, IconTerminal, IconSliders } from './ui/icons'
import { getMonacoLanguage } from '../lib/monacoLanguage'
import { dominantColor } from '../lib/dominantColor'
import { cachedInstanceIcon, cachedInstanceColor, loadInstanceIcon } from '../lib/instanceIcons'
import WorldDatapacks from './WorldDatapacks'
import WorldPlayers from './WorldPlayers'
import WorldCleanup from './WorldCleanup'
import RegionView from './ftp/RegionView'
import AiContextModal from './AiContextModal'
import ContentBrowser, { type BrowseTarget, type InstalledIndex } from './content/ContentBrowser'
import type { ProjectRef } from '../lib/contentSources'
import type { DetailTab } from './explore/ExploreDetail'
import { resolveDownloadUrl } from '../lib/contentSources'
import { lazy, Suspense } from 'react'
import G from './ui/Glyph'
const ConfigFileEditor = lazy(() => import('./ConfigFileEditor'))

type Tab = 'mods' | 'config' | 'worlds' | 'resourcepacks' | 'shaderpacks' | 'screenshots' | 'console' | 'options'
type SortKey = 'name-asc' | 'name-desc' | 'size-asc' | 'size-desc' | 'date-asc' | 'date-desc'

interface ModMeta {
  name?: string; author?: string; iconBase64?: string; clientSide?: string; serverSide?: string; hasUpdate?: boolean; projectId?: string; installedVersionId?: string
  source?: InstalledMeta['source']; title?: string; pageUrl?: string; update?: InstalledMeta['update']
  cfModId?: number; cfFileId?: number; f1ProjectId?: string; f1VersionId?: string
  modIds?: string[]; requires?: string[]
}

/**
 * Junta lo leído del archivo (nombre e icono del jar) con lo que dice la
 * fuente que lo identificó. keepIcon: el icono del propio archivo manda
 * (packs de texturas, que traen pack.png).
 */
function mergeMeta(prev: ModMeta | undefined, info: InstalledMeta, keepIcon = false): ModMeta {
  const icon = info.iconUrl && !(keepIcon && prev?.iconBase64) ? { iconBase64: info.iconUrl } : {}
  return {
    ...prev, ...icon,
    clientSide: info.clientSide, serverSide: info.serverSide, hasUpdate: info.hasUpdate,
    // projectId solo para Modrinth: con él se abre su ficha y se cambia de versión
    projectId: info.source === 'modrinth' || !info.source ? info.projectId : undefined,
    installedVersionId: info.installedVersionId,
    source: info.source, title: info.title, pageUrl: info.pageUrl, update: info.update,
    cfModId: info.cfModId, cfFileId: info.cfFileId, f1ProjectId: info.f1ProjectId, f1VersionId: info.f1VersionId
  }
}
interface ModFile { filename: string; size: number; enabled: boolean; date: number; meta?: ModMeta }
interface WorldFolder { name: string; lastPlayed?: number; iconBase64?: string; size?: number }
interface ScreenshotFile { filename: string; filePath: string; date: number; size: number }
interface ConfigFile { name: string; size: number; date: number; isDir: boolean }
interface CrashReport { filename: string; date: number }

// ─── helpers ────────────────────────────────────────────────────────────────

function formatSize(bytes: number): string {
  if (bytes === 0) return '—'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
function formatDate(ms?: number): string {
  if (!ms) return '—'
  const d = new Date(ms)
  return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}
function mediaUrl(filePath: string): string {
  return 'media:///' + filePath.replace(/\\/g, '/')
}
function displayName(filename: string): string {
  return filename.endsWith('.disabled') ? filename.slice(0, -'.disabled'.length) : filename
}

// ─── sub-components ─────────────────────────────────────────────────────────

function SearchBar({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="relative flex-1 min-w-0">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none">
        <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
      </svg>
      <input type="text" value={value} onChange={e => onChange(e.target.value)} placeholder="Buscar..."
        className="w-full pl-7 pr-6 py-1.5 text-xs bg-bg-primary border border-border rounded-lg text-text-primary focus:outline-none focus:border-accent" />
      {value && (
        <button onClick={() => onChange('')}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary transition-colors">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      )}
    </div>
  )
}

function SortSelect({ value, onChange, withDate }: {
  value: SortKey; onChange: (v: SortKey) => void; withDate?: boolean
}) {
  const opts: { key: SortKey; label: string }[] = [
    { key: 'name-asc',  label: 'Nombre A–Z' },
    { key: 'name-desc', label: 'Nombre Z–A' },
    { key: 'size-asc',  label: 'Tamaño (menor primero)' },
    { key: 'size-desc', label: 'Tamaño (mayor primero)' },
    ...(withDate ? [
      { key: 'date-asc'  as SortKey, label: 'Fecha (más antigua primero)' },
      { key: 'date-desc' as SortKey, label: 'Fecha (más reciente primero)' },
    ] : [])
  ]
  return (
    <select value={value} onChange={e => onChange(e.target.value as SortKey)}
      className="text-xs bg-bg-primary border border-border rounded-lg px-2 py-1.5 text-text-secondary focus:outline-none flex-shrink-0">
      {opts.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
    </select>
  )
}

function EnabledFilter({ value, onChange }: {
  value: 'all' | 'active' | 'inactive'
  onChange: (v: 'all' | 'active' | 'inactive') => void
}) {
  const opts: { key: 'all' | 'active' | 'inactive'; label: string }[] = [
    { key: 'all', label: 'Todos' },
    { key: 'active', label: 'Activos' },
    { key: 'inactive', label: 'Inactivos' },
  ]
  return (
    <div className="flex rounded-lg border border-border overflow-hidden flex-shrink-0">
      {opts.map(o => (
        <button key={o.key} onClick={() => onChange(o.key)}
          className={`px-2 py-1.5 text-xs transition-colors ${value === o.key ? 'bg-accent text-white' : 'text-text-muted hover:text-text-secondary bg-bg-primary'}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

function FolderBtn({ onClick, label = 'Abrir carpeta' }: { onClick: () => void; label?: string }) {
  return (
    <button onClick={onClick} title={label}
      className="flex items-center gap-1 text-xs text-text-muted hover:text-accent transition-colors flex-shrink-0 px-2 py-1.5 border border-border rounded-lg hover:border-accent/50">
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z" />
      </svg>
      {label}
    </button>
  )
}

function GameLockedBanner() {
  return (
    <div className="flex items-center gap-2 px-3 py-2 bg-amber-500/10 border border-amber-500/30 rounded-lg text-xs text-amber-400 flex-shrink-0">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0110 0v4" />
      </svg>
      El juego está en ejecución. Ciérralo antes de modificar estos archivos.
    </div>
  )
}

const EMPTY_LOGS: string[] = []

function ConfirmDialog({ title, message, confirmLabel = 'Eliminar', onConfirm, onCancel }: {
  title: string; message: string; confirmLabel?: string
  onConfirm: () => void; onCancel: () => void
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onCancel])
  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-[70]" onClick={onCancel}>
      <div className="bg-bg-secondary border border-border rounded-xl p-5 max-w-sm w-full mx-4 shadow-2xl" onClick={e => e.stopPropagation()}>
        <h3 className="font-semibold text-text-primary mb-1.5">{title}</h3>
        <p className="text-sm text-text-secondary mb-5">{message}</p>
        <div className="flex gap-2 justify-end">
          <button onClick={onCancel}
            className="px-4 py-1.5 text-sm text-text-secondary border border-border rounded-lg hover:bg-bg-hover transition-colors">
            Cancelar
          </button>
          <button onClick={onConfirm}
            className="px-4 py-1.5 text-sm text-white bg-red-500 hover:bg-red-600 rounded-lg transition-colors">
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

function CtxMenu({ x, y, items, onClose }: {
  x: number; y: number
  items: { label: string; danger?: boolean; action: () => void }[]
  onClose: () => void
}) {
  const menuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Los clics dentro del menú no lo cierran aquí: si se cerrara antes de que
    // el clic llegue a la opción, la opción nunca se ejecutaría
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) onClose() }
    window.addEventListener('click', close, true)
    window.addEventListener('contextmenu', close, true)
    return () => { window.removeEventListener('click', close, true); window.removeEventListener('contextmenu', close, true) }
  }, [onClose])
  const [pos, setPos] = useState({ left: x, top: y })
  useEffect(() => {
    if (!menuRef.current) return
    const { offsetWidth: w, offsetHeight: h } = menuRef.current
    const vw = window.innerWidth, vh = window.innerHeight
    setPos({ left: x + w > vw ? vw - w - 4 : x, top: y + h > vh ? vh - h - 4 : y })
  }, [x, y])
  return (
    <div ref={menuRef} className="fixed bg-bg-card border border-border rounded-xl shadow-2xl py-1 z-[80] min-w-40"
      style={{ left: pos.left, top: pos.top }} onClick={e => e.stopPropagation()}>
      {items.map((item, i) => (
        <button key={i} onClick={() => { item.action(); onClose() }}
          className={`w-full text-left px-3 py-2 text-xs transition-colors ${item.danger ? 'text-red-400 hover:bg-red-500/10' : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'}`}>
          {item.label}
        </button>
      ))}
    </div>
  )
}

function Lightbox({ screenshots, index, onClose, onChange, onDelete }: {
  screenshots: ScreenshotFile[]
  index: number
  onClose: () => void
  onChange: (i: number) => void
  onDelete: (s: ScreenshotFile) => void
}) {
  const s = screenshots[index]
  const [copied, setCopied] = useState(false)

  async function copyImage() {
    await window.api.clipboard.writeImagePath(s.filePath)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const toolbar = (
    <div className="flex items-center gap-3 px-5 py-3 bg-black/60 flex-shrink-0 border-b border-white/10">
      <p className="text-white text-sm truncate flex-1">{s.filename}</p>
      <span className="text-white/40 text-xs flex-shrink-0">{formatDate(s.date)} · {formatSize(s.size)}</span>
      <button onClick={copyImage}
        className="px-3 py-1.5 text-xs text-white/70 hover:text-white border border-white/20 rounded-lg hover:bg-white/10 transition-colors flex-shrink-0">
        {copied ? '¡Copiado!' : 'Copiar imagen'}
      </button>
      <button onClick={() => window.api.clipboard.writeText(s.filePath)}
        className="px-3 py-1.5 text-xs text-white/70 hover:text-white border border-white/20 rounded-lg hover:bg-white/10 transition-colors flex-shrink-0">
        Copiar ruta
      </button>
      <button onClick={() => onDelete(s)}
        className="px-3 py-1.5 text-xs text-red-400 hover:text-red-300 border border-red-500/30 rounded-lg hover:bg-red-500/10 transition-colors flex-shrink-0">
        Eliminar
      </button>
      <button onClick={onClose}
        className="w-7 h-7 flex items-center justify-center rounded-lg border border-white/20 text-white/50 hover:text-white hover:bg-white/10 transition-colors flex-shrink-0">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  )

  return (
    <ZoomableImage
      src={mediaUrl(s.filePath)}
      alt={s.filename}
      onClose={onClose}
      onPrev={index > 0 ? () => onChange(index - 1) : undefined}
      onNext={index < screenshots.length - 1 ? () => onChange(index + 1) : undefined}
      counter={`${index + 1} / ${screenshots.length}`}
      toolbar={toolbar}
    />
  )
}

// ─── Options UI ─────────────────────────────────────────────────────────────

type OptionType =
  | { kind: 'bool' }
  | { kind: 'slider'; min: number; max: number; step: number; display?: (v: number) => string; store?: (v: number) => string; load?: (raw: string) => number }
  | { kind: 'audio' }
  | { kind: 'text'; placeholder?: string; hint?: string }

interface OptionDef { label: string; type: OptionType }

function fovLoad(raw: string): number {
  const n = parseFloat(raw)
  if (Math.abs(n) <= 1.5) return Math.round(n * 40 + 70)
  return Math.round(n)
}
// Minecraft guarda el FOV normalizado: (grados − 70) / 40, de -1 (30°) a 1 (110°).
// Antes se escribían los grados tal cual («fov:90»): el juego lo daba por inválido y
// volvía a 70, así que cambiar el FOV desde el launcher no servía de nada.
function fovStore(v: number): string { return String(Math.round(((v - 70) / 40) * 1000) / 1000) }

const WHITELIST: Record<string, OptionDef> = {
  ao:                    { label: 'Smooth Lighting',     type: { kind: 'bool' } },
  fullscreen:            { label: 'Pantalla completa',   type: { kind: 'bool' } },
  fullscreenResolution:  { label: 'Resolución pantalla completa', type: { kind: 'text', placeholder: '1920x1080@144:24', hint: 'Formato: ANCHOxALTO@HZ:bits — ej. 1920x1080@144:24' } },
  fov:                   { label: 'FOV', type: { kind: 'slider', min: 30, max: 110, step: 1, display: v => `${v}°`, store: fovStore, load: fovLoad } },
  gamma:                 { label: 'Brillo',              type: { kind: 'slider', min: 0, max: 100, step: 1, display: v => `${v}%`, store: v => (v / 100).toFixed(2), load: r => Math.round(parseFloat(r) * 100) } },
  maxFps:                { label: 'Max FPS',             type: { kind: 'slider', min: 10, max: 260, step: 10, display: v => v >= 260 ? 'Sin límite' : `${v} fps` } },
  renderDistance:        { label: 'Render Distance',     type: { kind: 'slider', min: 2, max: 32, step: 1, display: v => `${v} chunks` } },
  simulationDistance:    { label: 'Simulation Distance', type: { kind: 'slider', min: 2, max: 32, step: 1, display: v => `${v} chunks` } },
  soundCategory_master:  { label: 'Volumen master',      type: { kind: 'audio' } },
  soundCategory_music:   { label: 'Música',              type: { kind: 'audio' } },
  soundCategory_record:  { label: 'Jukeboxes',           type: { kind: 'audio' } },
  soundCategory_weather: { label: 'Clima',               type: { kind: 'audio' } },
  soundCategory_block:   { label: 'Bloques',             type: { kind: 'audio' } },
  soundCategory_hostile: { label: 'Mobs hostiles',       type: { kind: 'audio' } },
  soundCategory_neutral: { label: 'Mobs neutros',        type: { kind: 'audio' } },
  soundCategory_player:  { label: 'Jugador',             type: { kind: 'audio' } },
  soundCategory_ambient: { label: 'Ambiente',            type: { kind: 'audio' } },
  soundCategory_voice:   { label: 'Voces',               type: { kind: 'audio' } },
}

function OptionSlider({ label, rawValue, def, onUpdate, disabled, hzHint }: {
  label: string; rawValue: string; def: Extract<OptionDef['type'], { kind: 'slider' | 'audio' }>
  onUpdate: (raw: string) => void; disabled: boolean; hzHint?: number
}) {
  const min = def.kind === 'audio' ? 0 : def.min
  const max = def.kind === 'audio' ? 100 : def.max
  const step = def.kind === 'audio' ? 1 : def.step
  const load = def.kind !== 'audio' && def.load ? def.load : (r: string) => def.kind === 'audio' ? Math.round(parseFloat(r) * 100) : parseFloat(r)
  const store = def.kind !== 'audio' && def.store ? def.store : (v: number) => def.kind === 'audio' ? (v / 100).toFixed(2) : String(v)
  const displayFn = def.kind !== 'audio' && def.display ? def.display : (v: number) => `${v}%`

  const displayVal = isNaN(parseFloat(rawValue)) ? min : load(rawValue)
  const pct = Math.max(0, Math.min(100, ((displayVal - min) / (max - min)) * 100))

  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1.5">
          <p className="text-sm text-text-primary">{label}</p>
          {hzHint !== undefined && hzHint > 0 && (
            <span className="text-xs text-text-muted">· pantalla {hzHint} Hz</span>
          )}
        </div>
        <input type="range" min={min} max={max} step={step}
          value={isNaN(displayVal) ? min : displayVal}
          disabled={disabled}
          onChange={e => onUpdate(store(parseInt(e.target.value)))}
          className="ram-slider w-full disabled:opacity-40"
          style={{ background: `linear-gradient(to right, #22c55e ${pct}%, #334155 ${pct}%)` }}
        />
      </div>
      <span className="text-xs text-accent font-medium w-20 text-right flex-shrink-0">{displayFn(isNaN(displayVal) ? min : displayVal)}</span>
    </div>
  )
}

function OptionBool({ label, rawValue, onUpdate, disabled }: {
  label: string; rawValue: string; onUpdate: (v: string) => void; disabled: boolean
}) {
  // Versiones antiguas guardan algunos como número (ao:0 / ao:2): se respeta ese formato
  const raw = rawValue.trim()
  const numeric = /^\d+$/.test(raw)
  const on = numeric ? parseInt(raw) > 0 : raw === 'true'
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <p className="flex-1 text-sm text-text-primary">{label}</p>
      <button disabled={disabled}
        onClick={() => onUpdate(numeric ? (on ? '0' : '2') : (on ? 'false' : 'true'))}
        className={`relative w-11 h-6 rounded-full transition-colors flex-shrink-0 disabled:opacity-40 ${on ? 'bg-accent' : 'bg-border'}`}>
        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
      </button>
    </div>
  )
}

function OptionText({ label, rawValue, def, onUpdate, disabled }: {
  label: string; rawValue: string; def: Extract<OptionDef['type'], { kind: 'text' }>
  onUpdate: (v: string) => void; disabled: boolean
}) {
  return (
    <div className="px-4 py-3">
      <p className="text-sm text-text-primary mb-1.5">{label}</p>
      <input
        type="text"
        value={rawValue}
        onChange={e => onUpdate(e.target.value)}
        disabled={disabled}
        placeholder={def.placeholder}
        className="w-full bg-bg-primary border border-border rounded-lg px-3 py-1.5 text-sm text-text-primary focus:outline-none focus:border-accent disabled:opacity-40"
      />
      {def.hint && <p className="text-xs text-text-muted mt-1">{def.hint}</p>}
    </div>
  )
}

function OptionsEditor({ content, onChange, disabled, displayHz }: {
  content: string; onChange: (s: string) => void; disabled: boolean; displayHz?: number
}) {
  const entries = useMemo(() => {
    return content.split('\n').map(line => {
      const idx = line.indexOf(':')
      if (idx === -1) return null
      return { key: line.slice(0, idx).trim(), value: line.slice(idx + 1).trim() }
    }).filter((e): e is { key: string; value: string } => e !== null && e.key !== '')
  }, [content])

  function update(key: string, value: string) {
    const lines = content.split('\n').map(line => {
      const idx = line.indexOf(':')
      if (idx === -1) return line
      return line.slice(0, idx).trim() === key ? `${key}:${value}` : line
    })
    onChange(lines.join('\n'))
  }

  if (entries.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-text-muted text-sm gap-2">
        <p>options.txt vacío</p>
        <p className="text-xs">Se generará al lanzar el juego por primera vez.</p>
      </div>
    )
  }

  const entryMap = Object.fromEntries(entries.map(e => [e.key, e.value]))
  const isFullscreen = entryMap['fullscreen']?.trim() === 'true'
  const baseVideoKeys = ['ao', 'fullscreen', 'fov', 'gamma', 'maxFps', 'renderDistance', 'simulationDistance']
  const videoKeys = isFullscreen
    ? ['ao', 'fullscreen', 'fullscreenResolution', 'fov', 'gamma', 'maxFps', 'renderDistance', 'simulationDistance']
    : baseVideoKeys
  const audioKeys = Object.keys(WHITELIST).filter(k => k.startsWith('soundCategory_'))

  const videoItems = videoKeys.filter(k => k in entryMap || k === 'fullscreenResolution' && isFullscreen)
  const audioItems = audioKeys.filter(k => k in entryMap)

  if (videoItems.length === 0 && audioItems.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-text-muted text-sm gap-2">
        <p>No hay opciones configuradas todavía.</p>
        <p className="text-xs">Lanza el juego una vez para generar options.txt.</p>
      </div>
    )
  }

  function addOrUpdate(key: string, value: string) {
    if (key in entryMap) {
      update(key, value)
    } else {
      onChange(content.trimEnd() + `\n${key}:${value}`)
    }
  }

  function renderOption(key: string) {
    const def = WHITELIST[key]
    const val = entryMap[key] ?? ''
    if (!def) return null
    if (def.type.kind === 'bool') {
      return <OptionBool key={key} label={def.label} rawValue={val} onUpdate={v => update(key, v)} disabled={disabled} />
    }
    if (def.type.kind === 'text') {
      return <OptionText key={key} label={def.label} rawValue={val} def={def.type} onUpdate={v => addOrUpdate(key, v)} disabled={disabled} />
    }
    const sliderDef = def.type as Extract<OptionDef['type'], { kind: 'slider' | 'audio' }>
    return <OptionSlider key={key} label={def.label} rawValue={val} def={sliderDef} onUpdate={v => update(key, v)} disabled={disabled}
      hzHint={key === 'maxFps' ? displayHz : undefined} />
  }

  return (
    <div className="space-y-5">
      {videoItems.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-2 px-1">Video</p>
          <div className="bg-bg-card border border-border rounded-xl overflow-hidden divide-y divide-border/40">
            {videoItems.map(renderOption)}
          </div>
        </div>
      )}
      {audioItems.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-2 px-1">Audio</p>
          <div className="bg-bg-card border border-border rounded-xl overflow-hidden divide-y divide-border/40">
            {audioItems.map(renderOption)}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Icon helpers ────────────────────────────────────────────────────────────

function BoxIcon({ className }: { className?: string }) {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={`flex-shrink-0 ${className}`}><path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z" /></svg>
}
function GlobeIcon({ className }: { className?: string }) {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={`flex-shrink-0 ${className}`}><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" /></svg>
}
function RpIcon({ className }: { className?: string }) {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={`flex-shrink-0 ${className}`}><rect x="2" y="3" width="20" height="14" rx="2" /></svg>
}
function ShaderIcon({ className }: { className?: string }) {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={`flex-shrink-0 ${className}`}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>
}
function TrashIcon() {
  return <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a1 1 0 011-1h4a1 1 0 011 1v2" /></svg>
}

// ─── Main component ──────────────────────────────────────────────────────────

interface CtxState { x: number; y: number; items: { label: string; danger?: boolean; action: () => void }[] }
interface ConfirmState { title: string; message: string; onConfirm: () => void }

interface Props {
  instance: Instance
  onClose: () => void
  onPlay?: () => void
  // full-page mode (used when opened from sidebar)
  fullPage?: boolean
  onEdit?: () => void
  onExport?: () => void
  onDuplicate?: () => void
  onDelete?: () => void
  onChangeIcon?: () => void
  /** Acceso directo en el escritorio que abre la instancia como un juego */
  onCreateShortcut?: () => void
}

/**
 * Lo último que se cargó de los mods de cada instancia (con lo que dijo
 * Modrinth). Al volver a abrir los detalles se enseña al momento y se
 * refresca por detrás, en vez de dejar la lista en blanco mientras carga.
 */
const modsSnapshot = new Map<string, ModFile[]>()

export default function InstanceDetailModal({ instance, onClose, onPlay, fullPage, onEdit, onExport, onDuplicate, onDelete, onChangeIcon, onCreateShortcut }: Props) {
  const t = useT()
  const { updateInstance: updateInstanceStore, settings } = useStore(s => ({ updateInstance: s.updateInstance, settings: s.settings }), shallow)
  const aiConfigs = [
    ...(settings?.aiChatgpt ? [{ id: 'chatgpt', label: 'ChatGPT', provider: 'openai', model: 'Tu cuenta' }] : []),
    ...(settings?.aiConfigs ?? []),
  ]
  const aiDefaultId = settings?.aiDefaultId
  const [tab, setTab] = useState<Tab>('mods')
  // Explorador para instalar (todas las fuentes), abierto en una lista o en una ficha
  const [browser, setBrowser] = useState<{ kind: 'mod' | 'resourcepack' | 'shader'; detail?: ProjectRef; tab?: DetailTab } | null>(null)
  const [unlinkConfirm, setUnlinkConfirm] = useState(false)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [updateStatus, setUpdateStatus] = useState<{ hasUpdate: boolean; version?: string } | null>(null)
  const [mods, setMods] = useState<ModFile[]>([])
  const [configFiles, setConfigFiles] = useState<ConfigFile[]>([])
  const [configPath, setConfigPath] = useState<string[]>([])
  const [editingConfigFile, setEditingConfigFile] = useState<{ path: string; name: string; content: string; savedContent: string } | null>(null)
  const [configEditorSaving, setConfigEditorSaving] = useState(false)
  const [configEditorMsg, setConfigEditorMsg] = useState<'success' | 'error' | null>(null)
  const [unsavedConfirm, setUnsavedConfirm] = useState<{ onDiscard: () => void } | null>(null)
  const [worlds, setWorlds] = useState<WorldFolder[]>([])
  const [worldFilePath, setWorldFilePath] = useState<string[]>([])
  const [worldFiles, setWorldFiles] = useState<ConfigFile[]>([])
  const [editingWorldFile, setEditingWorldFile] = useState<{ path: string; name: string; content: string; savedContent: string } | null>(null)
  // Archivos NBT del mundo (level.dat, scoreboard.dat, playerdata) en modo sencillo o avanzado
  const [worldNbt, setWorldNbt] = useState<{ path: string; name: string; kind: NbtKind; playerName?: string; advancements?: { worldDir: string; uuid: string } } | null>(null)
  // Jugadores de un mundo (lista, logros y transferencias)
  const [playersWorld, setPlayersWorld] = useState<string | null>(null)
  // Limpiar un mundo (quitar chunks sin visitar)
  const [cleanupWorld, setCleanupWorld] = useState<{ name: string; dir: string; backupDir: string } | null>(null)
  // Archivo de región (.mca) abierto: el mapa de chunks
  const [worldRegion, setWorldRegion] = useState<{ name: string; path: string } | null>(null)
  async function openWorldRegion(rel: string[]): Promise<void> {
    const saves = await window.api.instances.savesPath(instance.id)
    setWorldRegion({ name: rel[rel.length - 1], path: rel.reduce((acc, part) => localJoin(acc, part), saves) })
  }
  async function openCleanup(world: string): Promise<void> {
    const saves = await window.api.instances.savesPath(instance.id)
    const gameDir = await window.api.ftp.localParent(saves)
    setCleanupWorld({ name: world, dir: localJoin(saves, world), backupDir: localJoin(gameDir, 'backups') })
  }
  const worldNbtClose = useRef<CloseRequest | null>(null)
  const worldNbtNav = useRef<number | null>(null)
  const [worldEditorSaving, setWorldEditorSaving] = useState(false)
  const [worldEditorMsg, setWorldEditorMsg] = useState<'success' | 'error' | null>(null)
  const [isDragOver, setIsDragOver] = useState(false)
  const [resourcepacks, setResourcepacks] = useState<ModFile[]>([])
  const [shaderpacks, setShaderpacks] = useState<ModFile[]>([])
  const [screenshots, setScreenshots] = useState<ScreenshotFile[]>([])
  const [crashes, setCrashes] = useState<CrashReport[]>([])
  const [selectedCrash, setSelectedCrash] = useState<string | null>(null)
  const [crashContent, setCrashContent] = useState('')
  const [latestLog, setLatestLog] = useState('')
  const [consoleView, setConsoleView] = useState<'live' | 'log' | 'crash'>('live')
  const [aiAnalysis, setAiAnalysis] = useState<string | null>(null)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState('')
  const [showAIPicker, setShowAIPicker] = useState<'crash' | 'log' | null>(null)
  const [optionsContent, setOptionsContent] = useState('')
  const [optionsSavedContent, setOptionsSavedContent] = useState('')
  const [optionsSaved, setOptionsSaved] = useState(false)
  const [displayHz, setDisplayHz] = useState(0)
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<SortKey>('name-asc')
  const [filterEnabled, setFilterEnabled] = useState<'all' | 'active' | 'inactive'>('all')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [sideFilter, setSideFilter] = useState<'all' | 'client' | 'server' | 'both'>('all')
  const [updatesOnly, setUpdatesOnly] = useState(false)
  const [checkingMeta, setCheckingMeta] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null)
  const [ctx, setCtx] = useState<CtxState | null>(null)
  const [iconSrc, setIconSrc] = useState<string | null>(() => cachedInstanceIcon(instance) ?? null)
  const [dragOver, setDragOver] = useState(false)
  const [backups, setBackups] = useState<{ filename: string; size: number; date: number }[]>([])
  const [backupsLoaded, setBackupsLoaded] = useState(false)
  const [backingUp, setBackingUp] = useState<string | null>(null)
  const [gearOpen, setGearOpen] = useState(false)
  const [modSources, setModSources] = useState<Record<string, { source: 'curseforge' | 'modrinth' }>>({})
  const [updatingFile, setUpdatingFile] = useState<string | null>(null)
  const [datapacksWorld, setDatapacksWorld] = useState<string | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  // Si una IA cambia algo de esta instancia (desde el launcher), se recarga la pestaña abierta
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = window.api.aiAgent.onActivity((a) => {
      if (a.instanceId !== instance.id || a.kind !== 'change') return
      clearTimeout(timer)
      timer = setTimeout(() => loadTab(tabRef.current), 400)
    })
    return () => { off(); clearTimeout(timer) }
  }, [instance.id])
  const [depPrompt, setDepPrompt] = useState<{ mod: ModFile; mode: 'disable' | 'enable'; others: ModFile[]; missing: string[] } | null>(null)
  const [depInfo, setDepInfo] = useState<ModFile | null>(null)

  /** Actualiza un archivo identificado en CurseForge o Fport1: baja el nuevo y borra el viejo. */
  async function updateFromSource(item: ModFile) {
    const u = item.meta?.update
    if (!u) return
    const subFolder = tab === 'resourcepacks' ? 'resourcepacks' : tab === 'shaderpacks' ? 'shaderpacks' : 'mods'
    setUpdatingFile(item.filename)
    try {
      const newName = u.kind === 'curseforge'
        ? await window.api.curseforge.installMod(instance.id, u.modId, u.fileId, subFolder)
        : (await window.api.modrinth.installMod(instance.id, u.url, u.filename, subFolder), u.filename)
      if (newName !== item.filename) {
        if (subFolder === 'mods') await window.api.instances.deleteMod(instance.id, item.filename)
        else if (subFolder === 'resourcepacks') await window.api.instances.deleteResourcepack(instance.id, item.filename)
        else await window.api.instances.deleteShaderpack(instance.id, item.filename)
      }
      await loadTab(tab)
    } catch (e) {
      alert(e instanceof Error ? e.message.replace(/^Error invoking remote method [^:]+: (Error: )?/, '') : 'No se pudo actualizar')
    } finally { setUpdatingFile(null) }
  }

  useEffect(() => {
    window.api.instances.getModSources(instance.id).then(setModSources).catch(() => {})
  }, [instance.id])

  useEffect(() => {
    loadInstanceIcon(instance).then(setIconSrc)
  }, [instance.id, instance.icon])

  // Color principal del icono para el degradado de la cabecera
  const [iconColor, setIconColor] = useState<string | null>(() => cachedInstanceColor(instance))
  useEffect(() => {
    if (!iconSrc) { setIconColor(null); return }
    let alive = true
    dominantColor(iconSrc).then(c => { if (alive) setIconColor(c) })
    return () => { alive = false }
  }, [iconSrc])

  // Solo se escucha el registro con la pestaña Consola abierta: con el juego en marcha llegan
  // líneas sin parar y no hace falta redibujar el resto de pestañas por ellas.
  const gameLogs = useStore(s => tab === 'console' ? (s.gameLogs[instance.id] ?? EMPTY_LOGS) : EMPTY_LOGS)
  const isRunning = useStore(s => s.runningInstances.has(instance.id))
  const logRef = useRef<HTMLDivElement>(null)
  const configLineNumRef = useRef<HTMLDivElement>(null)
  const saveConfigFileRef = useRef<() => void>(() => {})

  // When Monaco editor closes, return focus to body so keyboard input isn't lost
  const prevEditingRef = useRef(editingConfigFile)
  useEffect(() => {
    if (prevEditingRef.current !== null && editingConfigFile === null) {
      setTimeout(() => { document.body.focus() }, 50)
    }
    prevEditingRef.current = editingConfigFile
  }, [editingConfigFile])

  const [isModpack, setIsModpack] = useState(!!instance.modpackUrl)
  const [instanceSize, setInstanceSize] = useState<string | null>(null)

  async function handleCheckUpdate() {
    if (!instance.modpackUrl) return
    setCheckingUpdate(true)
    setUpdateStatus(null)
    try {
      const result = await window.api.modpacks.checkUpdate(instance.id, instance.modpackUrl)
      setUpdateStatus({ hasUpdate: result.hasUpdate, version: result.manifest.version })
    } catch {
      setUpdateStatus(null)
    } finally {
      setCheckingUpdate(false)
    }
  }

  async function handleUnlink() {
    const updated = { ...instance, modpackUrl: undefined, modpackVersion: undefined, modpackKey: undefined }
    await window.api.instances.update(updated)
    updateInstanceStore(updated)
    setIsModpack(false)
    setUnlinkConfirm(false)
    loadTab(tab)
  }

  async function handleJarDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files).filter(f => f.name.endsWith('.jar'))
    if (files.length === 0) return
    for (const file of files) {
      const sourcePath = (file as File & { path?: string }).path
      if (!sourcePath) continue
      try {
        const filename = await window.api.instances.installJar(instance.id, sourcePath)
        setMods(prev => [...prev, { filename, size: file.size, enabled: true, date: Date.now() }])
      } catch { /* ignore */ }
    }
  }

  async function handleBackupWorld(worldName: string) {
    setBackingUp(worldName)
    try {
      await window.api.instances.backupWorld(instance.id, worldName)
      const updated = await window.api.instances.listBackups(instance.id)
      setBackups(updated)
      setBackupsLoaded(true)
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Error al crear backup')
    } finally {
      setBackingUp(null)
    }
  }

  async function loadBackups() {
    const list = await window.api.instances.listBackups(instance.id)
    setBackups(list)
    setBackupsLoaded(true)
  }

  async function deleteBackup(filename: string) {
    await window.api.instances.deleteBackup(instance.id, filename)
    setBackups(prev => prev.filter(b => b.filename !== filename))
  }

  useEffect(() => {
    const baseSize = nav.size()
    nav.push(() => onClose())
    window.api.instances.getSize(instance.id).then(s => setInstanceSize(s)).catch(() => {})
    return () => { nav.clearFrom(baseSize) }
  }, [])

  // ── Historial de vistas (pestaña y carpeta) con posición, para atrás/adelante ──
  type View = { tab: Tab; configPath: string[]; worldFilePath: string[] }
  const bodyRef = useRef<HTMLDivElement>(null)
  const viewHist = useRef<{ list: View[]; idx: number; scroll: Record<number, number> }>({ list: [{ tab, configPath: [], worldFilePath: [] }], idx: 0, scroll: {} })
  const restoringView = useRef<View | null>(null)
  const pendingScroll = useRef<number | null>(null)
  const scrollEl = (): HTMLElement | null => bodyRef.current?.querySelector<HTMLElement>('.overflow-y-auto') ?? null

  function recordView(v: View) {
    const h = viewHist.current
    h.scroll[h.idx] = scrollEl()?.scrollTop ?? 0
    h.list = [...h.list.slice(0, h.idx + 1), v]
    h.idx = h.list.length - 1
    for (const k of Object.keys(h.scroll)) if (Number(k) >= h.idx) delete h.scroll[Number(k)]
  }

  function restoreFolders(v: View) {
    if (v.tab === 'config' && v.configPath.length) navigateConfig(v.configPath, true)
    else if (v.tab === 'worlds' && v.worldFilePath.length) navigateWorld(v.worldFilePath, true)
  }

  function travel(step: -1 | 1): boolean {
    const h = viewHist.current
    const next = h.idx + step
    if (next < 0 || next >= h.list.length) return false
    h.scroll[h.idx] = scrollEl()?.scrollTop ?? 0
    h.idx = next
    const v = h.list[next]
    pendingScroll.current = h.scroll[next] ?? 0
    if (v.tab !== tabRef.current) { restoringView.current = v; setTab(v.tab) }
    else if (v.tab === 'config') navigateConfig(v.configPath, true)
    else if (v.tab === 'worlds') navigateWorld(v.worldFilePath, true)
    else requestAnimationFrame(() => { const el = scrollEl(); if (el) el.scrollTop = pendingScroll.current ?? 0; pendingScroll.current = null })
    return true
  }

  // Los botones del ratón recorren este historial antes de cerrar la ventana
  const tabRef = useRef(tab)
  tabRef.current = tab
  const overlayState = useRef({ editing: false, datapacks: false, closeModal: null as null | (() => void) })
  overlayState.current = {
    editing: !!editingConfigFile || !!editingWorldFile || !!worldNbt,
    datapacks: !!datapacksWorld,
    // Ventanitas encima del detalle: atrás las cierra
    closeModal: aiOpen ? () => setAiOpen(false) : depPrompt ? () => setDepPrompt(null) : depInfo ? () => setDepInfo(null) : null,
  }
  const travelRef = useRef(travel)
  travelRef.current = travel
  useEffect(() => nav.pushOverlay((dir) => {
    if (overlayState.current.datapacks) { if (dir === 'back') setDatapacksWorld(null); return true }
    if (overlayState.current.closeModal) { if (dir === 'back') overlayState.current.closeModal(); return true }
    // Con un editor abierto, atrás lo cierra (lo gestiona la pila de siempre)
    if (overlayState.current.editing) return dir === 'forward'
    if (dir === 'back') return travelRef.current(-1)
    travelRef.current(1)
    return true
  }), [])

  // Volver a la misma posición cuando termina de cargar la vista
  useEffect(() => {
    if (loading || pendingScroll.current === null) return
    const y = pendingScroll.current
    pendingScroll.current = null
    requestAnimationFrame(() => requestAnimationFrame(() => { const el = scrollEl(); if (el) el.scrollTop = y }))
  }, [loading])

  useEffect(() => { loadTab(tab) }, [tab, instance.id])
  useEffect(() => {
    setSearch(''); setSort('name-asc'); setFilterEnabled('all'); setSideFilter('all'); setUpdatesOnly(false); setSelected(new Set()); setConfigPath([]); setEditingConfigFile(null)
    setWorldFilePath([]); setWorldFiles([]); setEditingWorldFile(null); closeWorldNbt()
    if (tab === 'worlds') { setBackupsLoaded(false); setBackups([]) }
    if (restoringView.current) { const v = restoringView.current; restoringView.current = null; restoreFolders(v) }
  }, [tab])
  // La consola en vivo sigue el final solo si ya estás abajo: si subes para leer, no te baja
  const [logFollow, setLogFollow] = useState(true)
  const logFollowRef = useRef(true)
  useEffect(() => {
    if (tab === 'console' && consoleView === 'live' && logRef.current && logFollowRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight
    }
  }, [gameLogs, tab, consoleView])
  function onLogScroll(): void {
    const el = logRef.current
    if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    if (atBottom !== logFollowRef.current) { logFollowRef.current = atBottom; setLogFollow(atBottom) }
  }
  function logToBottom(): void {
    logFollowRef.current = true; setLogFollow(true)
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' })
  }

  const modsReady = useRef(false)
  useEffect(() => { if (modsReady.current) modsSnapshot.set(instance.id, mods) }, [mods])

  /** Ficha de un archivo identificado (Modrinth, CurseForge o Fport1). */
  function refOf(m: ModFile): ProjectRef | null {
    const meta = m.meta
    if (!meta) return null
    const base = { title: meta.title || meta.name || displayName(m.filename), icon: meta.iconBase64 ?? null, summary: '' }
    if (meta.source === 'curseforge' && meta.cfModId) return { source: 'curseforge', id: String(meta.cfModId), ...base }
    if (meta.source === 'fport1' && meta.f1ProjectId) return { source: 'fport1', id: meta.f1ProjectId, ...base }
    if (meta.projectId) return { source: 'modrinth', id: meta.projectId, ...base }
    return null
  }

  function installedIndex(list: ModFile[]): InstalledIndex {
    const out: InstalledIndex = {}
    for (const m of list) {
      const ref = refOf(m)
      if (!ref) continue
      const versionId = ref.source === 'modrinth' ? m.meta?.installedVersionId : ref.source === 'curseforge' ? (m.meta?.cfFileId ? String(m.meta.cfFileId) : undefined) : m.meta?.f1VersionId
      out[`${ref.source}:${ref.id}`] = { filename: m.filename, versionId }
    }
    return out
  }

  function browserTarget(kind: 'mod' | 'resourcepack' | 'shader'): BrowseTarget {
    const folder = kind === 'mod' ? 'mods' : kind === 'resourcepack' ? 'resourcepacks' : 'shaderpacks'
    const list = kind === 'mod' ? mods : kind === 'resourcepack' ? resourcepacks : shaderpacks
    const label = kind === 'mod' ? 'mods' : kind === 'resourcepack' ? 'resource packs' : 'shaders'
    return {
      title: `Buscar ${label}`,
      subtitle: `Para «${instance.name}» · Minecraft ${instance.minecraft}${kind === 'mod' ? ` · ${instance.modloader}` : ''}`,
      kind, minecraft: instance.minecraft, loader: kind === 'mod' ? instance.modloader : '',
      installed: installedIndex(list),
      install: async (v) => {
        if (v.cf) { await window.api.curseforge.installMod(instance.id, v.cf.modId, v.cf.fileId, folder); return }
        const url = await resolveDownloadUrl(v)
        if (!url) throw new Error('No hay archivo para descargar')
        await window.api.modrinth.installMod(instance.id, url, v.filename, folder)
      },
      remove: async (filename) => {
        if (kind === 'mod') await window.api.instances.deleteMod(instance.id, filename)
        else if (kind === 'resourcepack') await window.api.instances.deleteResourcepack(instance.id, filename)
        else await window.api.instances.deleteShaderpack(instance.id, filename)
      },
      onChanged: () => loadTab(tab),
    }
  }

  async function loadTab(t: Tab) {
    setLoading(true)
    try {
      if (t === 'config') {
        setConfigFiles(await window.api.instances.listConfig(instance.id, configPath.join('/')))
      } else if (t === 'mods') {
        const snap = modsSnapshot.get(instance.id)
        if (snap) { setMods(snap); setLoading(false) }
        const fresh = await window.api.instances.listMods(instance.id)
        // Lo que ya se sabía de Modrinth de cada archivo se mantiene hasta que llegue lo nuevo
        const known = new Map((snap ?? []).map(m => [m.filename, m.meta]))
        setMods(fresh.map(m => { const k = known.get(m.filename); return k ? { ...m, meta: { ...m.meta, ...k } } : m }))
        modsReady.current = true
        if (instance.aiAutoContext) {
          window.api.aiContext.status(instance.id).then(st => { if (st.exists && st.stale) window.api.aiContext.prepare(instance.id).catch(() => {}) }).catch(() => {})
        }
        window.api.modrinth.getInstalledModsMeta(instance.id, instance.minecraft, instance.modloader)
          .then(meta => setMods(prev => prev.map(m => {
            const info = meta[m.filename]
            if (!info) return m
            return { ...m, meta: mergeMeta(m.meta, info) }
          })))
          .catch(() => {})
      }
      else if (t === 'worlds') setWorlds(await window.api.instances.listWorlds(instance.id))
      else if (t === 'resourcepacks') {
        const rps = await window.api.instances.listResourcepacks(instance.id)
        setResourcepacks(rps)
        window.api.modrinth.getInstalledModsMeta(instance.id, instance.minecraft, 'vanilla', 'resourcepacks', ['.zip', '.zip.disabled'])
          .then(meta => setResourcepacks(prev => prev.map(m => {
            const info = meta[m.filename]
            if (!info) return m
            return { ...m, meta: mergeMeta(m.meta, info, true) }
          })))
          .catch(() => {})
      }
      else if (t === 'shaderpacks') {
        const files = await window.api.instances.listShaderpacks(instance.id)
        setShaderpacks(files)
        window.api.modrinth.getInstalledModsMeta(instance.id, instance.minecraft, 'vanilla', 'shaderpacks', ['.zip', '.zip.disabled'])
          .then(meta => setShaderpacks(prev => prev.map(m => {
            const info = meta[m.filename]
            if (!info) return m
            return { ...m, meta: mergeMeta(m.meta, info) }
          })))
          .catch(() => {})
      }
      else if (t === 'screenshots') setScreenshots(await window.api.instances.listScreenshots(instance.id))
      else if (t === 'console') {
        const [log, list] = await Promise.all([
          window.api.instances.readLatestLog(instance.id),
          window.api.instances.listCrashReports(instance.id)
        ])
        setLatestLog(log); setCrashes(list)
      }
      else if (t === 'options') {
        const c = await window.api.instances.readOptions(instance.id)
        setOptionsContent(c); setOptionsSavedContent(c)
        if (displayHz === 0) window.api.system.getDisplayHz().then(setDisplayHz).catch(() => {})
      }
    } finally { setLoading(false) }
  }

  async function refreshMeta() {
    if (checkingMeta) return
    setCheckingMeta(true)
    try {
      if (tab === 'mods') {
        const meta = await window.api.modrinth.getInstalledModsMeta(instance.id, instance.minecraft, instance.modloader, 'mods', ['.jar', '.jar.disabled'], true)
        setMods(prev => prev.map(m => {
          const info = meta[m.filename]
          if (!info) return m
          return { ...m, meta: mergeMeta(m.meta, info) }
        }))
      } else if (tab === 'resourcepacks') {
        const meta = await window.api.modrinth.getInstalledModsMeta(instance.id, instance.minecraft, 'vanilla', 'resourcepacks', ['.zip', '.zip.disabled'], true)
        setResourcepacks(prev => prev.map(m => {
          const info = meta[m.filename]
          if (!info) return m
          return { ...m, meta: mergeMeta(m.meta, info, true) }
        }))
      } else if (tab === 'shaderpacks') {
        const meta = await window.api.modrinth.getInstalledModsMeta(instance.id, instance.minecraft, 'vanilla', 'shaderpacks', ['.zip', '.zip.disabled'], true)
        setShaderpacks(prev => prev.map(m => {
          const info = meta[m.filename]
          if (!info) return m
          return { ...m, meta: mergeMeta(m.meta, info) }
        }))
      }
    } catch {}
    finally { setCheckingMeta(false) }
  }

  async function runAIAnalysis(content: string, type: 'crash' | 'log', configId: string) {
    setShowAIPicker(null)
    setAiLoading(true)
    setAiError('')
    setAiAnalysis(null)
    try {
      const result = await window.api.ai.analyze(content, type, configId)
      setAiAnalysis(result)
    } catch (e: unknown) {
      setAiError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'Error al analizar')
    } finally {
      setAiLoading(false)
    }
  }

  /** Abre el chat con el crash o el registro adjunto, para hablarlo y decidir qué hacer */
  function talkToAi(content: string, type: 'crash' | 'log') {
    setShowAIPicker(null)
    useStore.getState().openAiChat(instance.id, {
      text: type === 'crash' ? 'Mi juego ha crasheado. ¿Qué ha pasado y qué puedo hacer?' : 'Mira este registro. ¿Hay algo mal y cómo lo arreglo?',
      attachment: { name: type === 'crash' ? selectedCrash ?? 'crash.txt' : 'latest.log', text: content },
    })
  }

  function handleAnalyzeClick(content: string, type: 'crash' | 'log') {
    // Sin ninguna IA todavía: el chat explica cómo conectar una y ya lleva el texto puesto
    if (aiConfigs.length === 0) { talkToAi(content, type); return }
    if (aiDefaultId) {
      runAIAnalysis(content, type, aiDefaultId)
    } else {
      setShowAIPicker(prev => prev === type ? null : type)
    }
  }

  async function navigateConfig(newPath: string[], fromHistory = false) {
    const doNavigate = async () => {
      if (!fromHistory) recordView({ tab: 'config', configPath: newPath, worldFilePath: [] })
      setUnsavedConfirm(null)
      setEditingConfigFile(null)
      setConfigPath(newPath)
      setSearch('')
      setLoading(true)
      try {
        setConfigFiles(await window.api.instances.listConfig(instance.id, newPath.join('/')))
      } finally { setLoading(false) }
    }
    if (editingConfigFile && editingConfigFile.content !== editingConfigFile.savedContent) {
      setUnsavedConfirm({ onDiscard: doNavigate })
    } else {
      doNavigate()
    }
  }

  function attemptCloseEditor(onClose: () => void = () => setEditingConfigFile(null)) {
    if (editingConfigFile && editingConfigFile.content !== editingConfigFile.savedContent) {
      setUnsavedConfirm({ onDiscard: () => { setUnsavedConfirm(null); setEditingConfigFile(null); onClose() } })
    } else {
      setEditingConfigFile(null)
      onClose()
    }
  }

  function isEditableFile(name: string): boolean {
    const ext = name.split('.').pop()?.toLowerCase() ?? ''
    return ['json', 'json5', 'toml', 'yaml', 'yml', 'txt', 'cfg', 'conf', 'properties', 'ini', 'snbt'].includes(ext)
  }

  async function openConfigFile(file: ConfigFile) {
    const filePath = [...configPath, file.name].join('/')
    setLoading(true)
    try {
      const content = await window.api.instances.readConfigFile(instance.id, filePath)
      setEditingConfigFile({ path: filePath, name: file.name, content, savedContent: content })
    } catch {
      // ignore — file may be unreadable
    } finally { setLoading(false) }
  }

  async function saveConfigFile() {
    if (!editingConfigFile) return
    setConfigEditorSaving(true)
    setConfigEditorMsg(null)
    try {
      await window.api.instances.writeConfigFile(instance.id, editingConfigFile.path, editingConfigFile.content)
      setEditingConfigFile(prev => prev ? { ...prev, savedContent: prev.content } : null)
      setConfigEditorMsg('success')
    } catch {
      setConfigEditorMsg('error')
    } finally {
      setConfigEditorSaving(false)
      setTimeout(() => setConfigEditorMsg(null), 3000)
    }
  }
  // Keep ref current so Monaco's onMount command always calls the latest version
  saveConfigFileRef.current = saveConfigFile

  // ── world file browser ───────────────────────────────────────────────────

  async function navigateWorld(newPath: string[], fromHistory = false) {
    if (!fromHistory) recordView({ tab: 'worlds', configPath: [], worldFilePath: newPath })
    setEditingWorldFile(null)
    setWorldFilePath(newPath)
    if (newPath.length === 0) {
      setWorldFiles([])
      setLoading(true)
      try { setWorlds(await window.api.instances.listWorlds(instance.id)) }
      finally { setLoading(false) }
      return
    }
    setLoading(true)
    try { setWorldFiles(await window.api.instances.listWorldFiles(instance.id, newPath.join('/'))) }
    finally { setLoading(false) }
  }

  /** Abre un .dat del mundo con el editor sencillo que le toque (o el árbol NBT). */
  async function openWorldNbt(relPath: string[], knownName?: string) {
    const name = relPath[relPath.length - 1]
    const saves = await window.api.instances.savesPath(instance.id)
    const worldDir = localJoin(saves, relPath[0])
    let advancements: { worldDir: string; uuid: string } | undefined
    const full = relPath.reduce((acc, part) => localJoin(acc, part), saves)
    const k = fileKindOf(name, () => false)
    const kind: NbtKind = k === 'level' || k === 'scoreboard' || k === 'playerdata' ? k : 'nbt'
    let playerName: string | undefined
    if (kind === 'level') {
      // En un mundo de un jugador, el jugador de level.dat es el dueño: la cuenta activa
      const st = useStore.getState()
      playerName = st.accounts.find((a) => a.id === st.activeAccountId)?.username
    } else if (kind === 'playerdata') {
      const uuid = PLAYER_FILE.exec(name)?.[1]?.toLowerCase()
      if (uuid) advancements = { worldDir, uuid }
      playerName = knownName
      if (!playerName) {
        // usercache, cuentas del launcher, datos de Paper o Mojang (lo mismo que la lista de jugadores)
        const list = await window.api.world.players(worldDir).catch(() => [])
        playerName = list.find((p) => p.uuid === uuid)?.name
      }
    }
    // Atrás en el ratón vuelve a la lista, preguntando si hay cambios
    if (worldNbtNav.current === null) {
      worldNbtNav.current = nav.size()
      nav.push(() => { worldNbtClose.current ? worldNbtClose.current(closeWorldNbt) : closeWorldNbt() })
    }
    setWorldNbt({ path: full, name, kind, playerName, advancements })
  }

  function closeWorldNbt() {
    if (worldNbtNav.current !== null) { nav.clearFrom(worldNbtNav.current); worldNbtNav.current = null }
    setWorldNbt(null)
  }

  async function openWorldFile(file: ConfigFile) {
    const filePath = [...worldFilePath, file.name].join('/')
    setLoading(true)
    try {
      const content = await window.api.instances.readWorldFile(instance.id, filePath)
      setEditingWorldFile({ path: filePath, name: file.name, content, savedContent: content })
    } catch { /* binary or unreadable */ }
    finally { setLoading(false) }
  }

  const saveWorldFileRef = useRef<() => void>(() => {})
  async function saveWorldFile() {
    if (!editingWorldFile) return
    setWorldEditorSaving(true)
    setWorldEditorMsg(null)
    try {
      await window.api.instances.writeWorldFile(instance.id, editingWorldFile.path, editingWorldFile.content)
      setEditingWorldFile(prev => prev ? { ...prev, savedContent: prev.content } : null)
      setWorldEditorMsg('success')
    } catch { setWorldEditorMsg('error') }
    finally { setWorldEditorSaving(false); setTimeout(() => setWorldEditorMsg(null), 3000) }
  }
  saveWorldFileRef.current = saveWorldFile

  async function handleWorldDrop(e: React.DragEvent) {
    e.preventDefault()
    setIsDragOver(false)
    const files = Array.from(e.dataTransfer.files)
    if (files.length === 0) return
    const paths = files.map(f => (f as any).path as string).filter(Boolean)
    if (paths.length === 0) return
    try {
      await window.api.instances.copyFilesToWorld(instance.id, worldFilePath.join('/'), paths)
      setWorldFiles(await window.api.instances.listWorldFiles(instance.id, worldFilePath.join('/')))
    } catch (err) { alert(err instanceof Error ? err.message : 'Error al copiar archivos') }
  }

  // ── sort/filter helpers ──────────────────────────────────────────────────

  function applySort<T>(items: T[], key: SortKey, g: { name: (i: T) => string; size?: (i: T) => number; date?: (i: T) => number }): T[] {
    return [...items].sort((a, b) => {
      const asc = key.endsWith('-asc')
      const field = key.replace(/-asc$|-desc$/, '')
      if (field === 'size' && g.size) return asc ? (g.size(a) ?? 0) - (g.size(b) ?? 0) : (g.size(b) ?? 0) - (g.size(a) ?? 0)
      if (field === 'date' && g.date) return asc ? (g.date(a) ?? 0) - (g.date(b) ?? 0) : (g.date(b) ?? 0) - (g.date(a) ?? 0)
      const cmp = g.name(a).localeCompare(g.name(b))
      return asc ? cmp : -cmp
    })
  }
  function filtered<T>(items: T[], getName: (i: T) => string): T[] {
    const q = search.trim().toLowerCase()
    return q ? items.filter(i => getName(i).toLowerCase().includes(q)) : items
  }

  function applyEnabledFilter<T extends { enabled: boolean }>(items: T[]): T[] {
    if (filterEnabled === 'active') return items.filter(i => i.enabled)
    if (filterEnabled === 'inactive') return items.filter(i => !i.enabled)
    return items
  }
  function applySideFilter(items: ModFile[]): ModFile[] {
    if (sideFilter === 'all') return items
    return items.filter(m => {
      const cs = m.meta?.clientSide; const ss = m.meta?.serverSide
      if (!cs && !ss) return false
      const onClient = cs === 'required' || cs === 'optional'
      const onServer = ss === 'required' || ss === 'optional'
      if (sideFilter === 'client') return onClient && !onServer
      if (sideFilter === 'server') return onServer && !onClient
      if (sideFilter === 'both') return onClient && onServer
      return true
    })
  }
  const sortedMods = applySideFilter(applyEnabledFilter(filtered(applySort(mods, sort, { name: i => i.filename, size: i => i.size, date: i => i.date }), i => i.filename)).filter(m => !updatesOnly || m.meta?.hasUpdate === true))
  const sortedRps = applySideFilter(applyEnabledFilter(filtered(applySort(resourcepacks, sort, { name: i => i.filename, size: i => i.size, date: i => i.date }), i => i.filename)).filter(m => !updatesOnly || m.meta?.hasUpdate === true))
  const sortedShaders = applySideFilter(applyEnabledFilter(filtered(applySort(shaderpacks, sort, { name: i => i.filename, size: i => i.size, date: i => i.date }), i => i.filename)).filter(m => !updatesOnly || m.meta?.hasUpdate === true))
  const sortedScreenshots = filtered(applySort(screenshots, sort, { name: i => i.filename, size: i => i.size, date: i => i.date }), i => i.filename)
  const filteredWorlds = filtered(worlds, i => i.name)

  // ── toggle / delete helpers ──────────────────────────────────────────────

  // ── Dependencias entre mods (leídas de cada jar) ──
  /** Mods que necesitan obligatoriamente a este, directa o indirectamente. */
  function dependentsOf(mod: ModFile, onlyEnabled = true): ModFile[] {
    const out: ModFile[] = []
    const provided = new Set(mod.meta?.modIds ?? [])
    let changed = provided.size > 0
    while (changed) {
      changed = false
      for (const m of mods) {
        if (m.filename === mod.filename || out.includes(m) || (onlyEnabled && !m.enabled)) continue
        if ((m.meta?.requires ?? []).some(r => provided.has(r))) {
          out.push(m)
          ;(m.meta?.modIds ?? []).forEach(id => provided.add(id))
          changed = true
        }
      }
    }
    return out
  }

  /** Lo que necesita este mod: qué lo cumple (activo o no) y qué falta. */
  function requirementsOf(mod: ModFile): { id: string; by: ModFile | null }[] {
    return (mod.meta?.requires ?? []).map(id => ({
      id,
      by: mods.find(m => m.enabled && m.meta?.modIds?.includes(id)) ?? mods.find(m => m.meta?.modIds?.includes(id)) ?? null,
    }))
  }


  /** Activar o desactivar teniendo en cuenta las dependencias obligatorias. */
  function smartToggleMod(mod: ModFile) {
    if (mod.enabled) {
      const deps = dependentsOf(mod)
      if (deps.length) { setDepPrompt({ mod, mode: 'disable', others: deps, missing: [] }); return }
    } else {
      const req = requirementsOf(mod)
      const disabled = req.filter(r => r.by && !r.by.enabled).map(r => r.by!)
      const missing = req.filter(r => !r.by).map(r => r.id)
      if (disabled.length || missing.length) { setDepPrompt({ mod, mode: 'enable', others: [...new Set(disabled)], missing }); return }
    }
    doToggleMod(mod.filename)
  }

  async function doToggleMod(filename: string) {
    const next = await window.api.instances.toggleMod(instance.id, filename)
    setMods(p => p.map(m => m.filename === filename ? { ...m, filename: next, enabled: !m.enabled } : m))
  }
  async function doToggleModBulk(filenames: string[]) {
    const results = await Promise.all(filenames.map(fn => window.api.instances.toggleMod(instance.id, fn)))
    setMods(p => p.map(m => {
      const idx = filenames.indexOf(m.filename)
      return idx === -1 ? m : { ...m, filename: results[idx], enabled: !m.enabled }
    }))
    setSelected(prev => {
      const next = new Set<string>()
      filenames.forEach((fn, i) => { if (prev.has(fn)) next.add(results[i]) })
      ;[...prev].filter(s => !filenames.includes(s)).forEach(s => next.add(s))
      return next
    })
  }
  async function doToggleRp(filename: string) {
    const next = await window.api.instances.toggleResourcepack(instance.id, filename)
    setResourcepacks(p => p.map(m => m.filename === filename ? { ...m, filename: next, enabled: !m.enabled } : m))
  }
  async function doToggleRpBulk(filenames: string[]) {
    const results = await Promise.all(filenames.map(fn => window.api.instances.toggleResourcepack(instance.id, fn)))
    setResourcepacks(p => p.map(m => {
      const idx = filenames.indexOf(m.filename)
      return idx === -1 ? m : { ...m, filename: results[idx], enabled: !m.enabled }
    }))
    setSelected(prev => {
      const next = new Set<string>()
      filenames.forEach((fn, i) => { if (prev.has(fn)) next.add(results[i]) })
      ;[...prev].filter(s => !filenames.includes(s)).forEach(s => next.add(s))
      return next
    })
  }
  /** Vuelve a leer qué shader está activo, sin perder lo que ya se sabía de cada uno. */
  async function reloadShaderpacks() {
    const fresh = await window.api.instances.listShaderpacks(instance.id)
    const plain = (f: string): string => f.replace(/\.disabled$/, '')
    setShaderpacks(prev => fresh.map(f => ({ ...f, meta: prev.find(x => plain(x.filename) === plain(f.filename))?.meta })))
  }
  async function doToggleShader(filename: string) {
    await window.api.instances.toggleShaderpack(instance.id, filename)
    // Solo puede haber un shader activo: al elegir uno, el anterior deja de estarlo
    await reloadShaderpacks()
  }
  async function doToggleShaderBulk(filenames: string[]) {
    const results = await Promise.all(filenames.map(fn => window.api.instances.toggleShaderpack(instance.id, fn)))
    await reloadShaderpacks()
    setSelected(prev => {
      const next = new Set<string>()
      filenames.forEach((fn, i) => { if (prev.has(fn)) next.add(results[i]) })
      ;[...prev].filter(s => !filenames.includes(s)).forEach(s => next.add(s))
      return next
    })
  }

  const askDelete = useCallback((title: string, message: string, onConfirm: () => void) => {
    setConfirm({ title, message, onConfirm })
  }, [])

  function deleteModFiles(filenames: string[]) {
    const n = filenames.length
    askDelete(
      n === 1 ? 'Eliminar mod' : `Eliminar ${n} mods`,
      n === 1 ? `¿Eliminar "${displayName(filenames[0])}"? No se puede deshacer.` : `¿Eliminar ${n} mods? No se puede deshacer.`,
      async () => {
        await Promise.all(filenames.map(f => window.api.instances.deleteMod(instance.id, f)))
        setMods(p => p.filter(m => !filenames.includes(m.filename)))
        setSelected(new Set()); setConfirm(null)
      }
    )
  }
  function deleteRpFiles(filenames: string[]) {
    const n = filenames.length
    askDelete(
      n === 1 ? 'Eliminar resource pack' : `Eliminar ${n} resource packs`,
      `¿Eliminar ${n === 1 ? `"${displayName(filenames[0])}"` : `${n} resource packs`}? No se puede deshacer.`,
      async () => {
        await Promise.all(filenames.map(f => window.api.instances.deleteResourcepack(instance.id, f)))
        setResourcepacks(p => p.filter(m => !filenames.includes(m.filename)))
        setSelected(new Set()); setConfirm(null)
      }
    )
  }
  function deleteShaderFiles(filenames: string[]) {
    const n = filenames.length
    askDelete(
      n === 1 ? 'Eliminar shaderpack' : `Eliminar ${n} shaderpacks`,
      `¿Eliminar ${n === 1 ? `"${displayName(filenames[0])}"` : `${n} shaderpacks`}? No se puede deshacer.`,
      async () => {
        await Promise.all(filenames.map(f => window.api.instances.deleteShaderpack(instance.id, f)))
        setShaderpacks(p => p.filter(m => !filenames.includes(m.filename)))
        setSelected(new Set()); setConfirm(null)
      }
    )
  }
  function deleteWorldItems(names: string[]) {
    const n = names.length
    askDelete(
      n === 1 ? 'Eliminar mundo' : `Eliminar ${n} mundos`,
      `¿Eliminar ${n === 1 ? `"${names[0]}"` : `${n} mundos`}? Se perderán las partidas guardadas.`,
      async () => {
        await Promise.all(names.map(w => window.api.instances.deleteWorld(instance.id, w)))
        setWorlds(p => p.filter(w => !names.includes(w.name)))
        setSelected(new Set()); setConfirm(null)
      }
    )
  }
  function deleteScreenshotItems(filenames: string[]) {
    const n = filenames.length
    askDelete(
      n === 1 ? 'Eliminar screenshot' : `Eliminar ${n} screenshots`,
      `¿Eliminar ${n === 1 ? `"${filenames[0]}"` : `${n} screenshots`}? No se puede deshacer.`,
      async () => {
        await Promise.all(filenames.map(f => window.api.instances.deleteScreenshot(instance.id, f)))
        setScreenshots(p => p.filter(s => !filenames.includes(s.filename)))
        if (lightboxIdx !== null) {
          const remaining = screenshots.filter(s => !filenames.includes(s.filename))
          if (remaining.length === 0) setLightboxIdx(null)
          else setLightboxIdx(Math.min(lightboxIdx, remaining.length - 1))
        }
        setSelected(new Set()); setConfirm(null)
      }
    )
  }

  // ── selection helpers ────────────────────────────────────────────────────

  function toggleSel(name: string) {
    setSelected(p => { const n = new Set(p); n.has(name) ? n.delete(name) : n.add(name); return n })
  }

  // ── ModFile row (shared by mods, rp, shaders) ────────────────────────────

  function FileRow({
    item, icon, onToggle, onDelete, onCtx, onChangeVersion, onOpenDetail, showSideBadges = true
  }: {
    item: ModFile
    icon: React.ReactNode
    onToggle?: () => void
    onDelete: () => void
    onCtx: (e: React.MouseEvent) => void
    onChangeVersion?: () => void
    onOpenDetail?: () => void
    showSideBadges?: boolean
  }) {
    const isSelected = selected.has(item.filename)
    const hasMeta = !!(item.meta?.name || item.meta?.title || item.meta?.iconBase64)
    const displayLabel = item.meta?.title || item.meta?.name || displayName(item.filename)
    const openPage = item.meta?.pageUrl ? () => window.api.shell.openExternal(item.meta!.pageUrl!) : undefined

    return (
      <div
        onContextMenu={onCtx}
        className={`group flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border transition-colors cursor-pointer ${
          isSelected ? 'bg-accent/10 border-accent/40' : 'bg-bg-card border-border hover:border-border/80'
        } ${!item.enabled ? 'opacity-50' : ''}`}
        onClick={() => toggleSel(item.filename)}
      >
        {/* Checkbox */}
        <div className="w-4 flex-shrink-0 flex items-center justify-center">
          <div className={`w-3.5 h-3.5 rounded border transition-colors ${isSelected ? 'bg-accent border-accent' : 'border-border group-hover:border-text-muted'}`}>
            {isSelected && <svg viewBox="0 0 12 12" fill="none" stroke="white" strokeWidth="2" className="w-full h-full p-0.5"><polyline points="2 6 5 9 10 3" /></svg>}
          </div>
        </div>

        {/* Icon */}
        {hasMeta && item.meta?.iconBase64 ? (
          <img src={item.meta.iconBase64} alt="" loading="lazy" decoding="async" className="w-10 h-10 rounded-lg flex-shrink-0 object-cover" />
        ) : (
          <div className="w-10 h-10 rounded-lg bg-bg-hover flex items-center justify-center flex-shrink-0">
            {icon}
          </div>
        )}

        {/* Name + filename */}
        <div className="flex-1 min-w-0">
          {onOpenDetail || openPage ? (
            <p
              className="text-[14.5px] font-medium text-text-primary truncate hover:underline cursor-pointer"
              onClick={e => { e.stopPropagation(); if (onOpenDetail) onOpenDetail(); else openPage?.() }}
            >{displayLabel}</p>
          ) : (
            <p className="text-[14.5px] font-medium text-text-primary truncate">{displayLabel}</p>
          )}
          {item.meta?.name || item.meta?.title ? (
            <p className="text-xs text-text-muted truncate flex items-center gap-1 mt-0.5">
              <span className="opacity-75">{displayName(item.filename)}</span>
              {item.meta?.author && (
                <>
                  <span className="opacity-40">·</span>
                  <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="flex-shrink-0">
                    <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/>
                  </svg>
                  {item.meta.author}
                </>
              )}
            </p>
          ) : item.meta?.author ? (
            <p className="text-xs text-text-muted truncate flex items-center gap-1 mt-0.5">
              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="flex-shrink-0">
                <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/>
              </svg>
              {item.meta.author}
            </p>
          ) : hasMeta ? (
            <p className="text-xs text-text-muted truncate">{displayName(item.filename)}</p>
          ) : null}
        </div>

        {/* Source badge */}
        {(() => {
          const src = item.meta?.source ?? modSources[displayName(item.filename)]?.source
          if (!src) return <span title="Archivo sin identificar: no está en Modrinth, CurseForge ni Fport1" className="flex-shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold bg-bg-hover text-text-muted border border-border">Archivo</span>
          return src === 'curseforge'
            ? <span title="De CurseForge" className="flex-shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#F16436]/15 text-[#F16436] border border-[#F16436]/30">CF</span>
            : src === 'fport1'
              ? <span title="Creación de Fport1" className="flex-shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#a855f7]/15 text-[#c084fc] border border-[#a855f7]/30">F1</span>
              : <span title="De Modrinth" className="flex-shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">MR</span>
        })()}

        {/* Size */}
        {item.size > 0 && <span className="text-xs text-text-muted flex-shrink-0">{formatSize(item.size)}</span>}

        {/* Side badges — only for mods */}
        {showSideBadges && (item.meta?.clientSide || item.meta?.serverSide) && (() => {
          const onClient = item.meta?.clientSide === 'required' || item.meta?.clientSide === 'optional'
          const onServer = item.meta?.serverSide === 'required' || item.meta?.serverSide === 'optional'
          return (
            <div className="flex items-center gap-0.5 flex-shrink-0">
              {onClient && <span title="Cliente" className="w-4 h-4 flex items-center justify-center rounded text-[9px] font-bold bg-blue-500/20 text-blue-400 border border-blue-500/30">C</span>}
              {onServer && <span title="Servidor" className="w-4 h-4 flex items-center justify-center rounded text-[9px] font-bold bg-purple-500/20 text-purple-400 border border-purple-500/30">S</span>}
            </div>
          )
        })()}

        {/* Update indicator */}
        {item.meta?.hasUpdate && (
          item.meta.update ? (
            <button onClick={e => { e.stopPropagation(); updateFromSource(item) }} disabled={updatingFile === item.filename}
              title={`Actualizar desde ${item.meta.update.kind === 'curseforge' ? 'CurseForge' : 'Fport1'}`}
              className="flex-shrink-0 flex items-center gap-1 h-5 px-2 rounded-full bg-accent/15 border border-accent/40 text-accent text-[10px] font-semibold hover:bg-accent hover:text-white transition-colors disabled:opacity-50">
              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <polyline points="8 17 12 21 16 17" /><line x1="12" y1="21" x2="12" y2="3" />
              </svg>
              {updatingFile === item.filename ? '...' : 'Actualizar'}
            </button>
          ) : (
            <span title="Actualización disponible en Modrinth" className="flex-shrink-0 flex items-center justify-center w-5 h-5 rounded-full bg-accent/15 border border-accent/40 text-accent">
              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <polyline points="8 17 12 21 16 17" /><line x1="12" y1="21" x2="12" y2="3" />
              </svg>
            </span>
          )
        )}

        {/* Change version button */}
        {onChangeVersion && (
          <button onClick={e => { e.stopPropagation(); onChangeVersion() }}
            title="Cambiar versión"
            className="flex-shrink-0 w-8 h-8 flex items-center justify-center rounded-lg opacity-0 group-hover:opacity-100 text-text-muted hover:text-accent hover:bg-accent/10 transition-colors">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 014-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 01-4 4H3"/></svg>
          </button>
        )}

        {/* Interruptor activar/desactivar */}
        {onToggle && (
          <button onClick={e => { e.stopPropagation(); onToggle() }}
            title={item.enabled ? 'Desactivar' : 'Activar'}
            aria-label={item.enabled ? 'Desactivar' : 'Activar'}
            role="switch" aria-checked={item.enabled}
            className={`relative flex-shrink-0 w-10 h-5 rounded-full transition-colors ${item.enabled ? 'bg-accent' : 'bg-border hover:bg-text-muted/40'}`}>
            <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${item.enabled ? 'left-[22px]' : 'left-0.5'}`} />
          </button>
        )}

        {/* Delete */}
        <button onClick={e => { e.stopPropagation(); onDelete() }}
          title="Eliminar"
          className="flex-shrink-0 w-8 h-8 rounded-lg flex items-center justify-center opacity-0 group-hover:opacity-100 text-text-muted hover:text-red-400 hover:bg-red-500/10 transition-colors">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a1 1 0 011-1h4a1 1 0 011 1v2" /><line x1="10" y1="11" x2="10" y2="17" /><line x1="14" y1="11" x2="14" y2="17" /></svg>
        </button>
      </div>
    )
  }

  function SelectAllBar({ items, onDelete }: { items: string[]; onDelete: (names: string[]) => void }) {
    const allSelected = items.length > 0 && items.every(i => selected.has(i))
    return (
      <div className="flex items-center justify-between flex-shrink-0">
        <button
          onClick={() => allSelected ? setSelected(new Set()) : setSelected(new Set(items))}
          className="text-xs text-text-muted hover:text-accent transition-colors">
          {allSelected ? 'Deseleccionar todo' : 'Seleccionar todo'}
        </button>
        {selected.size > 0 && (
          <div className="flex items-center gap-3">
            <span className="text-xs text-accent">{selected.size} seleccionado{selected.size !== 1 ? 's' : ''}</span>
            <button onClick={() => setSelected(new Set())} className="text-xs text-text-muted hover:text-text-secondary">Quitar selección</button>
            <button onClick={() => {
              const names = [...selected].filter(s => items.includes(s))
              onDelete(names)
            }} className="text-xs text-red-400 hover:text-red-300">Eliminar</button>
          </div>
        )}
      </div>
    )
  }

  // ─────────────────────────────────────────────────────────────────────────

  const TABS: { key: Tab; label: React.ReactNode; icon: JSX.Element }[] = [
    { key: 'mods', label: 'Mods', icon: <IconCube size={15} /> },
    { key: 'config', label: 'Config', icon: <IconSettings size={15} /> },
    { key: 'worlds', label: 'Mundos', icon: <IconGlobe size={15} /> },
    { key: 'resourcepacks', label: 'Resource Packs', icon: <IconPalette size={15} /> },
    { key: 'shaderpacks', label: 'Shaders', icon: <IconSun size={15} /> },
    { key: 'screenshots', label: 'Capturas', icon: <IconCamera size={15} /> },
    { key: 'console', label: isRunning ? <><G n="dot" className="text-green-400" /> Consola</> : 'Consola', icon: <IconTerminal size={15} /> },
    { key: 'options', label: 'Opciones', icon: <IconSliders size={15} /> },
  ]

  return (
    <div className={fullPage ? 'flex flex-col h-full' : 'fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4'}>
    <div className={fullPage ? 'flex flex-col h-full w-full bg-bg-secondary overflow-hidden' : 'relative bg-bg-secondary border border-border rounded-2xl shadow-2xl w-[min(1100px,94vw)] flex flex-col overflow-hidden'} style={fullPage ? undefined : { height: '92vh', maxHeight: '940px', minHeight: '560px' }}>

        {/* Header */}
        <div className="flex items-center gap-4 px-6 py-4 border-b border-border/50 flex-shrink-0 transition-[background] duration-500"
          style={{ background: iconColor
            ? `linear-gradient(100deg, ${iconColor.replace('rgb(', 'rgba(').replace(')', ', 0.38)')} 0%, ${iconColor.replace('rgb(', 'rgba(').replace(')', ', 0.12)')} 45%, transparent 85%)`
            : 'linear-gradient(to right, rgba(34,197,94,0.05), transparent)' }}>
          {fullPage && (
            <button onClick={onClose}
              className="flex items-center gap-1.5 text-sm text-text-muted hover:text-text-primary transition-colors flex-shrink-0 mr-1">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <polyline points="15 18 9 12 15 6"/>
              </svg>
              Instancias
            </button>
          )}
          <div className="w-14 h-14 rounded-xl bg-accent/10 flex items-center justify-center flex-shrink-0 overflow-hidden ring-1 ring-white/10 shadow-md"
            style={iconColor ? { boxShadow: `0 6px 24px ${iconColor.replace('rgb(', 'rgba(').replace(')', ', 0.45)')}` } : undefined}>
            {iconSrc
              ? <img src={iconSrc} alt="" className="w-full h-full object-cover" draggable={false} />
              : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-accent">
                  <rect x="2" y="3" width="20" height="14" rx="2" />
                  <line x1="8" y1="21" x2="16" y2="21" /><line x1="12" y1="17" x2="12" y2="21" />
                </svg>
            }
          </div>
          <div className="flex-1 overflow-hidden">
            <h2 className="text-lg font-bold text-text-primary truncate">{instance.name}</h2>
            <p className="text-sm text-text-muted capitalize">
              MC {instance.minecraft}
              {instance.modloader !== 'vanilla' && ` · ${instance.modloader}${instance.modloaderVersion ? ` ${instance.modloaderVersion}` : ''}`}
              {instanceSize && ` · ${instanceSize}`}
            </p>
          </div>
          <button onClick={() => setAiOpen(true)}
            title="Claude Code, Codex, Gemini, Grok u otra IA trabajando en esta instancia: arreglar crashes, mods, packs y configs"
            className="flex items-center gap-1.5 px-3.5 py-2 bg-[#d97757]/10 hover:bg-[#d97757]/20 border border-[#d97757]/30 text-[#e8a488] text-sm rounded-lg transition-colors">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M10 2.5c.4 3.9 2.1 5.6 6 6-3.9.4-5.6 2.1-6 6-.4-3.9-2.1-5.6-6-6 3.9-.4 5.6-2.1 6-6Z" /><path d="M18 12.5c.25 2.3 1.2 3.25 3.5 3.5-2.3.25-3.25 1.2-3.5 3.5-.25-2.3-1.2-3.25-3.5-3.5 2.3-.25 3.25-1.2 3.5-3.5Z" /></svg>
            IA
          </button>
          <button onClick={() => { startHosting(instance.id).catch(() => {}) }}
            title="Genera un código para que un amigo vea y arregle los archivos de esta instancia desde su launcher"
            className="flex items-center gap-1.5 px-3.5 py-2 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 text-purple-300 text-sm rounded-lg transition-colors">
            <G n="handshake" /> Pedir ayuda
          </button>
          {!isRunning && (
            <button
              onClick={() => setConfirm({ title: 'Reparar instancia', message: 'Se reverificarán y redescargarán los archivos de Minecraft, el modloader y los mods del modpack. ¿Continuar?', onConfirm: () => window.api.launcher.repair(instance.id).catch(() => {}) })}
              title="Reparar instancia"
              className="flex items-center gap-1.5 px-3.5 py-2 bg-bg-hover hover:bg-bg-card border border-border text-text-secondary hover:text-text-primary text-sm rounded-lg transition-colors">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/></svg>
              Reparar
            </button>
          )}
          {isRunning ? (
            <button onClick={() => window.api.launcher.kill(instance.id)}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-sm rounded-lg transition-colors">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="2" /></svg>
              Cerrar juego
            </button>
          ) : onPlay && (
            <button onClick={onPlay}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-accent hover:bg-accent-hover text-white text-sm font-medium rounded-lg transition-colors">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 19,12 5,21"/></svg>
              Jugar
            </button>
          )}
          {fullPage && (onEdit || onExport || onDuplicate || onChangeIcon || onDelete) && (
            <div className="relative">
              <button
                onClick={() => setGearOpen(o => !o)}
                className="w-8 h-8 flex items-center justify-center rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-hover transition-colors"
                title="Opciones"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="3"/>
                  <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-2 2 2 2 0 01-2-2v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83 0 2 2 0 010-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 01-2-2 2 2 0 012-2h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 010-2.83 2 2 0 012.83 0l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 012-2 2 2 0 012 2v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 0 2 2 0 010 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 012 2 2 2 0 01-2 2h-.09a1.65 1.65 0 00-1.51 1z"/>
                </svg>
              </button>
              {gearOpen && (
                <>
                  <div className="fixed inset-0 z-[55]" onClick={() => setGearOpen(false)} />
                  <div className="absolute right-0 top-9 z-[56] bg-bg-secondary border border-border rounded-xl shadow-2xl py-1 w-44 flex flex-col">
                    {onEdit && <button onClick={() => { setGearOpen(false); onEdit() }} className="flex items-center gap-2.5 px-3 py-2 text-sm text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors text-left">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                      Editar
                    </button>}
                    {onChangeIcon && <button onClick={() => { setGearOpen(false); onChangeIcon() }} className="flex items-center gap-2.5 px-3 py-2 text-sm text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors text-left">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                      Cambiar icono
                    </button>}
                    {onExport && <button onClick={() => { setGearOpen(false); onExport() }} className="flex items-center gap-2.5 px-3 py-2 text-sm text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors text-left">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="3" x2="12" y2="21"/></svg>
                      Exportar
                    </button>}
                    {onDuplicate && instance.kind !== 'dotminecraft' && <button onClick={() => { setGearOpen(false); onDuplicate() }} className="flex items-center gap-2.5 px-3 py-2 text-sm text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors text-left">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
                      Duplicar
                    </button>}
                    <button onClick={() => { setGearOpen(false); window.api.instances.openFolder(instance.id) }} className="flex items-center gap-2.5 px-3 py-2 text-sm text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors text-left">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>
                      Abrir carpeta
                    </button>
                    {onCreateShortcut && <button onClick={() => { setGearOpen(false); onCreateShortcut() }} className="flex items-center gap-2.5 px-3 py-2 text-sm text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors text-left">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/><path d="M10 12l4-4M10.5 8H14v3.5"/></svg>
                      {t('shortcut_create')}
                    </button>}
                    <div className="h-px bg-border/50 mx-2 my-1"/>
                    <button onClick={() => { setGearOpen(false); setConfirm({ title: 'Reparar instancia', message: 'Se reverificarán y redescargarán los archivos de Minecraft, el modloader y los mods del modpack. ¿Continuar?', onConfirm: () => window.api.launcher.repair(instance.id).catch(() => {}) }) }} className="flex items-center gap-2.5 px-3 py-2 text-sm text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors text-left">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/></svg>
                      Reparar instancia
                    </button>
                    {onDelete && instance.kind !== 'dotminecraft' && <><div className="h-px bg-border/50 mx-2 my-1"/><button onClick={() => { setGearOpen(false); onDelete() }} className="flex items-center gap-2.5 px-3 py-2 text-sm text-red-400 hover:bg-red-500/10 transition-colors text-left">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/></svg>
                      Eliminar instancia
                    </button></>}
                  </div>
                </>
              )}
            </div>
          )}
          {!fullPage && (
            <button onClick={onClose}
              className="w-8 h-8 flex items-center justify-center rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-hover transition-colors">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>

        {/* Tabs */}
        <div className="flex gap-1 px-5 pt-2 border-b border-border/40 flex-shrink-0 overflow-x-auto">
          {TABS.map(t => (
            <button key={t.key} onClick={() => {
              if (t.key !== tab) {
                const doSwitch = () => { recordView({ tab: t.key, configPath: [], worldFilePath: [] }); setTab(t.key) }
                if (tab === 'config' && editingConfigFile && editingConfigFile.content !== editingConfigFile.savedContent) {
                  setUnsavedConfirm({ onDiscard: () => { setUnsavedConfirm(null); doSwitch() } })
                } else {
                  doSwitch()
                }
              }
            }}
              className={`flex items-center gap-2 px-3.5 py-2.5 text-sm whitespace-nowrap rounded-t-lg border-b-2 -mb-px transition-colors ${
                tab === t.key ? 'text-accent border-accent font-semibold bg-accent/5' : 'text-text-muted border-transparent hover:text-text-primary hover:bg-bg-hover/50'
              } ${t.key === 'console' && isRunning ? 'text-green-400' : ''}`}>
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div ref={bodyRef} className="flex-1 overflow-hidden flex flex-col min-h-0">

          {/* ── MODS ── */}
          {tab === 'mods' && (
            <div
              className={`flex-1 overflow-y-auto p-4 flex flex-col gap-3 transition-colors ${dragOver ? 'bg-accent/5 ring-2 ring-accent/40 ring-inset' : ''}`}
              onDragOver={e => { e.preventDefault(); setDragOver(true) }}
              onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false) }}
              onDrop={handleJarDrop}
            >
              {isModpack && (
                <div className="flex items-center gap-3 px-3 py-2 bg-accent/10 border border-accent/30 rounded-lg flex-shrink-0">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-accent flex-shrink-0"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>
                  <span className="text-[13px] text-accent flex-1">Gestionado por modpack — solo lectura</span>
                  <button onClick={handleCheckUpdate} disabled={checkingUpdate}
                    className="flex items-center gap-1 text-[13px] text-text-secondary hover:text-text-primary border border-border rounded px-2 py-1 transition-colors disabled:opacity-50 flex-shrink-0">
                    {checkingUpdate ? <svg className="animate-spin w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12a9 9 0 00-9-9"/></svg>
                      : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 11-2.12-9.36L23 10"/></svg>}
                    {checkingUpdate ? 'Comprobando...' : 'Actualizar'}
                  </button>
                  <button onClick={() => setUnlinkConfirm(true)}
                    className="flex items-center gap-1 text-[13px] text-text-muted hover:text-red-400 border border-border rounded px-2 py-1 transition-colors flex-shrink-0">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg>
                    Desvincular
                  </button>
                  {updateStatus && (
                    <span className={`text-[13px] flex-shrink-0 ${updateStatus.hasUpdate ? 'text-accent' : 'text-green-400'}`}>
                      {updateStatus.hasUpdate ? `v${updateStatus.version} disponible` : <><G n="check" /> Al día</>}
                    </span>
                  )}
                </div>
              )}
              {isRunning && <GameLockedBanner />}
              <div className="flex items-center gap-2 flex-wrap">
                <SearchBar value={search} onChange={setSearch} />
                <SortSelect value={sort} onChange={setSort} withDate />
                <EnabledFilter value={filterEnabled} onChange={setFilterEnabled} />
                <FolderBtn onClick={() => window.api.instances.openModsFolder(instance.id)} />
                {!isModpack && instance.modloader !== 'vanilla' && (
                  <button onClick={() => setBrowser({ kind: 'mod' })}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 bg-green-500/15 hover:bg-green-500/25 text-green-400 rounded-lg text-[13px] font-semibold transition-colors flex-shrink-0"
                    title="Modrinth, CurseForge y las creaciones de Fport1">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                    Buscar mods
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
                {/* Side filter */}
                <div className="flex rounded-lg border border-border overflow-hidden flex-shrink-0">
                  {([['all', 'Todos'], ['client', 'C'], ['server', 'S'], ['both', 'C+S']] as const).map(([key, label]) => (
                    <button key={key} onClick={() => setSideFilter(key)}
                      title={key === 'all' ? 'Todos' : key === 'client' ? 'Solo cliente' : key === 'server' ? 'Solo servidor' : 'Ambos lados'}
                      className={`px-2 py-1.5 text-[13px] transition-colors ${sideFilter === key ? 'bg-accent text-white' : 'text-text-muted hover:text-text-secondary bg-bg-primary'}`}>
                      {label}
                    </button>
                  ))}
                </div>
                {/* Updates filter */}
                <button onClick={() => setUpdatesOnly(p => !p)}
                  title="Mostrar solo mods con actualización disponible"
                  className={`flex items-center gap-1 px-2 py-1.5 text-[13px] rounded-lg border transition-colors flex-shrink-0 ${updatesOnly ? 'bg-accent/20 text-accent border-accent/50' : 'text-text-muted border-border hover:text-text-secondary bg-bg-primary'}`}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="21" x2="12" y2="3"/></svg>
                  Actualizables
                </button>
                <button onClick={refreshMeta} disabled={checkingMeta}
                  title="Buscar actualizaciones"
                  className="w-7 h-7 flex items-center justify-center rounded-lg border border-border text-text-muted hover:text-text-primary hover:border-border/60 bg-bg-primary disabled:opacity-50 transition-colors flex-shrink-0">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={checkingMeta ? 'animate-spin' : ''}>
                    <polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 11-2.12-9.36L23 10"/>
                  </svg>
                </button>
              </div>
              <div className="flex items-center justify-between flex-shrink-0">
                <p className="text-[13px] text-text-muted">{sortedMods.length} mod{sortedMods.length !== 1 ? 's' : ''}</p>
              </div>
              {loading ? <LoadSpinner /> : sortedMods.length === 0 ? <EmptyMsg msg="No hay mods instalados" /> : (
                <>
                  <SelectAllBar items={sortedMods.map(m => m.filename)} onDelete={deleteModFiles} />
                  {sortedMods.map(mod => (
                    <FileRow key={mod.filename} item={mod} icon={<BoxIcon className="text-accent" />}
                      onToggle={isRunning ? undefined : () => {
                        if (selected.has(mod.filename) && selected.size > 1)
                          doToggleModBulk(sortedMods.filter(m => selected.has(m.filename)).map(m => m.filename))
                        else smartToggleMod(mod)
                      }}
                      onOpenDetail={refOf(mod) ? () => setBrowser({ kind: 'mod', detail: refOf(mod)! }) : undefined}
                      onChangeVersion={refOf(mod) ? () => setBrowser({ kind: 'mod', detail: refOf(mod)!, tab: 'versions' }) : undefined}
                      onDelete={() => deleteModFiles([mod.filename])}
                      onCtx={e => {
                        e.preventDefault()
                        setCtx({ x: e.clientX, y: e.clientY, items: [
                          ...(mod.enabled
                            ? [{ label: 'Deshabilitar', action: () => smartToggleMod(mod) }]
                            : [{ label: 'Habilitar', action: () => smartToggleMod(mod) }]),
                          { label: 'Ver dependencias', action: () => setDepInfo(mod) },
                          ...(refOf(mod) ? [{ label: 'Ver ficha y versiones', action: () => setBrowser({ kind: 'mod' as const, detail: refOf(mod)!, tab: 'versions' as const }) }] : []),
                          { label: 'Eliminar', danger: true, action: () => deleteModFiles([mod.filename]) }
                        ]})
                      }}
                    />
                  ))}
                </>
              )}
              {/* Drag & drop hint */}
              <div className={`flex items-center justify-center gap-2 py-3 rounded-lg border border-dashed transition-colors flex-shrink-0 ${dragOver ? 'border-accent text-accent' : 'border-border/40 text-text-muted/40'}`}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                <span className="text-[13px]">{dragOver ? 'Suelta para instalar' : 'Arrastra archivos .jar aquí para instalarlos'}</span>
              </div>
            </div>
          )}

          {/* ── CONFIG ── */}
          {tab === 'config' && (
            editingConfigFile ? (
              /* ── MONACO FILE EDITOR ── */
              <div className="flex-1 flex flex-col min-h-0 overflow-hidden relative">
                {/* Tab bar */}
                <div className="flex items-center flex-shrink-0 border-b border-[#1e1e1e]" style={{ background: '#252526', minHeight: '35px' }}>
                  {/* Back arrow */}
                  <button
                    onClick={() => attemptCloseEditor()}
                    title="Volver"
                    className="h-full px-2.5 flex items-center text-[#858585] hover:text-white hover:bg-white/5 transition-colors flex-shrink-0"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6"/></svg>
                  </button>
                  {/* File tab */}
                  <div className="flex items-center gap-1.5 pl-3 pr-1 h-full border-r border-[#1e1e1e] bg-[#1e1e1e] text-[#cccccc] text-[13px] flex-shrink-0 select-none" style={{ borderTop: '1px solid #007acc', paddingTop: '7px', paddingBottom: '6px' }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ color: '#519aba', flexShrink: 0 }}>
                      <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/>
                    </svg>
                    <span className="font-medium truncate" style={{ maxWidth: '200px' }}>{editingConfigFile.name}</span>
                    <button
                      onClick={() => attemptCloseEditor()}
                      title="Cerrar"
                      className="w-5 h-5 flex items-center justify-center rounded flex-shrink-0 transition-colors"
                      style={{ color: editingConfigFile.content !== editingConfigFile.savedContent ? '#cccccc' : 'transparent' }}
                      onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'rgba(255,255,255,0.1)'; (e.currentTarget as HTMLElement).style.color = '#cccccc' }}
                      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = ''; (e.currentTarget as HTMLElement).style.color = editingConfigFile.content !== editingConfigFile.savedContent ? '#cccccc' : 'transparent' }}
                    >
                      {editingConfigFile.content !== editingConfigFile.savedContent
                        ? <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#cccccc' }} />
                        : <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                      }
                    </button>
                  </div>
                  {/* Spacer */}
                  <div className="flex-1" />
                  {/* Save feedback + button */}
                  {configEditorMsg === 'success' && <span style={{ fontSize: '11px', color: '#4ec9b0', paddingRight: '8px' }}><G n="check" /> Guardado</span>}
                  {configEditorMsg === 'error' && <span style={{ fontSize: '11px', color: '#f48771', paddingRight: '8px' }}><G n="x" /> Error al guardar</span>}
                  <button
                    onClick={saveConfigFile}
                    disabled={configEditorSaving || editingConfigFile.content === editingConfigFile.savedContent}
                    className="flex items-center gap-1 text-xs px-3 mr-2 py-1 rounded transition-colors flex-shrink-0"
                    style={{ background: '#007acc', color: 'white', opacity: (configEditorSaving || editingConfigFile.content === editingConfigFile.savedContent) ? 0.35 : 1, cursor: (configEditorSaving || editingConfigFile.content === editingConfigFile.savedContent) ? 'not-allowed' : 'pointer' }}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
                    {configEditorSaving ? 'Guardando…' : 'Guardar'}
                  </button>
                </div>

                {/* Monaco Editor — lazy loaded, absolute-positioned so height is concrete */}
                <div className="relative flex-1 min-h-0">
                  <div className="absolute inset-0">
                    <Suspense fallback={<div className="w-full h-full flex items-center justify-center" style={{ background: '#1e1e1e' }}><LoadSpinner /></div>}>
                      <ConfigFileEditor
                        language={getMonacoLanguage(editingConfigFile.name)}
                        value={editingConfigFile.content}
                        onChange={value => setEditingConfigFile(prev => prev ? { ...prev, content: value } : null)}
                        onMount={(editor, monacoInstance) => {
                          editor.addAction({
                            id: 'save-config-file',
                            label: 'Guardar archivo',
                            keybindings: [monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS],
                            run: () => saveConfigFileRef.current()
                          })
                          editor.focus()
                        }}
                        loadingNode={<div className="w-full h-full flex items-center justify-center" style={{ background: '#1e1e1e' }}><LoadSpinner /></div>}
                      />
                    </Suspense>
                  </div>
                </div>

                {/* Status bar */}
                <div className="flex-shrink-0 flex items-center px-3" style={{ height: '22px', fontSize: '12px', background: '#007acc', color: 'white' }}>
                  <span style={{ opacity: 0.9 }}>{getMonacoLanguage(editingConfigFile.name).toUpperCase()}</span>
                  <div className="flex-1" />
                  <span style={{ opacity: 0.9 }}>UTF-8</span>
                </div>

                {/* Unsaved changes confirm overlay */}
                {unsavedConfirm && (
                  <div className="absolute inset-0 flex items-center justify-center z-10" style={{ background: 'rgba(0,0,0,0.55)' }}>
                    <div className="bg-bg-secondary border border-border rounded-xl p-5 flex flex-col gap-3 shadow-2xl" style={{ width: '280px' }}>
                      <p className="text-sm font-semibold text-text-primary">¿Descartar cambios?</p>
                      <p className="text-[13px] text-text-muted">
                        <span className="text-text-primary font-medium">{editingConfigFile.name}</span> tiene cambios sin guardar que se perderán.
                      </p>
                      <div className="flex gap-2 justify-end pt-1">
                        <button
                          onClick={() => setUnsavedConfirm(null)}
                          className="text-[13px] px-3 py-1.5 rounded-lg border border-border text-text-muted hover:text-text-primary hover:bg-bg-hover transition-colors"
                        >
                          Cancelar
                        </button>
                        <button
                          onClick={unsavedConfirm.onDiscard}
                          className="text-[13px] px-3 py-1.5 rounded-lg text-white hover:opacity-90 transition-colors"
                          style={{ background: '#c72e0f' }}
                        >
                          Descartar
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* ── FILE BROWSER ── */
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-2">
                {/* Breadcrumb + open folder button */}
                <div className="flex items-center gap-1.5 flex-shrink-0 flex-wrap">
                  <button
                    onClick={() => navigateConfig([])}
                    className={`text-[13px] px-2 py-1 rounded-lg transition-colors ${configPath.length === 0 ? 'text-text-primary font-medium' : 'text-text-muted hover:text-text-primary hover:bg-bg-hover'}`}
                  >
                    config
                  </button>
                  {configPath.map((seg, i) => (
                    <div key={i} className="flex items-center gap-1.5">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-text-muted/40 flex-shrink-0"><polyline points="9 18 15 12 9 6"/></svg>
                      <button
                        onClick={() => navigateConfig(configPath.slice(0, i + 1))}
                        className={`text-[13px] px-2 py-1 rounded-lg transition-colors ${i === configPath.length - 1 ? 'text-text-primary font-medium' : 'text-text-muted hover:text-text-primary hover:bg-bg-hover'}`}
                      >
                        {seg}
                      </button>
                    </div>
                  ))}
                  <div className="ml-auto flex items-center gap-2">
                    <SearchBar value={search} onChange={setSearch} />
                    <FolderBtn onClick={() => window.api.instances.openConfigFolder(instance.id)} />
                  </div>
                </div>

                {/* Back button when inside a subfolder */}
                {configPath.length > 0 && (
                  <button
                    onClick={() => navigateConfig(configPath.slice(0, -1))}
                    className="flex items-center gap-2 px-3 py-2 text-sm text-text-muted hover:text-text-primary hover:bg-bg-hover/50 rounded-xl transition-colors self-start"
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="15 18 9 12 15 6"/></svg>
                    Volver
                  </button>
                )}

                {loading ? <LoadSpinner /> : configFiles.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-text-muted text-sm gap-2">
                    <p>{configPath.length === 0 ? 'La carpeta config está vacía.' : 'Esta carpeta está vacía.'}</p>
                    {configPath.length === 0 && <p className="text-[13px]">Lanza el juego una vez para que los mods generen sus archivos de configuración.</p>}
                  </div>
                ) : (
                  <div className="flex flex-col gap-0.5">
                    {configFiles.filter(f => f.name.toLowerCase().includes(search.toLowerCase())).map(f => {
                      const canEdit = !f.isDir && isEditableFile(f.name)
                      return (
                        <div
                          key={f.name}
                          onClick={f.isDir ? () => navigateConfig([...configPath, f.name]) : canEdit ? () => openConfigFile(f) : undefined}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl transition-colors ${f.isDir || canEdit ? 'cursor-pointer hover:bg-bg-hover/60 active:bg-bg-hover' : 'hover:bg-bg-hover/30'}`}
                        >
                          <div className="w-8 h-8 rounded-lg bg-bg-hover flex items-center justify-center flex-shrink-0">
                            {f.isDir ? (
                              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-yellow-400/70">
                                <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
                              </svg>
                            ) : (
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={canEdit ? 'text-accent/60' : 'text-text-muted/50'}>
                                <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/>
                              </svg>
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-text-primary truncate">{f.name}</p>
                            <p className="text-xs text-text-muted">
                              {f.isDir ? 'Carpeta' : formatSize(f.size)} · {new Date(f.date).toLocaleDateString()}
                            </p>
                          </div>
                          {f.isDir && (
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-text-muted/30 flex-shrink-0"><polyline points="9 18 15 12 9 6"/></svg>
                          )}
                          {canEdit && (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-text-muted/30 flex-shrink-0">
                              <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/>
                            </svg>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          )}

          {/* ── WORLDS — Monaco editor ── */}
          {tab === 'worlds' && worldRegion && !worldNbt && (
            <div className="flex-1 flex flex-col min-h-0 relative">
              <RegionView name={worldRegion.name} location={worldRegion.path} side="local" path={worldRegion.path} onClose={() => setWorldRegion(null)} />
            </div>
          )}
          {tab === 'worlds' && worldNbt && (
            <div className="flex-1 flex flex-col min-h-0 relative">
              <NbtFileView name={worldNbt.name} location={worldNbt.path} kind={worldNbt.kind} playerName={worldNbt.playerName} advancements={worldNbt.advancements}
                warning={isRunning ? 'El juego está abierto: ciérralo antes de guardar, o Minecraft sobrescribirá estos cambios al guardar el mundo.' : 'Guarda con el juego cerrado: si el mundo está abierto, Minecraft sobrescribe los cambios.'}
                closeRef={worldNbtClose} onClose={closeWorldNbt}
                load={() => window.api.nbt.readLocal(worldNbt.path)}
                save={(doc) => window.api.nbt.writeLocal(worldNbt.path, doc)} />
            </div>
          )}

          {tab === 'worlds' && !worldNbt && !worldRegion && editingWorldFile && (
            <div className="flex-1 flex flex-col overflow-hidden relative" style={{ background: '#1e1e1e' }}>
              {/* Title bar */}
              <div className="flex items-center flex-shrink-0" style={{ height: '35px', background: '#2d2d2d', borderBottom: '1px solid #1e1e1e' }}>
                <div className="flex items-center gap-1.5 pl-3 pr-1 h-full border-r border-[#1e1e1e] bg-[#1e1e1e] text-[#cccccc] text-[13px] flex-shrink-0 select-none" style={{ borderTop: '1px solid #007acc', paddingTop: '7px', paddingBottom: '6px' }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ color: '#519aba', flexShrink: 0 }}>
                    <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/>
                  </svg>
                  <span className="font-medium truncate" style={{ maxWidth: '200px' }}>{editingWorldFile.name}</span>
                  <button onClick={() => setEditingWorldFile(null)} title="Cerrar"
                    className="w-5 h-5 flex items-center justify-center rounded flex-shrink-0 transition-colors"
                    style={{ color: editingWorldFile.content !== editingWorldFile.savedContent ? '#cccccc' : 'transparent' }}
                    onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'rgba(255,255,255,0.1)'; (e.currentTarget as HTMLElement).style.color = '#cccccc' }}
                    onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = ''; (e.currentTarget as HTMLElement).style.color = editingWorldFile.content !== editingWorldFile.savedContent ? '#cccccc' : 'transparent' }}>
                    {editingWorldFile.content !== editingWorldFile.savedContent
                      ? <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#cccccc' }} />
                      : <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>}
                  </button>
                </div>
                <div className="flex-1" />
                {worldEditorMsg === 'success' && <span style={{ fontSize: '11px', color: '#4ec9b0', paddingRight: '8px' }}><G n="check" /> Guardado</span>}
                {worldEditorMsg === 'error' && <span style={{ fontSize: '11px', color: '#f48771', paddingRight: '8px' }}><G n="x" /> Error al guardar</span>}
                <button onClick={saveWorldFile} disabled={worldEditorSaving || editingWorldFile.content === editingWorldFile.savedContent}
                  className="flex items-center gap-1 text-xs px-3 mr-2 py-1 rounded transition-colors flex-shrink-0"
                  style={{ background: '#007acc', color: 'white', opacity: (worldEditorSaving || editingWorldFile.content === editingWorldFile.savedContent) ? 0.35 : 1, cursor: (worldEditorSaving || editingWorldFile.content === editingWorldFile.savedContent) ? 'not-allowed' : 'pointer' }}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
                  {worldEditorSaving ? 'Guardando…' : 'Guardar'}
                </button>
              </div>
              <div className="relative flex-1 min-h-0">
                <div className="absolute inset-0">
                  <Suspense fallback={<div className="w-full h-full flex items-center justify-center" style={{ background: '#1e1e1e' }}><LoadSpinner /></div>}>
                    <ConfigFileEditor
                      language={getMonacoLanguage(editingWorldFile.name)}
                      value={editingWorldFile.content}
                      onChange={value => setEditingWorldFile(prev => prev ? { ...prev, content: value } : null)}
                      onMount={(editor, monacoInstance) => {
                        editor.addAction({ id: 'save-world-file', label: 'Guardar archivo', keybindings: [monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS], run: () => saveWorldFileRef.current() })
                        editor.focus()
                      }}
                      loadingNode={<div className="w-full h-full flex items-center justify-center" style={{ background: '#1e1e1e' }}><LoadSpinner /></div>}
                    />
                  </Suspense>
                </div>
              </div>
              <div className="flex-shrink-0 flex items-center px-3" style={{ height: '22px', fontSize: '12px', background: '#007acc', color: 'white' }}>
                <span style={{ opacity: 0.9 }}>{getMonacoLanguage(editingWorldFile.name).toUpperCase()}</span>
                <div className="flex-1" />
                <span style={{ opacity: 0.9 }}>UTF-8</span>
              </div>
            </div>
          )}

          {/* ── WORLDS — file browser ── */}
          {tab === 'worlds' && !worldNbt && !worldRegion && !editingWorldFile && worldFilePath.length > 0 && (
            <div className="flex-1 flex flex-col overflow-hidden"
              onDragOver={e => { e.preventDefault(); setIsDragOver(true) }}
              onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDragOver(false) }}
              onDrop={handleWorldDrop}>
              {/* Drag overlay */}
              {isDragOver && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 pointer-events-none" style={{ background: 'rgba(var(--accent-rgb,99,102,241),0.12)', border: '2px dashed var(--accent,#6366f1)', borderRadius: '12px' }}>
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-accent opacity-70"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                  <p className="text-sm text-accent font-medium">Soltar para copiar aquí</p>
                  <p className="text-[13px] text-text-muted">{worldFilePath.join(' / ')}</p>
                </div>
              )}
              {/* Breadcrumb */}
              <div className="flex items-center gap-1.5 flex-shrink-0 flex-wrap px-4 pt-4 pb-2">
                <button onClick={() => navigateWorld([])} className="text-[13px] px-2 py-1 rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-hover transition-colors">saves</button>
                {worldFilePath.map((seg, i) => (
                  <div key={i} className="flex items-center gap-1.5">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-text-muted/40 flex-shrink-0"><polyline points="9 18 15 12 9 6"/></svg>
                    <button onClick={() => navigateWorld(worldFilePath.slice(0, i + 1))}
                      className={`text-[13px] px-2 py-1 rounded-lg transition-colors ${i === worldFilePath.length - 1 ? 'text-text-primary font-medium' : 'text-text-muted hover:text-text-primary hover:bg-bg-hover'}`}>
                      {seg}
                    </button>
                  </div>
                ))}
                <div className="ml-auto flex items-center gap-2">
                  <SearchBar value={search} onChange={setSearch} />
                  <FolderBtn onClick={() => window.api.instances.openSavesFolder(instance.id)} />
                </div>
              </div>
              {/* Back button */}
              <div className="px-4 pb-1">
                <button onClick={() => navigateWorld(worldFilePath.slice(0, -1))}
                  className="flex items-center gap-2 px-3 py-2 text-sm text-text-muted hover:text-text-primary hover:bg-bg-hover/50 rounded-xl transition-colors">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="15 18 9 12 15 6"/></svg>
                  Volver
                </button>
              </div>
              {/* File list */}
              <div className="flex-1 overflow-y-auto px-4 pb-4">
                {loading ? <LoadSpinner /> : worldFiles.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-text-muted text-sm gap-2">
                    <p>Carpeta vacía</p>
                    <p className="text-[13px]">Arrastra archivos aquí para copiarlos.</p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-0.5">
                    {worldFiles.filter(f => f.name.toLowerCase().includes(search.toLowerCase())).map(f => {
                      const isNbt = !f.isDir && /\.(dat|dat_old|nbt)$/i.test(f.name)
                      const isRegion = !f.isDir && /\.mca$/i.test(f.name)
                      const canEdit = !f.isDir && (isEditableFile(f.name) || isNbt || isRegion)
                      return (
                        <div key={f.name}
                          onClick={f.isDir ? () => navigateWorld([...worldFilePath, f.name]) : isRegion ? () => openWorldRegion([...worldFilePath, f.name]) : isNbt ? () => openWorldNbt([...worldFilePath, f.name]) : canEdit ? () => openWorldFile(f) : undefined}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl transition-colors ${f.isDir || canEdit ? 'cursor-pointer hover:bg-bg-hover/60 active:bg-bg-hover' : 'hover:bg-bg-hover/30'}`}>
                          <div className="w-8 h-8 rounded-lg bg-bg-hover flex items-center justify-center flex-shrink-0">
                            {f.isDir
                              ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-yellow-400/70"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>
                              : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={canEdit ? 'text-accent/60' : 'text-text-muted/50'}><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-text-primary truncate">{f.name}</p>
                            <p className="text-xs text-text-muted">{f.isDir ? 'Carpeta' : formatSize(f.size)} · {new Date(f.date).toLocaleDateString()}</p>
                          </div>
                          {f.isDir && <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-text-muted/30 flex-shrink-0"><polyline points="9 18 15 12 9 6"/></svg>}
                          {canEdit && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-text-muted/30 flex-shrink-0"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ── WORLDS — world list ── */}
          {tab === 'worlds' && !worldNbt && !worldRegion && !editingWorldFile && worldFilePath.length === 0 && (
            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <SearchBar value={search} onChange={setSearch} />
                <FolderBtn onClick={() => window.api.instances.openSavesFolder(instance.id)} />
              </div>
              <div className="flex items-center justify-between flex-shrink-0">
                <p className="text-[13px] text-text-muted">{filteredWorlds.length} mundo{filteredWorlds.length !== 1 ? 's' : ''}</p>
              </div>
              {loading ? <LoadSpinner /> : filteredWorlds.length === 0 ? <EmptyMsg msg="No hay mundos guardados" /> : (
                <>
                  <SelectAllBar items={filteredWorlds.map(w => w.name)} onDelete={deleteWorldItems} />
                  {filteredWorlds.map(w => {
                    const isSel = selected.has(w.name)
                    return (
                      <div key={w.name}
                        onContextMenu={e => {
                          e.preventDefault()
                          setCtx({ x: e.clientX, y: e.clientY, items: [
                            { label: 'Jugadores', action: () => setPlayersWorld(w.name) },
                            { label: 'Limpiar chunks sin visitar', action: () => openCleanup(w.name) },
                            { label: 'Datapacks', action: () => setDatapacksWorld(w.name) },
                            { label: 'Crear backup', action: () => handleBackupWorld(w.name) },
                            { label: 'Eliminar', danger: true, action: () => deleteWorldItems([w.name]) }
                          ]})
                        }}
                        onClick={() => toggleSel(w.name)}
                        className={`group flex items-center gap-3 px-3.5 py-3 rounded-xl border transition-colors cursor-pointer ${isSel ? 'bg-accent/10 border-accent/40' : 'bg-bg-card border-border hover:border-border/80'}`}>
                        <div className="w-4 flex-shrink-0 flex items-center justify-center">
                          <div className={`w-3.5 h-3.5 rounded border transition-colors ${isSel ? 'bg-accent border-accent' : 'border-border group-hover:border-text-muted'}`}>
                            {isSel && <svg viewBox="0 0 12 12" fill="none" stroke="white" strokeWidth="2" className="w-full h-full p-0.5"><polyline points="2 6 5 9 10 3" /></svg>}
                          </div>
                        </div>
                        {w.iconBase64
                          ? <img src={w.iconBase64} alt="" loading="lazy" decoding="async" className="w-11 h-11 rounded-lg flex-shrink-0 object-cover" />
                          : <div className="w-11 h-11 rounded-lg bg-bg-hover flex items-center justify-center flex-shrink-0"><GlobeIcon className="text-green-400" /></div>
                        }
                        <div className="flex-1 overflow-hidden">
                          <p className="text-[14.5px] font-medium text-text-primary truncate">{w.name}</p>
                          <p className="text-[13px] text-text-muted">{formatDate(w.lastPlayed)}{w.size ? ` · ${formatSize(w.size)}` : ''}</p>
                        </div>
                        <button onClick={e => { e.stopPropagation(); openWorldNbt([w.name, 'level.dat']) }}
                          title="Hora, tiempo, reglas del juego y tu jugador"
                          className="flex-shrink-0 flex items-center gap-1 px-2 py-1 text-[13px] rounded opacity-0 group-hover:opacity-100 text-text-muted hover:text-text-primary hover:bg-bg-hover border border-border transition-colors">
                          <G n="globe" /> Editar
                        </button>
                        <button onClick={e => { e.stopPropagation(); setDatapacksWorld(w.name) }}
                          title="Instalar, activar y desactivar datapacks de este mundo"
                          className="flex-shrink-0 flex items-center gap-1 px-2 py-1 text-[13px] rounded opacity-0 group-hover:opacity-100 text-text-muted hover:text-text-primary hover:bg-bg-hover border border-border transition-colors">
                          <G n="package" /> Datapacks
                        </button>
                        <button onClick={e => { e.stopPropagation(); void openCleanup(w.name) }}
                          title="Quitar los chunks por los que casi no ha pasado nadie (lo que más ocupa)"
                          className="flex-shrink-0 flex items-center gap-1 px-2 py-1 text-[13px] rounded opacity-0 group-hover:opacity-100 text-text-muted hover:text-text-primary hover:bg-bg-hover border border-border transition-colors">
                          <G n="broom" /> Limpiar
                        </button>
                        <button onClick={e => { e.stopPropagation(); setPlayersWorld(w.name) }}
                          title="Quién ha jugado, sus inventarios y logros, y pasar sus cosas de una cuenta a otra"
                          className="flex-shrink-0 flex items-center gap-1 px-2 py-1 text-[13px] rounded opacity-0 group-hover:opacity-100 text-text-muted hover:text-text-primary hover:bg-bg-hover border border-border transition-colors">
                          <G n="smile" /> Jugadores
                        </button>
                        <button onClick={async e => {
                          e.stopPropagation()
                          // Desde la 26.1 el scoreboard está en data/minecraft/
                          const layout = await window.api.world.layout(localJoin(await window.api.instances.savesPath(instance.id), w.name))
                          openWorldNbt([w.name, ...layout.scoreboard.split('/')])
                        }}
                          title="Equipos, objetivos y puntos (scoreboard)"
                          className="flex-shrink-0 flex items-center gap-1 px-2 py-1 text-[13px] rounded opacity-0 group-hover:opacity-100 text-text-muted hover:text-text-primary hover:bg-bg-hover border border-border transition-colors">
                          <G n="flag" /> Equipos
                        </button>
                        <button onClick={e => { e.stopPropagation(); navigateWorld([w.name]) }}
                          title="Explorar archivos"
                          className="flex-shrink-0 flex items-center gap-1 px-2 py-1 text-[13px] rounded opacity-0 group-hover:opacity-100 text-text-muted hover:text-text-primary hover:bg-bg-hover border border-border transition-colors">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>
                          Archivos
                        </button>
                        <button onClick={e => { e.stopPropagation(); handleBackupWorld(w.name) }}
                          title="Crear backup"
                          disabled={backingUp === w.name}
                          className="flex-shrink-0 flex items-center gap-1 px-2 py-1 text-[13px] rounded opacity-0 group-hover:opacity-100 text-text-muted hover:text-accent hover:bg-accent/10 border border-border hover:border-accent/40 transition-colors disabled:opacity-30 disabled:cursor-not-allowed">
                          {backingUp === w.name
                            ? <svg className="animate-spin w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12a9 9 0 00-9-9"/></svg>
                            : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                          }
                          Backup
                        </button>
                        <button onClick={e => { e.stopPropagation(); deleteWorldItems([w.name]) }}
                          title="Eliminar"
                          className="flex-shrink-0 w-6 h-6 rounded flex items-center justify-center opacity-0 group-hover:opacity-100 text-text-muted hover:text-red-400 hover:bg-red-500/10 transition-colors">
                          <TrashIcon />
                        </button>
                      </div>
                    )
                  })}
                </>
              )}

              {/* Backups section */}
              <div className="flex-shrink-0 mt-1">
                <button
                  onClick={() => { if (!backupsLoaded) loadBackups() }}
                  className="flex items-center gap-1.5 text-[13px] text-text-muted hover:text-text-secondary transition-colors"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                  Backups guardados {backupsLoaded ? `(${backups.length})` : '— click para cargar'}
                </button>
                {backupsLoaded && backups.length > 0 && (
                  <div className="mt-2 flex flex-col gap-1">
                    {backups.map(b => (
                      <div key={b.filename} className="group flex items-center gap-2 px-3 py-2 bg-bg-card border border-border rounded-lg text-[13px]">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-accent flex-shrink-0"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                        <span className="flex-1 truncate text-text-secondary">{b.filename}</span>
                        <span className="text-text-muted flex-shrink-0">{formatSize(b.size)}</span>
                        <span className="text-text-muted flex-shrink-0">{formatDate(b.date)}</span>
                        <button onClick={() => deleteBackup(b.filename)}
                          title="Eliminar backup"
                          className="flex-shrink-0 w-5 h-5 rounded flex items-center justify-center opacity-0 group-hover:opacity-100 text-text-muted hover:text-red-400 hover:bg-red-500/10 transition-colors">
                          <TrashIcon />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {backupsLoaded && backups.length === 0 && (
                  <p className="mt-2 text-[13px] text-text-muted/50">No hay backups todavía.</p>
                )}
              </div>
            </div>
          )}

          {/* ── RESOURCE PACKS ── */}
          {tab === 'resourcepacks' && (
            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
              {isModpack && (
                <div className="flex items-center gap-2 px-3 py-2 bg-accent/10 border border-accent/30 rounded-lg flex-shrink-0">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-accent flex-shrink-0"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>
                  <span className="text-[13px] text-accent">Gestionado por modpack — solo lectura</span>
                </div>
              )}
              {isRunning && <GameLockedBanner />}
              <div className="flex items-center gap-2 flex-wrap">
                <SearchBar value={search} onChange={setSearch} />
                <SortSelect value={sort} onChange={setSort} withDate />
                <EnabledFilter value={filterEnabled} onChange={setFilterEnabled} />
                <FolderBtn onClick={() => window.api.instances.openResourcepacksFolder(instance.id)} />
                {!isModpack && (
                  <button onClick={() => setBrowser({ kind: 'resourcepack' })}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 bg-green-500/15 hover:bg-green-500/25 text-green-400 rounded-lg text-[13px] font-semibold transition-colors flex-shrink-0"
                    title="Modrinth, CurseForge y las creaciones de Fport1">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                    Buscar resource packs
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button onClick={() => setUpdatesOnly(p => !p)}
                  title="Mostrar solo resource packs con actualización disponible"
                  className={`flex items-center gap-1 px-2 py-1.5 text-[13px] rounded-lg border transition-colors flex-shrink-0 ${updatesOnly ? 'bg-accent/20 text-accent border-accent/50' : 'text-text-muted border-border hover:text-text-secondary bg-bg-primary'}`}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="21" x2="12" y2="3"/></svg>
                  Actualizables
                </button>
              </div>
              <p className="text-[13px] text-text-muted flex-shrink-0">{sortedRps.length} resource pack{sortedRps.length !== 1 ? 's' : ''}</p>
              {loading ? <LoadSpinner /> : sortedRps.length === 0 ? <EmptyMsg msg="No hay resource packs instalados" /> : (
                <>
                  <SelectAllBar items={sortedRps.map(m => m.filename)} onDelete={deleteRpFiles} />
                  {sortedRps.map(rp => (
                    <FileRow key={rp.filename} item={rp} icon={<RpIcon className="text-purple-400" />}
                      showSideBadges={false}
                      onToggle={isRunning ? undefined : () => {
                        if (selected.has(rp.filename) && selected.size > 1)
                          doToggleRpBulk(sortedRps.filter(m => selected.has(m.filename)).map(m => m.filename))
                        else doToggleRp(rp.filename)
                      }}
                      onOpenDetail={refOf(rp) ? () => setBrowser({ kind: 'resourcepack', detail: refOf(rp)! }) : undefined}
                      onChangeVersion={refOf(rp) ? () => setBrowser({ kind: 'resourcepack', detail: refOf(rp)!, tab: 'versions' }) : undefined}
                      onDelete={() => deleteRpFiles([rp.filename])}
                      onCtx={e => {
                        e.preventDefault()
                        setCtx({ x: e.clientX, y: e.clientY, items: [
                          ...(rp.enabled
                            ? [{ label: 'Deshabilitar', action: () => doToggleRp(rp.filename) }]
                            : [{ label: 'Habilitar', action: () => doToggleRp(rp.filename) }]),
                          { label: 'Eliminar', danger: true, action: () => deleteRpFiles([rp.filename]) }
                        ]})
                      }}
                    />
                  ))}
                </>
              )}
            </div>
          )}

          {/* ── SHADERPACKS ── */}
          {tab === 'shaderpacks' && (
            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
              {isModpack && (
                <div className="flex items-center gap-2 px-3 py-2 bg-accent/10 border border-accent/30 rounded-lg flex-shrink-0">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-accent flex-shrink-0"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>
                  <span className="text-[13px] text-accent">Gestionado por modpack — solo lectura</span>
                </div>
              )}
              {isRunning && <GameLockedBanner />}
              <div className="flex items-center gap-2 flex-wrap">
                <SearchBar value={search} onChange={setSearch} />
                <SortSelect value={sort} onChange={setSort} withDate />
                <EnabledFilter value={filterEnabled} onChange={setFilterEnabled} />
                <FolderBtn onClick={() => window.api.instances.openShaderpacks(instance.id)} />
                {!isModpack && instance.modloader !== 'vanilla' && (
                  <button onClick={() => setBrowser({ kind: 'shader' })}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 bg-green-500/15 hover:bg-green-500/25 text-green-400 rounded-lg text-[13px] font-semibold transition-colors flex-shrink-0"
                    title="Modrinth, CurseForge y las creaciones de Fport1">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                    Buscar shaders
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button onClick={() => setUpdatesOnly(p => !p)}
                  title="Mostrar solo shaderpacks con actualización disponible"
                  className={`flex items-center gap-1 px-2 py-1.5 text-[13px] rounded-lg border transition-colors flex-shrink-0 ${updatesOnly ? 'bg-accent/20 text-accent border-accent/50' : 'text-text-muted border-border hover:text-text-secondary bg-bg-primary'}`}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="21" x2="12" y2="3"/></svg>
                  Actualizables
                </button>
              </div>
              <p className="text-[13px] text-text-muted flex-shrink-0">{sortedShaders.length} shaderpack{sortedShaders.length !== 1 ? 's' : ''}</p>
              {loading ? <LoadSpinner /> : sortedShaders.length === 0 ? <EmptyMsg msg="No hay shaderpacks instalados" /> : (
                <>
                  <SelectAllBar items={sortedShaders.map(m => m.filename)} onDelete={deleteShaderFiles} />
                  {sortedShaders.map(s => (
                    <FileRow key={s.filename} item={s} icon={<ShaderIcon className="text-yellow-400" />}
                      showSideBadges={false}
                      onToggle={isRunning ? undefined : () => {
                        if (selected.has(s.filename) && selected.size > 1)
                          doToggleShaderBulk(sortedShaders.filter(m => selected.has(m.filename)).map(m => m.filename))
                        else doToggleShader(s.filename)
                      }}
                      onOpenDetail={refOf(s) ? () => setBrowser({ kind: 'shader', detail: refOf(s)! }) : undefined}
                      onChangeVersion={refOf(s) ? () => setBrowser({ kind: 'shader', detail: refOf(s)!, tab: 'versions' }) : undefined}
                      onDelete={() => deleteShaderFiles([s.filename])}
                      onCtx={e => {
                        e.preventDefault()
                        setCtx({ x: e.clientX, y: e.clientY, items: [
                          ...(s.enabled
                            ? [{ label: 'Deshabilitar', action: () => doToggleShader(s.filename) }]
                            : [{ label: 'Habilitar', action: () => doToggleShader(s.filename) }]),
                          { label: 'Eliminar', danger: true, action: () => deleteShaderFiles([s.filename]) }
                        ]})
                      }}
                    />
                  ))}
                </>
              )}
            </div>
          )}

          {/* ── SCREENSHOTS ── */}
          {tab === 'screenshots' && (
            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <SearchBar value={search} onChange={setSearch} />
                <SortSelect value={sort} onChange={setSort} withDate />
                <FolderBtn onClick={() => window.api.instances.openScreenshots(instance.id)} />
              </div>
              <p className="text-[13px] text-text-muted flex-shrink-0">{sortedScreenshots.length} screenshot{sortedScreenshots.length !== 1 ? 's' : ''}</p>
              {loading ? <LoadSpinner /> : sortedScreenshots.length === 0 ? <EmptyMsg msg="No hay screenshots" /> : (
                <>
                  <SelectAllBar items={sortedScreenshots.map(s => s.filename)} onDelete={deleteScreenshotItems} />
                  <div className="grid grid-cols-3 gap-2">
                    {sortedScreenshots.map((s, idx) => {
                      const isSel = selected.has(s.filename)
                      return (
                        <div key={s.filename}
                          className={`group relative rounded-lg overflow-hidden border aspect-video cursor-pointer transition-colors ${isSel ? 'border-accent ring-1 ring-accent/50' : 'border-border hover:border-border/80'}`}
                          onContextMenu={e => {
                            e.preventDefault()
                            setCtx({ x: e.clientX, y: e.clientY, items: [
                              { label: 'Abrir', action: () => setLightboxIdx(idx) },
                              { label: 'Copiar imagen', action: () => window.api.clipboard.writeImagePath(s.filePath) },
                              { label: 'Copiar ruta', action: () => window.api.clipboard.writeText(s.filePath) },
                              { label: 'Eliminar', danger: true, action: () => deleteScreenshotItems([s.filename]) }
                            ]})
                          }}
                          onClick={() => {
                            if (selected.size > 0) { toggleSel(s.filename); return }
                            setLightboxIdx(idx)
                          }}
                        >
                          <img src={mediaUrl(s.filePath)} alt={s.filename} decoding="async"
                            className="w-full h-full object-cover" loading="lazy" />
                          {/* hover overlay */}
                          <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-0.5 p-2">
                            <p className="text-white text-[13px] text-center truncate w-full">{s.filename}</p>
                            <p className="text-white/60 text-[13px]">{formatDate(s.date)}</p>
                          </div>
                          {/* selection checkbox */}
                          <div
                            className={`absolute top-1.5 left-1.5 w-5 h-5 rounded border-2 flex items-center justify-center transition-all ${
                              isSel ? 'bg-accent border-accent opacity-100' : 'bg-black/40 border-white/50 opacity-0 group-hover:opacity-100'
                            }`}
                            onClick={e => { e.stopPropagation(); toggleSel(s.filename) }}>
                            {isSel && <svg viewBox="0 0 12 12" fill="none" stroke="white" strokeWidth="2.5" className="w-3 h-3"><polyline points="2 6 5 9 10 3" /></svg>}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ── CONSOLE ── */}
          {tab === 'console' && (
            <div className="flex-1 flex flex-col min-h-0 p-4 gap-2">
              <div className="flex items-center gap-1 flex-shrink-0 flex-wrap">
                {(['live', 'log', 'crash'] as const).map(v => (
                  <button key={v} onClick={() => setConsoleView(v)}
                    className={`px-3 py-1 text-[13px] rounded-lg transition-colors ${consoleView === v ? 'bg-accent text-white' : 'text-text-muted hover:text-text-secondary border border-border'}`}>
                    {v === 'live' ? (isRunning ? <><G n="dot" className="text-red-400" /> En vivo</> : 'Logs en vivo') : v === 'log' ? 'latest.log' : 'Crash Reports'}
                  </button>
                ))}
                <div className="flex-1" />
                {consoleView === 'live' && (
                  <button onClick={() => useStore.getState().clearGameLog(instance.id)}
                    className="text-[13px] text-text-muted hover:text-text-secondary">Limpiar</button>
                )}
                {consoleView === 'log' && latestLog && (
                  <div className="flex gap-2">
                    <button onClick={() => window.api.clipboard.writeText(latestLog)} className="text-[13px] text-accent hover:text-accent/80">Copiar</button>
                    <FolderBtn onClick={() => window.api.instances.openLogsFolder(instance.id)} label="Abrir logs" />
                  </div>
                )}
                {consoleView === 'crash' && (
                  <FolderBtn onClick={() => window.api.instances.openCrashReportsFolder(instance.id)} label="Abrir crashes" />
                )}
              </div>

              {consoleView === 'live' && (
                <div className="relative flex-1 flex flex-col min-h-0">
                  <div ref={logRef} onScroll={onLogScroll} className="flex-1 overflow-y-auto bg-bg-primary border border-border rounded-lg p-3 font-mono text-[13px] text-text-secondary leading-5 min-h-0">
                    {gameLogs.length === 0
                      ? <p className="text-text-muted">Los logs aparecerán aquí al lanzar el juego.</p>
                      : gameLogs.map((line, i) => (
                        <div key={i} data-no-translate className={line.includes('ERROR') || line.includes('FATAL') ? 'text-red-400' : line.includes('WARN') ? 'text-amber-400' : ''}>{line}</div>
                      ))}
                  </div>
                  {!logFollow && gameLogs.length > 0 && (
                    <button onClick={logToBottom}
                      className="absolute bottom-3 right-5 px-3 py-1.5 rounded-full bg-accent text-white text-xs font-semibold shadow-lg shadow-black/40 hover:bg-accent-hover">
                      <G n="arrowDown" /> Ir al final
                    </button>
                  )}
                </div>
              )}

              {consoleView === 'log' && (
                <div className="flex-1 flex flex-col gap-2 min-h-0">
                  <div className="flex items-center justify-end gap-2 flex-shrink-0 relative">
                    {latestLog && (
                      <>
                        <button
                          onClick={() => handleAnalyzeClick(latestLog, 'log')}
                          disabled={aiLoading}
                          className="flex items-center gap-1.5 px-2.5 py-1 text-[13px] rounded-lg border border-purple-500/40 text-purple-400 hover:bg-purple-500/10 disabled:opacity-50 transition-colors"
                        >
                          {aiLoading ? <svg className="animate-spin w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12a9 9 0 00-9-9"/></svg> : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>}
                          {aiLoading ? 'Analizando...' : 'Analizar con IA'}{!aiDefaultId && aiConfigs.length > 0 && <G n="chevronDown" className="ml-1" />}
                        </button>
                        <button onClick={() => talkToAi(latestLog, 'log')} className="flex items-center gap-1.5 px-2.5 py-1 text-[13px] rounded-lg border border-accent/40 text-accent hover:bg-accent/10 transition-colors"><G n="chat" /> Hablarlo con la IA</button>
                        {showAIPicker === 'log' && (
                          <div className="absolute top-8 right-0 z-20 bg-bg-secondary border border-border rounded-xl shadow-xl min-w-48 py-1 text-sm">
                            <p className="px-3 py-1 text-[11px] text-text-muted font-semibold uppercase tracking-wide">Elegir IA</p>
                            {aiConfigs.map(c => (
                              <button key={c.id} onClick={() => runAIAnalysis(latestLog, 'log', c.id)}
                                className="w-full text-left px-3 py-2 hover:bg-bg-hover transition-colors">
                                <p className="text-text-primary text-[13px] font-medium">{c.label}</p>
                                <p className="text-text-muted text-[11px]">{c.provider} · {c.model}</p>
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                  <div className="flex-1 overflow-y-auto bg-bg-primary border border-border rounded-lg p-3 font-mono text-[13px] text-text-secondary leading-5 min-h-0">
                    {loading ? <p className="text-text-muted">Cargando...</p>
                      : !latestLog ? <p className="text-text-muted">No hay logs disponibles.</p>
                      : latestLog.split('\n').map((line, i) => (
                        <div key={i} className={line.includes('ERROR') || line.includes('FATAL') ? 'text-red-400' : line.includes('WARN') ? 'text-amber-400' : ''}>{line}</div>
                      ))}
                  </div>
                  {(aiAnalysis || aiError) && (
                    <div className="flex-shrink-0 p-3 rounded-lg border border-purple-500/30 bg-purple-500/5 text-[13px] text-text-secondary whitespace-pre-wrap max-h-48 overflow-y-auto">
                      {aiError ? <span className="text-red-400">{aiError}</span> : aiAnalysis}
                    </div>
                  )}
                </div>
              )}

              {consoleView === 'crash' && (
                <div className="flex-1 flex gap-3 min-h-0">
                  <div className="w-48 flex-shrink-0 overflow-y-auto flex flex-col gap-1">
                    {crashes.length === 0
                      ? <p className="text-[13px] text-text-muted px-1">No hay crash reports.</p>
                      : crashes.map(c => (
                        <button key={c.filename}
                          onClick={async () => {
                            setSelectedCrash(c.filename)
                            setAiAnalysis(null); setAiError('')
                            setCrashContent(await window.api.instances.readCrashReport(instance.id, c.filename))
                          }}
                          className={`text-left px-2 py-1.5 rounded-lg text-[13px] transition-colors ${selectedCrash === c.filename ? 'bg-accent/20 text-accent' : 'text-text-secondary hover:bg-bg-hover'}`}>
                          <p className="truncate">{c.filename}</p>
                          <p className="text-text-muted text-[13px]">{formatDate(c.date)}</p>
                        </button>
                      ))}
                  </div>
                  <div className="flex-1 flex flex-col gap-2 min-w-0">
                    {selectedCrash && (
                      <div className="flex items-center gap-2 flex-shrink-0 relative">
                        <button
                          onClick={() => handleAnalyzeClick(crashContent, 'crash')}
                          disabled={aiLoading}
                          className="flex items-center gap-1.5 px-2.5 py-1 text-[13px] rounded-lg border border-purple-500/40 text-purple-400 hover:bg-purple-500/10 disabled:opacity-50 transition-colors"
                        >
                          {aiLoading ? <svg className="animate-spin w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12a9 9 0 00-9-9"/></svg> : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>}
                          {aiLoading ? 'Analizando...' : 'Analizar con IA'}{!aiDefaultId && aiConfigs.length > 0 && <G n="chevronDown" className="ml-1" />}
                        </button>
                        <button onClick={() => talkToAi(crashContent, 'crash')} className="flex items-center gap-1.5 px-2.5 py-1 text-[13px] rounded-lg border border-accent/40 text-accent hover:bg-accent/10 transition-colors"><G n="chat" /> Hablarlo con la IA</button>
                        {showAIPicker === 'crash' && (
                          <div className="absolute top-8 left-0 z-20 bg-bg-secondary border border-border rounded-xl shadow-xl min-w-48 py-1 text-sm">
                            <p className="px-3 py-1 text-[11px] text-text-muted font-semibold uppercase tracking-wide">Elegir IA</p>
                            {aiConfigs.map(c => (
                              <button key={c.id} onClick={() => runAIAnalysis(crashContent, 'crash', c.id)}
                                className="w-full text-left px-3 py-2 hover:bg-bg-hover transition-colors">
                                <p className="text-text-primary text-[13px] font-medium">{c.label}</p>
                                <p className="text-text-muted text-[11px]">{c.provider} · {c.model}</p>
                              </button>
                            ))}
                          </div>
                        )}
                        <button onClick={() => window.api.clipboard.writeText(crashContent)}
                          className="ml-auto text-[13px] text-accent hover:text-accent/80">Copiar</button>
                      </div>
                    )}
                    {(aiAnalysis || aiError) && (
                      <div className="flex-shrink-0 p-3 rounded-lg border border-purple-500/30 bg-purple-500/5 text-[13px] text-text-secondary whitespace-pre-wrap max-h-40 overflow-y-auto">
                        {aiError ? <span className="text-red-400">{aiError}</span> : aiAnalysis}
                      </div>
                    )}
                    <div className="flex-1 overflow-y-auto bg-bg-primary border border-border rounded-lg p-3 font-mono text-[13px] text-red-300 leading-5 min-h-0">
                      {!selectedCrash
                        ? <p className="text-text-muted">Selecciona un crash report.</p>
                        : crashContent.split('\n').map((line, i) => <div key={i}>{line}</div>)}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── OPTIONS ── */}
          {tab === 'options' && (
            <div className="flex-1 flex flex-col min-h-0 p-4 gap-3">
              {isRunning && <GameLockedBanner />}
              <div className="flex-1 overflow-y-auto min-h-0">
                {loading ? <LoadSpinner /> : (
                  <OptionsEditor content={optionsContent} onChange={setOptionsContent} disabled={isRunning} displayHz={displayHz} />
                )}
              </div>
              <div className="flex justify-end flex-shrink-0 pt-1 border-t border-border/30">
                <button
                  onClick={async () => {
                    await window.api.instances.writeOptions(instance.id, optionsContent)
                    setOptionsSavedContent(optionsContent)
                    setOptionsSaved(true); setTimeout(() => setOptionsSaved(false), 2000)
                  }}
                  disabled={isRunning || optionsContent === optionsSavedContent}
                  className="px-4 py-1.5 bg-accent hover:bg-accent-hover disabled:opacity-40 text-white text-[13px] font-medium rounded-lg transition-colors">
                  {optionsSaved ? '¡Guardado!' : 'Guardar cambios'}
                </button>
              </div>
            </div>
          )}

        </div>
      </div>

      {/* Overlays */}
      {confirm && (
        <ConfirmDialog title={confirm.title} message={confirm.message}
          onConfirm={confirm.onConfirm} onCancel={() => setConfirm(null)} />
      )}
      {ctx && (
        <CtxMenu x={ctx.x} y={ctx.y} items={ctx.items} onClose={() => setCtx(null)} />
      )}
      {lightboxIdx !== null && sortedScreenshots.length > 0 && (
        <Lightbox
          screenshots={sortedScreenshots}
          index={lightboxIdx}
          onClose={() => setLightboxIdx(null)}
          onChange={setLightboxIdx}
          onDelete={s => deleteScreenshotItems([s.filename])}
        />
      )}
      {cleanupWorld && (
        <WorldCleanup worldDir={cleanupWorld.dir} worldName={cleanupWorld.name} backupDir={cleanupWorld.backupDir}
          onClose={() => setCleanupWorld(null)} onDone={() => { setBackupsLoaded(false) }} />
      )}
      {playersWorld && (
        <PlayersOverlay instanceId={instance.id} world={playersWorld} onClose={() => setPlayersWorld(null)}
          onOpenPlayer={async (rel, name) => { setPlayersWorld(null); await openWorldNbt([playersWorld, ...rel], name) }} />
      )}
      {datapacksWorld && (
        <WorldDatapacks instanceId={instance.id} minecraft={instance.minecraft} world={datapacksWorld} onClose={() => setDatapacksWorld(null)} />
      )}

      {aiOpen && <AiContextModal instance={instance} onClose={() => setAiOpen(false)} />}

      {depPrompt && (
        <div className="fixed inset-0 z-[250] bg-black/60 backdrop-blur-sm flex items-center justify-center p-6" onClick={() => setDepPrompt(null)}>
          <div className="w-[520px] max-h-[80vh] flex flex-col bg-bg-secondary border border-border rounded-2xl shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="p-5 border-b border-border">
              <p className="text-base font-bold text-text-primary">
                {depPrompt.mode === 'disable'
                  ? `${depPrompt.others.length} mod${depPrompt.others.length > 1 ? 's necesitan' : ' necesita'} «${depPrompt.mod.meta?.title || depPrompt.mod.meta?.name || displayName(depPrompt.mod.filename)}»`
                  : `«${depPrompt.mod.meta?.title || depPrompt.mod.meta?.name || displayName(depPrompt.mod.filename)}» necesita otros mods`}
              </p>
              <p className="text-sm text-text-muted mt-1">
                {depPrompt.mode === 'disable'
                  ? 'Si lo desactivas solo, estos no podrán cargar y el juego no arrancará.'
                  : 'Sin ellos el juego no arrancará.'}
              </p>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-1.5">
              {depPrompt.others.map(m => (
                <div key={m.filename} className="flex items-center gap-3 px-3 py-2 rounded-xl bg-bg-card border border-border">
                  {m.meta?.iconBase64 ? <img src={m.meta.iconBase64} alt="" className="w-8 h-8 rounded" /> : <div className="w-8 h-8 rounded bg-bg-hover" />}
                  <span className="flex-1 text-sm text-text-primary truncate">{m.meta?.title || m.meta?.name || displayName(m.filename)}</span>
                  <span className="text-[11px] text-text-muted">{depPrompt.mode === 'disable' ? 'activo' : 'desactivado'}</span>
                </div>
              ))}
              {depPrompt.missing.map(id => (
                <div key={id} className="flex items-center gap-3 px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/30">
                  <span className="w-8 h-8 rounded bg-red-500/20 flex items-center justify-center text-red-300">!</span>
                  <span className="flex-1 text-sm text-red-200 truncate">{id}</span>
                  <span className="text-[11px] text-red-300">no está instalado</span>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 p-4 border-t border-border">
              <button onClick={() => setDepPrompt(null)} className="px-4 py-2 rounded-xl border border-border text-sm text-text-secondary hover:text-text-primary">Cancelar</button>
              <button onClick={() => { const d = depPrompt; setDepPrompt(null); doToggleMod(d.mod.filename) }}
                className="px-4 py-2 rounded-xl border border-border text-sm text-text-secondary hover:text-text-primary">Solo este</button>
              {depPrompt.others.length > 0 && (
                <button onClick={() => { const d = depPrompt; setDepPrompt(null); doToggleModBulk([d.mod.filename, ...d.others.map(m => m.filename)]) }}
                  className="px-4 py-2 rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-semibold">
                  {depPrompt.mode === 'disable' ? `Desactivar los ${depPrompt.others.length + 1}` : `Activar los ${depPrompt.others.length + 1}`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {depInfo && (() => {
        const needs = requirementsOf(depInfo)
        const needed = dependentsOf(depInfo, false)
        const name = (m: ModFile) => m.meta?.title || m.meta?.name || displayName(m.filename)
        const Row = ({ m, label, tone }: { m: ModFile | null; label: string; tone: string }) => (
          <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-bg-card border border-border">
            {m?.meta?.iconBase64 ? <img src={m.meta.iconBase64} alt="" className="w-8 h-8 rounded" /> : <div className="w-8 h-8 rounded bg-bg-hover" />}
            <span className="flex-1 text-sm text-text-primary truncate">{label}</span>
            <span className={`text-[11px] ${tone}`}>{!m ? 'no instalado' : m.enabled ? 'activo' : 'desactivado'}</span>
          </div>
        )
        return (
          <div className="fixed inset-0 z-[250] bg-black/60 backdrop-blur-sm flex items-center justify-center p-6" onClick={() => setDepInfo(null)}>
            <div className="w-[560px] max-h-[80vh] flex flex-col bg-bg-secondary border border-border rounded-2xl shadow-2xl" onClick={e => e.stopPropagation()}>
              <div className="flex items-center gap-3 p-5 border-b border-border">
                {depInfo.meta?.iconBase64 ? <img src={depInfo.meta.iconBase64} alt="" className="w-11 h-11 rounded-lg" /> : <div className="w-11 h-11 rounded-lg bg-bg-hover" />}
                <div className="min-w-0 flex-1">
                  <p className="text-base font-bold text-text-primary truncate">{name(depInfo)}</p>
                  <p className="text-xs text-text-muted truncate">{depInfo.meta?.modIds?.join(', ') || displayName(depInfo.filename)}</p>
                </div>
                <button onClick={() => setDepInfo(null)} className="w-8 h-8 rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-hover"><G n="x" /></button>
              </div>
              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-text-muted mb-2">Necesita · {needs.length}</p>
                  {needs.length === 0 ? <p className="text-sm text-text-muted">Ningún otro mod</p> : (
                    <div className="space-y-1.5">{needs.map(r => <Row key={r.id} m={r.by} label={r.by ? name(r.by) : r.id} tone={!r.by ? 'text-red-300' : r.by.enabled ? 'text-green-300' : 'text-amber-300'} />)}</div>
                  )}
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-text-muted mb-2">Lo necesitan · {needed.length}</p>
                  {needed.length === 0 ? <p className="text-sm text-text-muted">Ningún mod depende de este: se puede desactivar sin romper nada</p> : (
                    <div className="space-y-1.5">{needed.map(m => <Row key={m.filename} m={m} label={name(m)} tone={m.enabled ? 'text-green-300' : 'text-text-muted'} />)}</div>
                  )}
                </div>
                {!depInfo.meta?.modIds?.length && <p className="text-xs text-amber-300">Este archivo no declara su id de mod, así que no se pueden saber sus dependencias.</p>}
              </div>
            </div>
          </div>
        )
      })()}

      {browser && (
        <ContentBrowser
          target={browserTarget(browser.kind)}
          initialDetail={browser.detail}
          initialSource={browser.detail?.source}
          initialTab={browser.tab}
          onClose={() => setBrowser(null)}
        />
      )}
      {unlinkConfirm && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[60]">
          <div className="bg-bg-secondary border border-border rounded-2xl p-6 w-[440px] shadow-2xl">
            <h2 className="text-base font-bold text-text-primary mb-2">¿Desvincular del modpack?</h2>
            <p className="text-sm text-text-muted mb-3">Esta instancia dejará de estar gestionada por el modpack. Esto significa:</p>
            <ul className="text-sm text-text-muted space-y-1 mb-5 list-disc list-inside">
              <li>Podrás añadir y eliminar mods libremente</li>
              <li>No recibirás actualizaciones automáticas del modpack</li>
              <li>Si hay una actualización, tendrás que reinstalar el modpack desde cero</li>
              <li>Los archivos actuales no se eliminarán</li>
            </ul>
            <div className="flex gap-3">
              <button onClick={() => setUnlinkConfirm(false)}
                className="flex-1 py-2 border border-border text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors">
                Cancelar
              </button>
              <button onClick={handleUnlink}
                className="flex-1 py-2 bg-red-500 hover:bg-red-400 text-white rounded-lg text-sm font-medium transition-colors">
                Desvincular
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function LoadSpinner() {
  return <div className="flex items-center justify-center py-12 text-text-muted text-sm">Cargando...</div>
}
function EmptyMsg({ msg }: { msg: string }) {
  return <div className="flex items-center justify-center py-12 text-text-muted text-sm">{msg}</div>
}



/** La lista de jugadores de un mundo de la instancia (necesita la ruta del mundo en disco). */
function PlayersOverlay({ instanceId, world, onClose, onOpenPlayer }: {
  instanceId: string; world: string; onClose: () => void
  /** Abrir el .dat del jugador: ruta dentro del mundo y su nombre */
  onOpenPlayer: (rel: string[], name?: string) => void
}) {
  const [worldDir, setWorldDir] = useState<string | null>(null)
  useEffect(() => { window.api.instances.savesPath(instanceId).then((s) => setWorldDir(localJoin(s, world))) }, [instanceId, world])
  if (!worldDir) return null
  return (
    <WorldPlayers worldDir={worldDir} worldName={world} onClose={onClose}
      onOpenPlayer={async (p) => {
        const layout = await window.api.world.layout(worldDir)
        onOpenPlayer([...layout.playerData.split('/'), `${p.uuid}.dat`], p.name)
      }} />
  )
}
