import type { BrowserWindow } from 'electron'

// La interfaz del launcher es una página web, y ocupa memoria aunque nadie la vea: unos 100 MB
// entre la página y lo que guarda en la tarjeta gráfica. Con la ventana minimizada se cierra
// ese proceso entero y al volver se abre otra vez donde estaba. El resto del launcher (el juego
// abierto, descargas, avisos a la IA…) vive en el proceso principal y no se entera.

const WAIT_MS = 15_000
const RETRY_MS = 30_000

let sleeping = false
export const uiSleeping = (): boolean => sleeping

export function attachUiSleep(win: BrowserWindow, allowed: () => boolean): void {
  let timer: NodeJS.Timeout | null = null
  const wc = win.webContents
  sleeping = false

  // Con la página cerrada no hay a quién mandar nada: al volver, la interfaz pide su estado
  const send = wc.send.bind(wc)
  wc.send = (channel: string, ...args: unknown[]): void => { if (!sleeping) send(channel, ...args) }

  const cancel = (): void => { if (timer) clearTimeout(timer); timer = null }
  const plan = (ms: number): void => { cancel(); timer = setTimeout(() => void trySleep(), ms) }
  const unseen = (): boolean => !win.isDestroyed() && (win.isMinimized() || !win.isVisible())

  async function trySleep(): Promise<void> {
    timer = null
    if (sleeping || !unseen()) return
    if (!allowed() || wc.isDevToolsOpened()) return plan(RETRY_MS)
    // Solo la página sabe si hay algo a medias (una descarga, un texto sin guardar, el chat…)
    const free = await wc.executeJavaScript('!!window.__puedeDormir?.()').catch(() => false)
    if (!free) return plan(RETRY_MS)
    if (!unseen() || sleeping) return
    sleeping = true
    wc.forcefullyCrashRenderer()
  }

  function wake(): void {
    cancel()
    if (!sleeping || win.isDestroyed()) return
    sleeping = false
    wc.reload()
  }

  win.on('minimize', () => plan(WAIT_MS))
  win.on('hide', () => plan(WAIT_MS))
  win.on('restore', wake)
  win.on('show', wake)
  win.on('focus', wake)
  win.on('closed', () => { cancel(); sleeping = false })
  // Desde el acceso directo de una instancia la ventana nace oculta y puede que nadie la abra
  if (!win.isVisible()) plan(RETRY_MS)
}
