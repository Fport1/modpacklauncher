import { app, shell } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import { StringDecoder } from 'string_decoder'
import fs from 'fs-extra'
import path from 'path'
import { knownDirs, resolveCommand } from './aiTools'

// Cuenta de ChatGPT, a través de Codex (la herramienta oficial de OpenAI) instalada en este
// equipo. Codex es quien inicia sesión en la web de OpenAI, guarda la clave y habla con sus
// servidores: el launcher nunca ve ni la contraseña ni el token. Se usa su «app-server», un
// proceso que se entiende por líneas JSON en la entrada y salida estándar.
//
// Aquí Codex solo conversa: arranca sin terminal, navegador, conectores ni permiso de
// escritura. Lo que haya que mirar o cambiar en el launcher lo hace el launcher (aiChat.ts).

const OFF = ['shell_tool', 'unified_exec', 'apps', 'plugins', 'remote_plugin', 'hooks', 'browser_use', 'browser_use_external', 'computer_use', 'in_app_browser', 'image_generation', 'multi_agent', 'code_mode_host', 'skill_search', 'tool_suggest', 'goals', 'view_image']
const IDLE_MS = 10 * 60_000

export interface ChatgptStatus {
  installed: boolean
  connected: boolean
  email?: string
  plan?: string
}

interface Waiter { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }

class CodexServer {
  private proc: ChildProcess
  private nextId = 1
  private waiting = new Map<number, Waiter>()
  private listeners = new Set<(method: string, params: any) => void>()
  private idle?: NodeJS.Timeout
  private lastErr = ''
  dead = false

  constructor(exe: string, cwd: string) {
    const win = process.platform === 'win32'
    const args = ['app-server', ...OFF.flatMap((f) => ['-c', `features.${f}=false`])]
    this.proc = spawn(win && exe.includes(' ') ? `"${exe}"` : exe, args, {
      cwd, windowsHide: true, shell: win, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PATH: [process.env.PATH ?? '', path.isAbsolute(exe) ? path.dirname(exe) : '', ...knownDirs()].filter(Boolean).join(path.delimiter) },
    })
    const dec = new StringDecoder('utf8')
    let buf = ''
    this.proc.stdout!.on('data', (d: Buffer) => {
      buf += dec.write(d)
      let nl: number
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (line) this.onLine(line)
      }
    })
    this.proc.stderr!.on('data', (d: Buffer) => { this.lastErr = (this.lastErr + d.toString()).slice(-600) })
    this.proc.stdin!.on('error', () => {})
    this.proc.on('error', (e) => this.end(e))
    this.proc.on('exit', () => this.end(new Error(`Codex se cerró${this.lastErr ? `: ${this.lastErr.trim().split('\n').pop()}` : ''}`)))
    this.touch()
  }

  private onLine(line: string): void {
    let m: any
    try { m = JSON.parse(line) } catch { return }
    if (m.method && m.id !== undefined) {
      // Codex pide algo (permiso para ejecutar, una herramienta…): aquí no se le deja nada
      this.write({ id: m.id, error: { code: -32601, message: 'No disponible en el launcher' } })
      return
    }
    if (m.method) { for (const l of [...this.listeners]) l(m.method, m.params ?? {}); return }
    const w = this.waiting.get(m.id)
    if (!w) return
    this.waiting.delete(m.id)
    clearTimeout(w.timer)
    if (m.error) w.reject(new Error(m.error.message ?? 'Error de Codex'))
    else w.resolve(m.result)
  }

  private write(o: unknown): void { this.proc.stdin!.write(JSON.stringify(o) + '\n') }

  private end(e: Error): void {
    if (this.dead) return
    this.dead = true
    clearTimeout(this.idle)
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(e) }
    this.waiting.clear()
    for (const l of [...this.listeners]) l('launcher/closed', { message: e.message })
  }

  private touch(): void {
    clearTimeout(this.idle)
    this.idle = setTimeout(() => { if (this.listeners.size) this.touch(); else this.close() }, IDLE_MS)
    this.idle.unref?.()
  }

  request<T = any>(method: string, params: unknown = {}, timeoutMs = 60_000): Promise<T> {
    this.touch()
    if (this.dead) return Promise.reject(new Error('Codex no está en marcha'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error('Codex no contesta')) }, timeoutMs)
      this.waiting.set(id, { resolve, reject, timer })
      this.write({ id, method, params })
    })
  }

  notify(method: string, params: unknown = {}): void { this.write({ method, params }) }
  on(fn: (method: string, params: any) => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  /** Al cerrarle la entrada termina solo (matar el proceso dejaría vivo al hijo de cmd.exe) */
  close(): void { try { this.proc.stdin!.end() } catch { /* ya cerrado */ } }
}

let server: Promise<CodexServer> | null = null

async function getServer(): Promise<CodexServer> {
  const cur = await server?.catch(() => null)
  if (cur && !cur.dead) return cur
  server = (async () => {
    const exe = await resolveCommand('codex')
    if (!exe) throw new Error('CODEX_MISSING')
    // Una carpeta vacía propia: nada que leer aunque quisiera
    const cwd = path.join(app.getPath('userData'), 'ai', 'chat')
    await fs.ensureDir(cwd)
    const s = new CodexServer(exe, cwd)
    try {
      await s.request('initialize', { clientInfo: { name: 'modpack_launcher', title: 'Modpack Launcher', version: app.getVersion() } }, 30_000)
      s.notify('initialized')
      return s
    } catch (e) { s.close(); throw e }
  })()
  server.catch(() => { server = null })
  return server
}

app.on('before-quit', () => { void server?.then((s) => s.close()).catch(() => {}) })

export async function chatgptStatus(): Promise<ChatgptStatus> {
  if (!(await resolveCommand('codex'))) return { installed: false, connected: false }
  const s = await getServer()
  const r = await s.request('account/read', { refreshToken: false })
  if (r?.account?.type !== 'chatgpt') return { installed: true, connected: false }
  return { installed: true, connected: true, email: r.account.email ?? undefined, plan: r.account.planType ?? undefined }
}

let loginId: string | null = null

/** Abre el navegador en la página de inicio de sesión de OpenAI y espera a que termine. */
export async function chatgptLogin(): Promise<ChatgptStatus> {
  const now = await chatgptStatus()
  if (!now.installed) throw new Error('CODEX_MISSING')
  if (now.connected) return now
  const s = await getServer()
  await chatgptLoginCancel()
  const r = await s.request<{ loginId: string; authUrl: string }>('account/login/start', { type: 'chatgpt' })
  const url = new URL(r.authUrl)
  if (url.protocol !== 'https:' || !/(^|\.)(openai|chatgpt)\.com$/.test(url.hostname)) throw new Error('Codex dio una dirección de inicio de sesión que no es de OpenAI')
  loginId = r.loginId
  await new Promise<void>((resolve, reject) => {
    const off = s.on((method, p) => {
      if (method === 'launcher/closed') finish(new Error(p.message))
      if (method === 'account/login/completed' && (!p.loginId || p.loginId === r.loginId)) finish(p.success ? undefined : new Error(p.error || 'No se completó el inicio de sesión'))
    })
    const timer = setTimeout(() => { void chatgptLoginCancel(); finish(new Error('Se acabó el tiempo para iniciar sesión')) }, 10 * 60_000)
    function finish(e?: Error): void { off(); clearTimeout(timer); loginId = null; e ? reject(e) : resolve() }
    shell.openExternal(r.authUrl).catch(finish)
  })
  return chatgptStatus()
}

export async function chatgptLoginCancel(): Promise<void> {
  const id = loginId
  if (!id) return
  loginId = null
  const s = await getServer().catch(() => null)
  await s?.request('account/login/cancel', { loginId: id }).catch(() => {})
}

/** Empieza una conversación. Las instrucciones van aparte de los mensajes. */
export async function codexThread(instructions: string): Promise<string> {
  const s = await getServer()
  const r = await s.request<{ thread: { id: string } }>('thread/start', {
    cwd: path.join(app.getPath('userData'), 'ai', 'chat'),
    sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true, developerInstructions: instructions,
  })
  return r.thread.id
}

function turnError(e: any): Error {
  const kind = typeof e?.codexErrorInfo === 'string' ? e.codexErrorInfo : ''
  if (/usageLimit/i.test(kind)) return new Error('Has llegado al límite de uso de tu plan de ChatGPT. Espera a que se renueve o usa otra IA.')
  if (/unauthorized/i.test(kind)) return new Error('ChatGPT ya no reconoce tu sesión: vuelve a conectar la cuenta en Ajustes › Inteligencia Artificial.')
  return new Error(e?.message || 'ChatGPT no pudo responder')
}

/** Manda un mensaje y devuelve la respuesta entera; onDelta la va dando según se escribe. */
export async function codexAsk(threadId: string, text: string, opts: { onDelta?: (t: string) => void; signal?: AbortSignal } = {}): Promise<string> {
  const s = await getServer()
  if (opts.signal?.aborted) throw new Error('CHAT_STOPPED')
  const parts: string[] = []
  let turnId = ''
  return new Promise<string>((resolve, reject) => {
    const stop = (): void => {
      if (turnId) s.request('turn/interrupt', { threadId, turnId }).catch(() => {})
      finish(new Error('CHAT_STOPPED'))
    }
    const off = s.on((method, p) => {
      if (method === 'launcher/closed') return finish(new Error(p.message))
      if (p.threadId !== threadId) return
      if (method === 'turn/started') turnId = p.turn?.id ?? turnId
      else if (method === 'item/agentMessage/delta') opts.onDelta?.(p.delta ?? '')
      else if (method === 'item/completed' && p.item?.type === 'agentMessage') { parts.push(p.item.text ?? ''); opts.onDelta?.('\n\n') }
      else if (method === 'turn/completed') {
        if (p.turn?.status === 'completed') finish()
        else finish(p.turn?.status === 'interrupted' ? new Error('CHAT_STOPPED') : turnError(p.turn?.error))
      }
    })
    const timer = setTimeout(() => { stop() }, 10 * 60_000)
    opts.signal?.addEventListener('abort', stop)
    function finish(e?: Error): void {
      off(); clearTimeout(timer); opts.signal?.removeEventListener('abort', stop)
      e ? reject(e) : resolve(parts.join('\n\n').trim())
    }
    s.request<{ turn: { id: string } }>('turn/start', { threadId, input: [{ type: 'text', text, text_elements: [] }] })
      .then((r) => { turnId = r.turn?.id ?? turnId }).catch(finish)
  })
}
