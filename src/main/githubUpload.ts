import axios from 'axios'
import { Readable } from 'stream'
import { checkCancel, CancelError, getAbortSignal } from './cancelToken'
import { TransferMeter } from './transferMeter'
import type { OpDetail } from '../shared/types'

// Sube un archivo grande a una release de GitHub enseñando cuánto lleva.
//
// No hay tiempo máximo: una subida lenta que avanza termina. Lo que se corta es una
// que lleva un rato sin mandar ni un byte, y entonces se reintenta desde el principio
// (GitHub no permite seguir una subida a medias).

const CHUNK = 256 * 1024
const MAX_TRIES = 4

export interface UploadOptions {
  owner: string
  repo: string
  releaseId: number
  name: string
  data: Buffer
  token: string
  onProgress?: (fraction: number, detail: OpDetail) => void
  /** Algo que contar en el historial (un reintento) */
  onNote?: (msg: string) => void
  /** Para las pruebas */
  uploadsUrl?: string
  apiUrl?: string
  stallMs?: number
  /** Cuánto se espera la respuesta de GitHub cuando ya se mandó todo */
  finishMs?: number
  retryDelayMs?: number
}

interface GhAsset { id: number; name: string; size: number; state: string }

export async function uploadReleaseAsset(o: UploadOptions): Promise<void> {
  const api = `${o.apiUrl ?? 'https://api.github.com'}/repos/${o.owner}/${o.repo}/releases`
  const headers = { Authorization: `token ${o.token}`, 'User-Agent': 'modpack-launcher' }
  let last = ''

  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    checkCancel()
    if (attempt > 1) {
      o.onNote?.(`La subida se cortó (${last}). Reintento ${attempt - 1} de ${MAX_TRIES - 1}...`)
      await new Promise((r) => setTimeout(r, (o.retryDelayMs ?? 3000) * (attempt - 1)))
      checkCancel()
      // Pudo llegar entero aunque se perdiera la respuesta; si quedó a medias, estorba
      const left = await axios.get<GhAsset[]>(`${api}/${o.releaseId}/assets?per_page=100`, { headers, timeout: 30_000 })
        .then((r) => r.data.find((a) => a.name === o.name)).catch(() => undefined)
      if (left?.state === 'uploaded' && left.size === o.data.length) return
      if (left) await axios.delete(`${api}/assets/${left.id}`, { headers, timeout: 30_000 }).catch(() => {})
    }
    try {
      await uploadOnce(o, headers)
      return
    } catch (e) {
      if (e instanceof CancelError || getAbortSignal()?.aborted) throw new CancelError()
      const res = (e as { response?: { status: number; data?: { message?: string; errors?: { code?: string }[] } } }).response
      last = res ? `GitHub respondió ${res.status}${res.data?.message ? `: ${res.data.message}` : ''}` : e instanceof Error ? e.message : String(e)
      const alreadyThere = res?.status === 422 && res.data?.errors?.some((x) => x.code === 'already_exists')
      // Sin permiso, repositorio borrado…: repetir no lo arregla
      if (res && res.status >= 400 && res.status < 500 && ![408, 429].includes(res.status) && !alreadyThere) break
    }
  }
  throw new Error(`No se pudo subir ${o.name} a GitHub (${last}).`)
}

async function uploadOnce(o: UploadOptions, headers: Record<string, string>): Promise<void> {
  const total = o.data.length
  const stallMs = o.stallMs ?? 90_000
  const finishMs = o.finishMs ?? 5 * 60_000
  const meter = new TransferMeter()
  const ctrl = new AbortController()
  const outer = getAbortSignal()
  const onAbort = (): void => ctrl.abort()
  outer?.addEventListener('abort', onAbort)

  let sent = 0
  let movedAt = Date.now()
  let stalled = false
  // Cada trozo se pide cuando la red ya ha aceptado el anterior: `sent` es lo que ha salido de verdad
  function* chunks(): Generator<Buffer> {
    for (let i = 0; i < total; i += CHUNK) {
      yield o.data.subarray(i, i + CHUNK)
      sent = Math.min(total, i + CHUNK)
      movedAt = Date.now()
    }
  }
  const body = Readable.from(chunks(), { objectMode: true, highWaterMark: 1 })

  const tick = setInterval(() => {
    const speed = meter.sample(sent)
    o.onProgress?.(total ? sent / total : 1, { phase: 'Subida a GitHub', bytes: sent, totalBytes: total, speed, eta: TransferMeter.eta(sent, total, speed) })
    if (!stalled && Date.now() - movedAt > (sent >= total ? finishMs : stallMs)) {
      stalled = true
      ctrl.abort()
    }
  }, 500)

  try {
    await axios.post(
      `${o.uploadsUrl ?? 'https://uploads.github.com'}/repos/${o.owner}/${o.repo}/releases/${o.releaseId}/assets?name=${encodeURIComponent(o.name)}`,
      body,
      {
        headers: { ...headers, 'Content-Type': 'application/octet-stream', 'Content-Length': total },
        maxBodyLength: Infinity,
        // Sin redirecciones el cuerpo se manda según se lee; con ellas se guardaría una copia entera
        maxRedirects: 0,
        timeout: 0,
        signal: ctrl.signal,
      }
    )
  } catch (e) {
    if (outer?.aborted) throw new CancelError()
    if (stalled) throw new Error(sent >= total ? 'GitHub no contestó' : `${Math.round(stallMs / 1000)} s sin avanzar`)
    throw e
  } finally {
    clearInterval(tick)
    outer?.removeEventListener('abort', onAbort)
    body.destroy()
  }
}
