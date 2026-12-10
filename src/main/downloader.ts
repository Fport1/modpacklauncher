import axios from 'axios'
import fs from 'fs-extra'
import path from 'path'
import crypto from 'crypto'
import type { OpDetail } from '../shared/types'
import { getAbortSignal, CancelError } from './cancelToken'
import { TransferMeter } from './transferMeter'

export type ProgressCallback = (current: number, total: number, message: string, detail?: OpDetail) => void

/**
 * Si no llega ningún dato en este tiempo, la descarga se da por colgada y se reintenta.
 * Sin esto, una conexión que se queda a medias deja la barra parada para siempre: el
 * timeout de axios solo cubre hasta que empiezan a llegar datos.
 */
const STALL_TIMEOUT_MS = 45_000

/**
 * Un intento de descarga. Con `resume`, si ya hay un trozo bajado (de un intento anterior que
 * se cortó) se pide solo lo que falta (cabecera Range) y se añade al final. Devuelve los bytes
 * nuevos que llegaron en este intento, para saber si la conexión avanza aunque se corte.
 */
async function downloadFileOnce(
  url: string,
  destPath: string,
  onProgress?: ProgressCallback,
  expectedSha256?: string,
  resume = false,
  progress?: { received: number }
): Promise<void> {
  await fs.ensureDir(path.dirname(destPath))

  const have = resume ? ((await fs.stat(destPath).catch(() => null))?.size ?? 0) : 0
  const response = await axios.get(url, {
    responseType: 'stream',
    timeout: 60_000,
    signal: getAbortSignal(),
    headers: have > 0 ? { Range: `bytes=${have}-` } : undefined,
    // 416: ya estaba entero (el corte llegó justo al final)
    validateStatus: (st) => (st >= 200 && st < 300) || (have > 0 && st === 416)
  })

  // ¿Continúa donde se quedó o el servidor manda el archivo entero otra vez?
  const partial = have > 0 && response.status === 206
  if (have > 0 && response.status === 416) {
    response.data.destroy?.()
  }
  const already = partial ? have : 0
  const length = parseInt(String(response.headers['content-length'] ?? '0'), 10)
  const total = length ? length + already : 0
  let current = already

  const hash = expectedSha256 ? crypto.createHash('sha256') : null
  // Al continuar, la huella tiene que incluir lo que ya estaba bajado
  if (hash && (partial || response.status === 416)) {
    await new Promise<void>((res, rej) => {
      fs.createReadStream(destPath).on('data', (c) => hash.update(c as Buffer)).on('end', () => res()).on('error', rej)
    })
  }

  if (response.status !== 416) {
    const writer = fs.createWriteStream(destPath, { flags: partial ? 'a' : 'w' })
    const meter = new TransferMeter()
    const name = path.basename(destPath)
    let lastReport = 0

    await new Promise<void>((resolve, reject) => {
      let stall: ReturnType<typeof setTimeout> | undefined
      const armStall = (): void => {
        clearTimeout(stall)
        stall = setTimeout(() => {
          response.data.destroy(new Error(`La descarga de ${name} se quedó parada ${STALL_TIMEOUT_MS / 1000} s sin recibir datos`))
        }, STALL_TIMEOUT_MS)
      }
      armStall()
      response.data.on('data', (chunk: Buffer) => {
        armStall()
        current += chunk.length
        if (progress) progress.received += chunk.length
        hash?.update(chunk)
        const now = Date.now()
        if (onProgress && (now - lastReport > 250 || current === total)) {
          lastReport = now
          const speed = meter.sample(current - already, now)
          onProgress(current, total || current, name, {
            bytes: current,
            totalBytes: total || undefined,
            speed,
            eta: TransferMeter.eta(current, total, speed),
            file: name
          })
        }
      })

      // Si la conexión falla, se termina de escribir lo recibido antes de dar el intento por
      // fallido: el siguiente sigue a partir del tamaño del archivo
      let failed: Error | null = null
      response.data.pipe(writer)
      writer.on('finish', () => { clearTimeout(stall); if (failed) reject(failed); else resolve() })
      writer.on('error', (e) => { clearTimeout(stall); reject(e) })
      response.data.on('error', (e: Error) => { clearTimeout(stall); failed = e; writer.end() })
    })

    // Si la conexión se cerró sin error pero faltan bytes, es un corte: se reintenta
    if (total && current < total) throw new Error(`La descarga de ${name} se cortó (${current} de ${total} bytes)`)
  }

  if (hash && expectedSha256) {
    const digest = hash.digest('hex')
    if (digest !== expectedSha256) {
      await fs.remove(destPath)
      throw new Error(`Hash mismatch for ${path.basename(destPath)}: expected ${expectedSha256}, got ${digest}`)
    }
  }
}

/**
 * Descarga con reintentos. Cuando una conexión mala corta la descarga, el siguiente intento
 * sigue desde donde se quedó (antes empezaba de cero y, con un archivo grande, nunca
 * llegaba al final). `maxRetries` cuenta los intentos seguidos que no bajan nada: mientras
 * cada intento avance algo se sigue intentando (con un tope de seguridad).
 */
export async function downloadFile(
  url: string,
  destPath: string,
  onProgress?: ProgressCallback,
  expectedSha256?: string,
  maxRetries = 3
): Promise<void> {
  let lastError: unknown
  let failuresWithoutProgress = 0
  for (let attempt = 0; attempt < 60; attempt++) {
    const progress = { received: 0 }
    try {
      await downloadFileOnce(url, destPath, onProgress, expectedSha256, attempt > 0, progress)
      return
    } catch (e) {
      // Propagate cancellation immediately without retry
      if (axios.isCancel(e) || (e as NodeJS.ErrnoException)?.code === 'ERR_CANCELED') {
        throw new CancelError()
      }
      lastError = e
      failuresWithoutProgress = progress.received > 0 ? 0 : failuresWithoutProgress + 1
      if (failuresWithoutProgress >= maxRetries) break
      const wait = progress.received > 0 ? 1000 : 1500 * failuresWithoutProgress
      console.warn(`[descargas] ${path.basename(destPath)}: intento ${attempt + 1} fallido (${(e as Error)?.message ?? e}), se sigue desde donde se quedó...`)
      await new Promise(r => setTimeout(r, wait))
    }
  }
  throw lastError
}

export async function downloadFiles(
  files: Array<{ url: string; dest: string; sha256?: string; name?: string }>,
  onProgress?: ProgressCallback
): Promise<void> {
  const total = files.length
  let current = 0

  for (const file of files) {
    onProgress?.(current, total, `Downloading ${file.name ?? path.basename(file.dest)}...`)
    await downloadFile(file.url, file.dest, undefined, file.sha256)
    current++
    onProgress?.(current, total, `Downloaded ${file.name ?? path.basename(file.dest)}`)
  }
}

export async function fileMatchesHash(filePath: string, sha256: string): Promise<boolean> {
  const { nativeAvailable, nativeHash } = await import('./native')
  if (nativeAvailable()) {
    try {
      const [r] = await nativeHash([{ path: filePath, algo: 'sha256' }])
      return r.exists && r.hash === sha256.toLowerCase()
    } catch { /* se hace en JavaScript */ }
  }
  try {
    const content = await fs.readFile(filePath)
    const digest = crypto.createHash('sha256').update(content).digest('hex')
    return digest === sha256
  } catch {
    return false
  }
}

export async function fileExists(filePath: string): Promise<boolean> {
  return fs.pathExists(filePath)
}
