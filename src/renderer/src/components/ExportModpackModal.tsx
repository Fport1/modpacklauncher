import { useEffect, useRef, useState, useCallback } from 'react'
import { useStore } from '../store'
import type { Instance, OpDetail } from '../../../shared/types'
import FpackSaveModal from './FpackSaveModal'
import QRDisplay from './QRDisplay'
import ExportProtection, { EMPTY_PROTECTION, protectionProblem, toProtection, type ProtectionDraft } from './export/ExportProtection'
import { ExportContentPicker, ExportStartOptions, ExportStartPicker, presetFor, toGameOptions, NO_GROUPS, type ExportPlanData, type ExportStart, type StartOptions } from './export/ExportEasy'
import G from './ui/Glyph'
import type { PublishedModpack } from '../../../shared/types'
import { APP_VERSION } from '../../../shared/types'
import { installButtonHtml, installLink } from '../lib/installLink'
import { latestVersion, resolveNextVersion, suggestNext, formatModpackVersion, type VersionChannel } from '../../../shared/modpackVersion'

/** Lo que se eligió al exportar esta instancia la última vez (se guarda en el proceso principal). */
interface SavedExportConfig {
  name: string
  description: string
  repoName: string
  accessKey?: string
  mode: 'easy' | 'advanced'
  start: ExportStart
  chosen: string[]
  worlds: string[]
  startOpts: StartOptions
  protection: ProtectionDraft
  selected: string[]
  channel?: VersionChannel
  includeJava?: boolean
  forceUpdate?: boolean
  requireLauncher?: boolean
}

interface Props {
  instance: Instance
  onClose: () => void
}

interface DirEntry {
  name: string
  relativePath: string
  isDir: boolean
  size?: number
}

function formatSize(bytes?: number): string {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** «120 MB de 507.8 MB · 4.2 MB/s · quedan 1 min 32 s» */
function transferText(d: OpDetail): string {
  const s = d.eta ?? 0
  return [
    `${formatSize(d.bytes) || '0 MB'} de ${formatSize(d.totalBytes)}`,
    d.speed ? `${formatSize(d.speed)}/s` : '',
    d.eta ? `quedan ${s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`}` : '',
  ].filter(Boolean).join(' · ')
}

function FileIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-text-muted flex-shrink-0">
      <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/>
    </svg>
  )
}
function FolderIcon({ open }: { open?: boolean }) {
  return open ? (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" className="text-accent/80 flex-shrink-0">
      <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
    </svg>
  ) : (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-accent/70 flex-shrink-0">
      <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
    </svg>
  )
}

/* ─── Checkbox component (supports indeterminate) ────────────── */
function Checkbox({ checked, indeterminate, onChange, disabled }: {
  checked: boolean
  indeterminate?: boolean
  onChange: () => void
  disabled?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = !checked && !!indeterminate
  }, [checked, indeterminate])
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      disabled={disabled}
      className="w-3.5 h-3.5 accent-accent flex-shrink-0 cursor-pointer"
    />
  )
}

/* ─── Tree node ─────────────────────────────────────────────── */
function TreeNode({
  entry,
  depth,
  selected,
  onToggle,
  childrenMap,
  loadingSet,
  expandedSet,
  onExpand,
  disabled
}: {
  entry: DirEntry
  depth: number
  selected: Set<string>
  onToggle: (path: string, isDir: boolean) => void
  childrenMap: Map<string, DirEntry[]>
  loadingSet: Set<string>
  expandedSet: Set<string>
  onExpand: (path: string) => void
  disabled: boolean
}) {
  const isExpanded = expandedSet.has(entry.relativePath)
  const isLoading = loadingSet.has(entry.relativePath)
  const children = childrenMap.get(entry.relativePath)

  // A file/folder is "checked" if it's directly in selected, OR if a parent dir is in selected
  function isChecked(p: string): boolean {
    if (selected.has(p)) return true
    const parts = p.split('/')
    for (let i = 1; i < parts.length; i++) {
      if (selected.has(parts.slice(0, i).join('/'))) return true
    }
    return false
  }

  const checked = isChecked(entry.relativePath)

  // Indeterminate: dir is not selected, but some children are
  const indeterminate = entry.isDir && !checked && !!children && children.some(c => isChecked(c.relativePath))

  const indent = depth * 16

  return (
    <>
      <div
        className={`flex items-center gap-2 px-3 py-1.5 hover:bg-bg-hover transition-colors ${checked ? 'bg-accent/5' : ''}`}
        style={{ paddingLeft: `${12 + indent}px` }}
      >
        {/* Left: checkbox */}
        <Checkbox
          checked={checked}
          indeterminate={indeterminate}
          onChange={() => onToggle(entry.relativePath, entry.isDir)}
          disabled={disabled}
        />

        {/* Icon + name */}
        <div className="flex items-center gap-1.5 flex-1 min-w-0">
          {entry.isDir ? <FolderIcon open={isExpanded} /> : <FileIcon />}
          <span className={`text-xs truncate ${checked ? 'text-text-primary' : 'text-text-secondary'}`}>
            {entry.name}
          </span>
          {entry.size !== undefined && (
            <span className="text-[10px] text-text-muted flex-shrink-0">{formatSize(entry.size)}</span>
          )}
        </div>

        {/* Right: expand button (dirs only) */}
        {entry.isDir && (
          <button
            onClick={() => onExpand(entry.relativePath)}
            disabled={disabled}
            title={isExpanded ? 'Colapsar' : 'Ver contenido'}
            className="w-5 h-5 flex items-center justify-center rounded text-text-muted hover:text-text-primary hover:bg-bg-card flex-shrink-0 transition-colors disabled:opacity-40"
          >
            {isLoading ? (
              <svg className="animate-spin w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12a9 9 0 00-9-9"/></svg>
            ) : (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                className={`transition-transform ${isExpanded ? 'rotate-90' : ''}`}>
                <polyline points="9 18 15 12 9 6"/>
              </svg>
            )}
          </button>
        )}
      </div>

      {/* Children */}
      {isExpanded && children && children.map(child => (
        <TreeNode
          key={child.relativePath}
          entry={child}
          depth={depth + 1}
          selected={selected}
          onToggle={onToggle}
          childrenMap={childrenMap}
          loadingSet={loadingSet}
          expandedSet={expandedSet}
          onExpand={onExpand}
          disabled={disabled}
        />
      ))}
    </>
  )
}

/* ─── Main modal ─────────────────────────────────────────────── */
export default function ExportModpackModal({ instance, onClose }: Props) {
  const settings = useStore(s => s.settings)
  const minimized = useStore(s => !!s.exportSession?.minimized)
  const waiting = useStore(s => s.exportSession?.waiting)
  const patchExport = useStore(s => s.patchExport)

  // Metadata form
  const [name, setName] = useState(instance.name)
  const [version, setVersion] = useState('1.0.0')
  const [description, setDescription] = useState(instance.description ?? '')
  const [changelog, setChangelog] = useState('')
  const [repoName, setRepoName] = useState(
    instance.name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')
  )

  // Directory tree state
  const [rootEntries, setRootEntries] = useState<DirEntry[]>([])
  const [childrenMap, setChildrenMap] = useState<Map<string, DirEntry[]>>(new Map())
  const [loadingSet, setLoadingSet] = useState<Set<string>>(new Set())
  const [expandedSet, setExpandedSet] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [loadingRoot, setLoadingRoot] = useState(true)

  // Modo fácil: preguntas en vez del árbol de carpetas
  const [mode, setMode] = useState<'easy' | 'advanced'>('easy')
  const [plan, setPlan] = useState<ExportPlanData | null>(null)
  const [start, setStart] = useState<ExportStart>('fresh')
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [worlds, setWorlds] = useState<Set<string>>(new Set())
  const [startOpts, setStartOpts] = useState<StartOptions>({ controls: 'default', groups: { ...NO_GROUPS }, activePacks: false, serverList: false })
  const [protection, setProtection] = useState<ProtectionDraft>(EMPTY_PROTECTION)
  const [includeJava, setIncludeJava] = useState(true)
  const [forceUpdate, setForceUpdate] = useState(false)
  const [requireLauncher, setRequireLauncher] = useState(false)

  // Versiones (alpha → beta → release, nunca hacia atrás) y lo recordado de la última vez
  const [channel, setChannel] = useState<VersionChannel>('release')
  const [history, setHistory] = useState<string[]>([])
  const [versionTouched, setVersionTouched] = useState(false)
  const [configLoaded, setConfigLoaded] = useState(false)
  const [remembered, setRemembered] = useState(false)

  // Export state
  const [accessKey, setAccessKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [progress, setProgress] = useState<{ message: string; current: number; total: number; detail?: OpDetail } | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [resultUrl, setResultUrl] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [fpackSavePath, setFpackSavePath] = useState<string | null>(null)
  const unsubRef = useRef<(() => void) | null>(null)

  const [ghConnected, setGhConnected] = useState(false)
  useEffect(() => { window.api.github.status().then(s => setGhConnected(s.connected)).catch(() => {}) }, [])
  const hasToken = !!settings.githubToken || ghConnected
  const isExporting = !!progress
  const step = progress ? Math.floor(progress.current) : 0
  const pct = progress ? Math.min(100, Math.round((progress.current / 7) * 100)) : 0

  useEffect(() => { patchExport({ busy: isExporting }) }, [isExporting])

  // La tarjeta de abajo a la derecha de esta exportación
  const opOf = (): string | undefined => [...useStore.getState().operations.values()].filter(o => o.type === 'export-modpack').pop()?.id

  // Al ver el resultado aquí, su tarjeta ya no hace falta
  useEffect(() => {
    if (minimized || isExporting || (!resultUrl && !error)) return
    const id = opOf()
    if (id) useStore.getState().removeOperation(id)
  }, [minimized, isExporting, resultUrl, error])

  function cancelExport(): void {
    setCancelling(true)
    window.api.cancel(opOf()).catch(() => setCancelling(false))
  }

  const EXPORT_STEPS = [
    'Leyendo archivos',
    'Empaquetando ZIP',
    'Conectando con GitHub',
    'Preparando repositorio',
    'Creando versión',
    'Subiendo archivos',
    'Publicando manifiesto',
  ]

  useEffect(() => {
    window.api.instances.listGameDir(instance.id).then(entries => {
      setRootEntries(entries)
      setLoadingRoot(false)
    }).catch(() => setLoadingRoot(false))
    Promise.all([
      window.api.modpacks.exportPlan(instance.id).catch(() => null),
      window.api.modpacks.exportConfigGet(instance.id).catch(() => null) as Promise<SavedExportConfig | null>,
      window.api.modpacks.getPublished().catch(() => []) as Promise<PublishedModpack[]>,
    ]).then(([p, saved, published]) => {
      if (p) {
        setPlan(p)
        setChosen(new Set(p.categories.filter(c => c.group === 'content').map(c => c.path)))
        setStartOpts(presetFor('fresh', p))
      } else setMode('advanced')
      // Lo mismo que la última vez que se exportó esta instancia
      if (saved) {
        setName(saved.name); setDescription(saved.description); setRepoName(saved.repoName)
        setAccessKey(saved.accessKey ?? ''); setMode(p ? saved.mode : 'advanced'); setStart(saved.start)
        // Solo lo que sigue existiendo (una carpeta o un mundo pueden haberse borrado)
        const cats = new Set(p?.categories.map(c => c.path) ?? [])
        const ws = new Set(p?.worlds.map(w => w.path) ?? [])
        setChosen(new Set(saved.chosen.filter(c => cats.has(c))))
        setWorlds(new Set(saved.worlds.filter(w => ws.has(w))))
        setStartOpts(saved.startOpts)
        setProtection(saved.protection)
        setSelected(new Set(saved.selected))
        setChannel(saved.channel ?? 'release')
        setIncludeJava(saved.includeJava ?? true)
        setForceUpdate(saved.forceUpdate ?? false)
        setRequireLauncher(saved.requireLauncher ?? false)
        setRemembered(true)
      } else {
        // Sin configuración guardada pero ya publicada antes (versiones anteriores del launcher)
        const prev = published.find(x => x.instanceId === instance.id)
        if (prev) {
          setName(prev.name)
          setAccessKey(prev.accessKey ?? '')
          const repo = prev.url.match(/raw\.githubusercontent\.com\/[^/]+\/([^/]+)\//i)?.[1]
          if (repo) setRepoName(repo)
        }
      }
      setConfigLoaded(true)
    })
    return () => { unsubRef.current?.() }
  }, [instance.id])

  // Versiones ya publicadas de este modpack (aquí y en su repositorio de GitHub)
  useEffect(() => {
    if (!configLoaded || !repoName.trim()) return
    let cancel = false
    const t = setTimeout(() => {
      window.api.modpacks.exportHistory(instance.id, repoName.trim()).then(h => {
        if (cancel) return
        setHistory(h)
        // Propuesta de números solo si no se han tocado a mano
        if (!versionTouched) setVersion(suggestNext(h, channel))
      }).catch(() => {})
    }, 400)
    return () => { cancel = true; clearTimeout(t) }
  }, [configLoaded, repoName, instance.id])

  function pickChannel(c: VersionChannel): void {
    setChannel(c)
    if (!versionTouched) setVersion(suggestNext(history, c))
  }

  const resolved = resolveNextVersion(history, version, channel)
  const finalVersion = 'version' in resolved ? resolved.version : null
  const lastPublished = latestVersion(history)

  function pickStart(s: ExportStart): void {
    setStart(s)
    setStartOpts(presetFor(s, plan))
    setWorlds(s === 'world' && plan?.worlds[0] ? new Set([plan.worlds[0].path]) : new Set())
  }

  const handleExpand = useCallback(async (dirPath: string) => {
    // Toggle collapse
    if (expandedSet.has(dirPath)) {
      setExpandedSet(prev => { const s = new Set(prev); s.delete(dirPath); return s })
      return
    }

    // Load children if not cached
    if (!childrenMap.has(dirPath)) {
      setLoadingSet(prev => new Set(prev).add(dirPath))
      try {
        const children = await window.api.instances.listGameDir(instance.id, dirPath)
        setChildrenMap(prev => new Map(prev).set(dirPath, children))
      } catch { /* ignore */ } finally {
        setLoadingSet(prev => { const s = new Set(prev); s.delete(dirPath); return s })
      }
    }

    setExpandedSet(prev => new Set(prev).add(dirPath))
  }, [expandedSet, childrenMap, instance.id])

  const handleToggle = useCallback((p: string, isDir: boolean) => {
    setSelected(prev => {
      const next = new Set(prev)
      // Check if already "covered" by a parent dir
      const parts = p.split('/')
      let coveredByParent = false
      for (let i = 1; i < parts.length; i++) {
        const parent = parts.slice(0, i).join('/')
        if (next.has(parent)) { coveredByParent = true; break }
      }

      if (coveredByParent) {
        // Need to "expand" the parent selection to exclude this item
        // Find the nearest parent in selected
        for (let i = parts.length - 1; i >= 1; i--) {
          const parent = parts.slice(0, i).join('/')
          if (next.has(parent)) {
            next.delete(parent)
            // Add all siblings of each part of path (except current)
            const siblings = childrenMap.get(parent) ?? []
            for (const sibling of siblings) {
              if (sibling.relativePath !== p) next.add(sibling.relativePath)
            }
            break
          }
        }
        return next
      }

      if (next.has(p)) {
        // Deselect — remove this and all its children
        for (const key of [...next]) {
          if (key === p || key.startsWith(p + '/')) next.delete(key)
        }
      } else {
        // Select — add this, remove any children that were individually selected
        for (const key of [...next]) {
          if (key.startsWith(p + '/')) next.delete(key)
        }
        next.add(p)
      }
      return next
    })
  }, [childrenMap])

  function selectAll() {
    setSelected(new Set(rootEntries.map(e => e.relativePath)))
  }
  function selectNone() {
    setSelected(new Set())
  }

  async function handleExport() {
    if (!hasToken) { setError('Conecta tu cuenta de GitHub en Ajustes › Cuentas primero.'); return }
    if (!name.trim() || !version.trim() || !repoName.trim()) { setError('Rellena todos los campos obligatorios.'); return }
    if (!finalVersion) { setError('error' in resolved ? resolved.error : 'Versión no válida'); return }
    const paths = mode === 'easy' ? [...chosen, ...worlds] : [...selected]
    if (paths.length === 0) { setError('Elige al menos qué incluir.'); return }
    const protProblem = protectionProblem(protection)
    if (protProblem) { setError(protProblem); return }

    setError('')
    setResultUrl('')
    setProgress({ message: 'Iniciando...', current: 0, total: 1 })

    unsubRef.current?.()
    unsubRef.current = window.api.modpacks.onExportProgress(setProgress)

    try {
      const url = await window.api.modpacks.export({
        instanceId: instance.id,
        name: name.trim(),
        version: finalVersion,
        description: description.trim(),
        changelog: changelog.trim(),
        repoName: repoName.trim(),
        githubToken: settings.githubToken || '',
        minecraft: instance.minecraft,
        modloader: instance.modloader,
        modloaderVersion: instance.modloaderVersion,
        selectedPaths: paths,
        accessKey: accessKey.trim() || undefined,
        gameOptions: toGameOptions(startOpts),
        protection: toProtection(protection),
        serverList: startOpts.serverList,
        includeJava,
        forceUpdate,
        requireLauncher
      })
      setResultUrl(url)
      setProgress(null)
      setHistory(h => [...h, finalVersion])
      // La próxima vez se abre con lo mismo
      const config: SavedExportConfig = {
        name: name.trim(), description: description.trim(), repoName: repoName.trim(),
        accessKey: accessKey.trim() || undefined, mode, start,
        chosen: [...chosen], worlds: [...worlds], startOpts, protection, selected: [...selected], channel, includeJava, forceUpdate, requireLauncher,
      }
      window.api.modpacks.exportConfigSave(instance.id, config).catch(() => {})
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'Error al exportar'
      const cancelled = msg.includes('EXPORT_CANCELLED')
      if (cancelled && useStore.getState().exportSession?.minimized) {
        // Cancelada desde la tarjeta: no hay nada que enseñar
        const id = opOf()
        if (id) useStore.getState().removeOperation(id)
        onClose()
        return
      }
      setError(cancelled ? 'Exportación cancelada.' : msg)
      setProgress(null)
    } finally {
      setCancelling(false)
      unsubRef.current?.()
    }
  }

  async function copyUrl() {
    await window.api.clipboard.writeText(resultUrl)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const selectedCount = mode === 'easy' ? chosen.size + worlds.size : selected.size

  return (
    <>
    <div className={`fixed inset-0 bg-black/70 backdrop-blur-sm items-center justify-center z-50 px-4 pt-14 pb-4 ${minimized ? 'hidden' : 'flex'}`}>
      <div className="bg-bg-secondary border border-border rounded-2xl w-[720px] max-w-full max-h-full flex flex-col shadow-2xl">

        {/* Header */}
        <div className="flex items-center justify-between p-5 pb-4 flex-shrink-0">
          <div>
            <h2 className="text-lg font-bold text-text-primary">Exportar Modpack</h2>
            <p className="text-xs text-text-muted mt-0.5">{instance.name} · MC {instance.minecraft}</p>
          </div>
          <button onClick={() => isExporting ? patchExport({ minimized: true }) : onClose()} title={isExporting ? 'Seguir en segundo plano' : 'Cerrar'}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-hover transition-colors">
            <G n={isExporting ? 'minus' : 'x'} size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto min-h-0 px-5 pb-5 space-y-4">

          {isExporting && waiting && (
            <p className="flex items-center gap-2 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2 text-xs text-amber-200">
              <G n="hourglass" />
              <span>{`Se exporta un modpack cada vez: cuando termine este podrás exportar «${waiting}».`}</span>
            </p>
          )}

          {remembered && !resultUrl && !isExporting && (
            <div className="flex items-center gap-2 bg-accent/10 border border-accent/30 rounded-xl px-3 py-2 text-xs text-text-secondary">
              <G n="check" className="text-accent" />
              Con lo mismo que la última vez que exportaste esta instancia. Solo cambia la versión y el changelog.
            </div>
          )}

          {/* No token warning */}
          {!hasToken && (
            <div className="flex items-start gap-2 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-amber-400 flex-shrink-0 mt-0.5">
                <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/>
                <line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
              </svg>
              <p className="text-xs text-amber-300">
                Para publicar, conecta tu cuenta de GitHub en <span className="font-semibold">Ajustes › Cuentas</span>.
              </p>
            </div>
          )}

          {/* Result */}
          {resultUrl && (
            <div className="bg-green-500/10 border border-green-500/30 rounded-xl p-4 space-y-3">
              <p className="text-xs font-semibold text-green-400">¡Modpack publicado!</p>
              <div className="flex gap-2">
                <input readOnly value={resultUrl} className="flex-1 bg-bg-primary border border-border rounded-lg px-3 py-2 text-xs text-text-primary font-mono focus:outline-none" />
                <button onClick={copyUrl} className="px-3 py-2 bg-accent hover:bg-accent-hover text-white text-xs rounded-lg transition-colors whitespace-nowrap">
                  {copied ? '¡Copiado!' : 'Copiar'}
                </button>
              </div>

              {/* QR code */}
              <div className="flex justify-center py-2">
                <QRDisplay
                  url={resultUrl}
                  filename={`qr-${instance.name.toLowerCase().replace(/\s+/g, '-')}.png`}
                  size={160}
                />
              </div>

              <InstallLinkBox url={resultUrl} name={name.trim() || instance.name} />

              <div className="bg-bg-card rounded-lg p-3 text-xs text-text-muted space-y-1.5">
                <p className="text-text-secondary font-medium">¿Cómo instalar este modpack?</p>
                <p>1. Comparte el enlace o el QR con tus jugadores.</p>
                <p>2. En el launcher, ve a <span className="text-text-primary font-medium">Modpacks <G n="chevronRight" /> Añadir Modpack <G n="chevronRight" /> QR</span> o pega la URL.</p>
                <p>3. También puedes compartir el archivo .fpack directamente.</p>
              </div>
              <button
                onClick={() => window.api.fpack.choosePath(instance.id).then(p => { if (p) setFpackSavePath(p) })}
                className="w-full flex items-center justify-center gap-2 py-2 border border-accent/40 text-accent hover:bg-accent/10 rounded-lg text-xs font-medium transition-colors"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/>
                  <line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/>
                </svg>
                Guardar también como .fpack
              </button>
            </div>
          )}

          {/* Progress */}
          {isExporting && (
            <div className="space-y-3">
              {/* Step list */}
              <div className="bg-bg-primary border border-border rounded-xl overflow-hidden">
                {EXPORT_STEPS.map((label, i) => {
                  const stepIndex = i // step i maps to progress.current === i (active) or < i (pending) or > i (done)
                  const isDone = step > stepIndex
                  const isActive = step === stepIndex
                  return (
                    <div key={i} className={`flex items-center gap-3 px-4 py-2.5 ${i < EXPORT_STEPS.length - 1 ? 'border-b border-border/40' : ''} ${isActive ? 'bg-accent/5' : ''}`}>
                      {/* Status icon */}
                      <div className="w-5 h-5 flex-shrink-0 flex items-center justify-center">
                        {isDone ? (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-green-400">
                            <polyline points="20 6 9 17 4 12"/>
                          </svg>
                        ) : isActive ? (
                          <svg className="animate-spin w-4 h-4 text-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M21 12a9 9 0 00-9-9"/>
                          </svg>
                        ) : (
                          <div className="w-3 h-3 rounded-full border border-border" />
                        )}
                      </div>
                      {/* Label */}
                      <div className="flex-1 min-w-0">
                        <span className={`text-xs ${isDone ? 'text-text-muted line-through' : isActive ? 'text-text-primary font-medium' : 'text-text-muted'}`}>
                          {label}
                        </span>
                        {isActive && progress.message && (
                          <p className="text-[10px] text-accent truncate mt-0.5">{progress.message}</p>
                        )}
                        {isActive && progress.detail?.bytes != null && !!progress.detail.totalBytes && (
                          <div className="mt-1.5 mr-3">
                            <div className="h-1 bg-bg-hover rounded-full overflow-hidden">
                              <div className="h-full bg-accent rounded-full transition-all duration-500" style={{ width: `${(progress.detail.bytes / progress.detail.totalBytes) * 100}%` }} />
                            </div>
                            <p className="text-[10px] text-text-muted mt-1 tabular-nums">{transferText(progress.detail)}</p>
                          </div>
                        )}
                      </div>
                      {/* Step number */}
                      <span className="text-[10px] text-text-muted flex-shrink-0">{i + 1}/{EXPORT_STEPS.length}</span>
                    </div>
                  )
                })}
              </div>
              {/* Overall bar */}
              <div className="flex items-center gap-3">
                <div className="flex-1 h-1.5 bg-bg-hover rounded-full overflow-hidden">
                  <div className="h-full bg-accent rounded-full transition-all duration-500"
                    style={{ width: `${pct}%` }} />
                </div>
                <span className="text-[11px] text-text-muted flex-shrink-0 w-8 text-right">
                  {pct}%
                </span>
              </div>
            </div>
          )}

          {!isExporting && !resultUrl && (
            <>
              {/* Modo fácil / avanzado */}
              <div className="flex items-center gap-1 p-1 rounded-xl bg-bg-primary border border-border w-fit">
                {([['easy', 'Fácil'], ['advanced', 'Avanzado (elegir archivos)']] as const).map(([k, l]) => (
                  <button key={k} onClick={() => setMode(k)} disabled={k === 'easy' && !plan}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-40 ${mode === k ? 'bg-accent text-white' : 'text-text-secondary hover:text-text-primary'}`}>{l}</button>
                ))}
              </div>

              {mode === 'easy' && plan && (
                <>
                  <section className="space-y-2">
                    <p className="text-xs font-semibold text-text-primary">1. ¿Cómo empiezan quienes lo instalen?</p>
                    <ExportStartPicker value={start} onChange={pickStart} />
                  </section>
                  <section className="space-y-2">
                    <p className="text-xs font-semibold text-text-primary">2. Qué incluye</p>
                    <ExportContentPicker plan={plan} chosen={chosen} onChange={setChosen} worlds={worlds} onWorlds={setWorlds} showWorlds={start === 'world'} />
                  </section>
                  <section className="space-y-2">
                    <p className="text-xs font-semibold text-text-primary">3. Controles y ajustes</p>
                    <ExportStartOptions plan={plan} value={startOpts} onChange={setStartOpts} />
                    <JavaOption instance={instance} value={includeJava} onChange={setIncludeJava} />
                    <UpdateRules forceUpdate={forceUpdate} onForceUpdate={setForceUpdate} requireLauncher={requireLauncher} onRequireLauncher={setRequireLauncher} />
                  </section>
                  <section className="space-y-2">
                    <p className="text-xs font-semibold text-text-primary">4. Protección <span className="font-normal text-text-muted">(opcional)</span></p>
                    <ExportProtection value={protection} onChange={setProtection} />
                  </section>
                  <p className="text-xs font-semibold text-text-primary pt-1">5. Datos del modpack</p>
                </>
              )}

              {/* Metadata fields */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-text-muted mb-1">Nombre *</label>
                  <input value={name} onChange={e => setName(e.target.value)}
                    className="w-full bg-bg-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent" />
                </div>
                <div>
                  <label className="block text-xs text-text-muted mb-1">Versión *</label>
                  <input value={version} onChange={e => { setVersion(e.target.value); setVersionTouched(true) }} placeholder="1.0.0"
                    className={`w-full bg-bg-primary border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none ${finalVersion ? 'border-border focus:border-accent' : 'border-red-500/60'}`} />
                </div>
              </div>

              {/* Canal y versión final: nunca igual ni anterior a la última publicada */}
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-text-muted">Tipo</span>
                  {(['alpha', 'beta', 'release'] as const).map(c => (
                    <button key={c} type="button" onClick={() => pickChannel(c)} disabled={isExporting}
                      className={`px-3 py-1 rounded-lg text-xs font-medium border transition-colors ${channel === c
                        ? c === 'alpha' ? 'bg-orange-500/15 border-orange-500/50 text-orange-300'
                          : c === 'beta' ? 'bg-sky-500/15 border-sky-500/50 text-sky-300'
                            : 'bg-accent/15 border-accent/50 text-accent'
                        : 'border-border text-text-secondary hover:text-text-primary'}`}>
                      {c === 'alpha' ? 'Alpha' : c === 'beta' ? 'Beta' : 'Release'}
                    </button>
                  ))}
                  {finalVersion && <span className="ml-auto text-xs text-text-secondary">Se publicará como <b className="text-text-primary">v{finalVersion}</b></span>}
                </div>
                <p className={`text-[11px] mt-1.5 ${finalVersion ? 'text-text-muted' : 'text-red-400'}`}>
                  {!finalVersion && 'error' in resolved ? resolved.error
                    : lastPublished ? `Última publicada: v${formatModpackVersion(lastPublished)}. Se avanza alpha → beta → release, sin volver atrás.`
                      : 'Primera versión de este modpack.'}
                  {channel !== 'release' && finalVersion && ' Las alpha y beta salen como versión de prueba en GitHub.'}
                </p>
              </div>

              <div>
                <label className="block text-xs text-text-muted mb-1">Nombre del repositorio GitHub *</label>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-text-muted whitespace-nowrap">github.com/tu-usuario/</span>
                  <input value={repoName}
                    onChange={e => setRepoName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                    className="flex-1 bg-bg-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent" />
                </div>
              </div>

              <div>
                <label className="block text-xs text-text-muted mb-1">Descripción</label>
                <input value={description} onChange={e => setDescription(e.target.value)}
                  className="w-full bg-bg-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent" />
              </div>

              <div>
                <label className="block text-xs text-text-muted mb-1">Changelog</label>
                <textarea value={changelog} onChange={e => setChangelog(e.target.value)} rows={2}
                  className="w-full bg-bg-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent resize-none" />
              </div>

              <div>
                <label className="block text-xs text-text-muted mb-1">
                  Clave de acceso <span className="text-text-muted/60">(opcional)</span>
                </label>
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={accessKey}
                    onChange={e => setAccessKey(e.target.value)}
                    placeholder="Deja vacío para modpack público"
                    className="w-full bg-bg-primary border border-border rounded-lg px-3 py-2 pr-9 text-sm text-text-primary focus:outline-none focus:border-accent"
                  />
                  <button type="button" onClick={() => setShowKey(v => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary transition-colors">
                    {showKey
                      ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                      : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                    }
                  </button>
                </div>
                {accessKey && (
                  <p className="text-[11px] text-amber-400 mt-1">
                    <G n="lock" /> Este modpack requerirá la clave para instalarse. Compártela de forma privada.
                  </p>
                )}
              </div>

              {/* File picker (modo avanzado) */}
              {mode === 'advanced' && <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-medium text-text-secondary">Archivos a incluir</label>
                    {selectedCount > 0 && (
                      <span className="text-[10px] bg-accent/15 text-accent px-1.5 py-0.5 rounded-full">
                        {selectedCount} seleccionado{selectedCount !== 1 ? 's' : ''}
                      </span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={selectAll} className="text-[11px] text-text-muted hover:text-accent transition-colors">Todo</button>
                    <span className="text-border text-xs">·</span>
                    <button onClick={selectNone} className="text-[11px] text-text-muted hover:text-accent transition-colors">Nada</button>
                  </div>
                </div>

                <div className="bg-bg-primary border border-border rounded-xl overflow-hidden">
                  {/* Column headers */}
                  <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border/50 bg-bg-hover/50">
                    <div className="w-3.5" />
                    <span className="text-[10px] text-text-muted flex-1">Nombre</span>
                    <span className="text-[10px] text-text-muted w-5 text-center"><G n="play" /></span>
                  </div>

                  <div className="max-h-56 overflow-y-auto">
                    {loadingRoot ? (
                      <div className="flex items-center gap-2 p-4 text-xs text-text-muted">
                        <svg className="animate-spin w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12a9 9 0 00-9-9"/></svg>
                        Leyendo directorio...
                      </div>
                    ) : rootEntries.length === 0 ? (
                      <p className="p-4 text-xs text-text-muted">Directorio vacío.</p>
                    ) : (
                      rootEntries.map(entry => (
                        <TreeNode
                          key={entry.relativePath}
                          entry={entry}
                          depth={0}
                          selected={selected}
                          onToggle={handleToggle}
                          childrenMap={childrenMap}
                          loadingSet={loadingSet}
                          expandedSet={expandedSet}
                          onExpand={handleExpand}
                          disabled={false}
                        />
                      ))
                    )}
                  </div>
                </div>

                <p className="text-[11px] text-text-muted mt-1.5">
                  <span className="font-medium"><G n="square" /> izquierdo</span> = incluir carpeta/archivo completo ·{' '}
                  <span className="font-medium"><G n="play" /> derecho</span> = expandir y seleccionar archivos individuales
                </p>
                <p className="text-[11px] text-text-muted mt-1">
                  <span className="font-medium">options.txt</span> y <span className="font-medium">servers.dat</span> no se copian tal cual: se usan las opciones de abajo como valores iniciales.
                </p>
              </div>}

              {mode === 'advanced' && (
                <section className="space-y-2">
                  <p className="text-xs font-semibold text-text-primary">Controles y ajustes</p>
                  <ExportStartOptions plan={plan} value={startOpts} onChange={setStartOpts} />
                    <JavaOption instance={instance} value={includeJava} onChange={setIncludeJava} />
                    <UpdateRules forceUpdate={forceUpdate} onForceUpdate={setForceUpdate} requireLauncher={requireLauncher} onRequireLauncher={setRequireLauncher} />
                </section>
              )}
              {mode === 'advanced' && (
                <section className="space-y-2">
                  <p className="text-xs font-semibold text-text-primary">Protección <span className="font-normal text-text-muted">(opcional)</span></p>
                  <ExportProtection value={protection} onChange={setProtection} />
                </section>
              )}
            </>
          )}

          {error && <p className="text-sm text-red-400">{error}</p>}
        </div>

        {/* Footer */}
        {isExporting && (
          <div className="flex gap-3 p-5 pt-3 border-t border-border/30 flex-shrink-0">
            <button onClick={cancelExport} disabled={cancelling}
              className="flex-1 py-2 border border-border text-text-secondary hover:text-red-400 hover:border-red-500/40 disabled:opacity-50 rounded-lg text-sm transition-colors">
              {cancelling ? 'Cancelando...' : 'Cancelar exportación'}
            </button>
            <button onClick={() => patchExport({ minimized: true })}
              className="flex-1 py-2 bg-accent hover:bg-accent-hover text-white rounded-lg text-sm font-medium transition-colors">
              Seguir en segundo plano
            </button>
          </div>
        )}
        {!isExporting && (
          <div className="flex gap-3 p-5 pt-3 border-t border-border/30 flex-shrink-0">
            <button onClick={onClose}
              className="flex-1 py-2 border border-border text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors">
              {resultUrl ? 'Cerrar' : 'Cancelar'}
            </button>
            {!resultUrl && (
              <button onClick={handleExport} disabled={!hasToken || selectedCount === 0}
                className="flex-1 flex items-center justify-center gap-2 py-2 bg-accent hover:bg-accent-hover disabled:bg-accent/40 text-white rounded-lg text-sm font-medium transition-colors">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/>
                  <path d="M20.39 18.39A5 5 0 0018 9h-1.26A8 8 0 103 16.3"/>
                </svg>
                Publicar en GitHub
              </button>
            )}
          </div>
        )}
      </div>
    </div>

    {fpackSavePath && (
      <FpackSaveModal
        instance={instance}
        outputPath={fpackSavePath}
        modpackUrl={resultUrl || undefined}
        accessKey={accessKey.trim() || undefined}
        onClose={() => setFpackSavePath(null)}
      />
    )}
    </>
  )
}

/** RAM y argumentos JVM de la instancia: llegan al jugador sin pisar lo que él cambie */
function JavaOption({ instance, value, onChange }: { instance: Instance; value: boolean; onChange: (v: boolean) => void }): JSX.Element {
  const gb = (mb: number): string => mb >= 1024 ? `${+(mb / 1024).toFixed(1)} GB` : `${mb} MB`
  const args = (instance.jvmArgs ?? '').trim()
  const summary = [
    `RAM ${gb(instance.minMemory ?? 512)} – ${gb(instance.maxMemory ?? 4096)}`,
    args ? `argumentos: ${args.replace(/\s+/g, ' ')}` : 'sin argumentos extra',
  ].join(' · ')
  return (
    <label className="flex items-start gap-2 px-3 py-2 rounded-lg border border-border bg-bg-tertiary/40 cursor-pointer">
      <input type="checkbox" className="mt-0.5" checked={value} onChange={(e) => onChange(e.target.checked)} />
      <span className="min-w-0">
        <span className="block text-xs text-text-primary">Incluir RAM y argumentos JVM</span>
        <span className="block text-[11px] text-text-muted truncate" title={summary}>{summary}</span>
        <span className="block text-[11px] text-text-muted">Si el jugador ya los cambió, se respetan los suyos. Si pide más de la mitad de la RAM de su equipo, se baja y se le avisa.</span>
      </span>
    </label>
  )
}

/** Cómo se actualizan quienes lo tengan: actualización obligatoria y launcher mínimo */
function UpdateRules({ forceUpdate, onForceUpdate, requireLauncher, onRequireLauncher }: {
  forceUpdate: boolean; onForceUpdate: (v: boolean) => void
  requireLauncher: boolean; onRequireLauncher: (v: boolean) => void
}): JSX.Element {
  const row = (checked: boolean, set: (v: boolean) => void, title: string, desc: string): JSX.Element => (
    <label className="flex items-start gap-2 px-3 py-2 rounded-lg border border-border bg-bg-tertiary/40 cursor-pointer">
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={(e) => set(e.target.checked)} />
      <span className="min-w-0">
        <span className="block text-xs text-text-primary">{title}</span>
        <span className="block text-[11px] text-text-muted">{desc}</span>
      </span>
    </label>
  )
  return (
    <>
      {row(forceUpdate, onForceUpdate, 'Actualización obligatoria',
        'Quien tenga una versión anterior no puede jugar con ella: al pulsar Jugar se actualiza primero. Sin conexión se deja jugar.')}
      {row(requireLauncher, onRequireLauncher, `Requiere el launcher ${APP_VERSION} o más nuevo`,
        'Con un launcher más viejo no se puede instalar, actualizar ni jugar: se le pide que actualice el launcher. Los launchers de antes de esta opción no lo comprueban.')}
    </>
  )
}

/** Enlace y botón para que cualquiera ponga «Instalar» en su web, Discord o donde quiera */
function InstallLinkBox({ url, name }: { url: string; name: string }): JSX.Element {
  const [copied, setCopied] = useState<'' | 'link' | 'html'>('')
  const copy = (what: 'link' | 'html'): void => {
    window.api.clipboard.writeText(what === 'link' ? installLink(url) : installButtonHtml(url, name))
      .then(() => { setCopied(what); setTimeout(() => setCopied(''), 1500) }).catch(() => {})
  }
  return (
    <div className="bg-bg-card rounded-lg p-3 space-y-2">
      <p className="text-xs text-text-secondary font-medium">Para tu web</p>
      <p className="text-[11px] text-text-muted">Un enlace que abre el launcher con la ventana de instalar este modpack y, al terminar, deja su acceso directo en el escritorio. Quien no tenga el launcher tiene que instalarlo antes.</p>
      <div className="flex gap-2">
        <input readOnly value={installLink(url)} className="flex-1 min-w-0 bg-bg-primary border border-border rounded-lg px-3 py-2 text-[11px] text-text-primary font-mono focus:outline-none" />
        <button onClick={() => copy('link')} className="px-3 py-2 bg-bg-hover hover:bg-border text-text-primary text-xs rounded-lg whitespace-nowrap">
          {copied === 'link' ? '¡Copiado!' : 'Copiar enlace'}
        </button>
        <button onClick={() => copy('html')} className="px-3 py-2 bg-bg-hover hover:bg-border text-text-primary text-xs rounded-lg whitespace-nowrap">
          {copied === 'html' ? '¡Copiado!' : 'Copiar botón HTML'}
        </button>
      </div>
    </div>
  )
}
