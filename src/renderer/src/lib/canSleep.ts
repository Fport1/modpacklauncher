import { useStore } from '../store'

// ¿Se puede cerrar la interfaz ahora que está minimizada (ver src/main/uiSleep.ts)? Al volver se
// abre en la misma página, pero lo que no esté guardado se perdería: con algo a medias, no.

/** Páginas con trabajo que solo vive en la ventana (editores, conexiones, chats) */
const BUSY_PAGES = ['/skin-editor', '/studio', '/ftp', '/models', '/friends']
const CHAT_KEEP_MS = 10 * 60_000

function canSleep(): boolean {
  const s = useStore.getState()
  const page = location.hash.replace(/^#/, '').split('?')[0]
  if (BUSY_PAGES.some((p) => page.startsWith(p))) return false
  if ([...s.operations.values()].some((o) => o.status === 'running')) return false
  if (s.exportSession) return false
  // La conversación con la IA se guarda un rato por si vuelves a ella
  if (s.aiChat && (s.aiChat.open || Date.now() - (s.aiChat.hiddenAt ?? 0) < CHAT_KEEP_MS)) return false
  if (window.__ayudaActiva) return false
  if (document.querySelector('.monaco-editor')) return false
  // Un cuadro abierto con algo escrito
  return ![...document.querySelectorAll<HTMLInputElement>('.fixed input:not([type=checkbox]):not([type=radio]):not([type=range]), .fixed textarea')].some((e) => e.value.trim())
}

declare global {
  interface Window { __puedeDormir?: () => boolean; __ayudaActiva?: boolean }
}

export function installCanSleep(): () => void {
  window.__puedeDormir = canSleep
  return () => { delete window.__puedeDormir }
}
