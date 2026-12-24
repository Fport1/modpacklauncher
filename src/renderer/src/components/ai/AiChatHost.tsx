import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { AiChatProposal, AiEngine } from '../../../../shared/types'
import { useStore } from '../../store'
import { aiMarkdown, hideCalls } from '../../lib/aiMarkdown'
import AiAccounts from './AiAccounts'
import G from '../ui/Glyph'

// Chat con la IA dentro del launcher. Vive en App: se puede cerrar mientras contesta y, al
// volver a abrirlo, la conversación sigue. La IA mira lo que necesita sola; los cambios los
// propone como botones y solo se hacen al pulsarlos.

type Proposal = AiChatProposal & { state: 'open' | 'busy' | 'done' | 'failed' | 'no'; result?: string }
type Msg =
  | { who: 'me'; text: string; attachment?: string }
  | { who: 'ai'; text: string; looked: string[]; proposals: Proposal[]; engine: string }

const clean = (e: unknown): string => e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'Algo ha fallado'

const MD = 'text-sm text-text-secondary leading-relaxed break-words space-y-2 select-text [&_h1]:text-base [&_h1]:font-bold [&_h1]:text-text-primary [&_h2]:text-[15px] [&_h2]:font-bold [&_h2]:text-text-primary [&_h3]:font-semibold [&_h3]:text-text-primary [&_strong]:text-text-primary [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_code]:font-mono [&_code]:text-[12px] [&_code]:bg-black/30 [&_code]:px-1 [&_code]:rounded [&_pre]:bg-black/30 [&_pre]:rounded-lg [&_pre]:p-3 [&_pre]:overflow-x-auto [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_a]:text-accent [&_a]:underline [&_a]:cursor-pointer [&_table]:text-xs [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_th]:px-2 [&_th]:py-1'

function Markdown({ text }: { text: string }): JSX.Element {
  const html = useMemo(() => aiMarkdown(text), [text])
  return <div data-no-translate className={MD} dangerouslySetInnerHTML={{ __html: html }}
    onClick={(e) => { const a = (e.target as HTMLElement).closest('a[data-href]'); if (a) window.api.shell.openExternal(a.getAttribute('data-href')!) }} />
}

export default function AiChatHost(): JSX.Element | null {
  const chat = useStore((s) => s.aiChat)
  return chat ? <AiChat key={chat.key} hidden={!chat.open} /> : null
}

function AiChat({ hidden }: { hidden: boolean }): JSX.Element {
  const navigate = useNavigate()
  const req = useRef(useStore.getState().aiChat!).current
  const instance = useStore((s) => s.instances.find((i) => i.id === req.instanceId))
  const using = useStore((s) => s.settings.aiChatgpt)
  const configs = useStore((s) => s.settings.aiConfigs)
  const [engines, setEngines] = useState<AiEngine[] | null>(null)
  const [engine, setEngine] = useState('')
  const [picking, setPicking] = useState(false)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [draft, setDraft] = useState(req.seed?.text ?? '')
  const [attachment, setAttachment] = useState(req.seed?.attachment)
  const [busy, setBusy] = useState(false)
  const [live, setLive] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const chatId = useRef<string | null>(null)
  const last = useRef<{ text: string; attachment?: { name: string; text: string } } | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const hide = (): void => useStore.getState().hideAiChat()

  async function loadEngines(): Promise<void> {
    const list = await window.api.aiChat.engines().catch(() => [] as AiEngine[])
    setEngines(list)
    const def = useStore.getState().settings.aiDefaultId
    setEngine((cur) => (list.some((e) => e.id === cur) ? cur : list.find((e) => e.id === def)?.id ?? list[0]?.id ?? ''))
  }
  useEffect(() => { void loadEngines() }, [using, configs])

  useEffect(() => window.api.aiChat.onEvent((e) => {
    if (e.chatId !== chatId.current) return
    if (e.delta) setLive((t) => t + e.delta)
    if (e.status !== undefined) { setStatus(e.status); if (e.status) setLive('') }
  }), [])
  useEffect(() => () => { if (chatId.current) window.api.aiChat.close(chatId.current).catch(() => {}) }, [])
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }) }, [msgs, live, status, busy, error])
  useEffect(() => { if (!hidden) inputRef.current?.focus() }, [hidden, engine])
  useEffect(() => {
    if (hidden) return
    const k = (e: KeyboardEvent): void => { if (e.key === 'Escape') hide() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [hidden])

  async function send(text: string, file?: { name: string; text: string }, again = false): Promise<void> {
    if (busy || !text.trim() || !engine) return
    last.current = { text, attachment: file }
    if (!again) setMsgs((m) => [...m, { who: 'me', text, attachment: file?.name }])
    setDraft(''); setAttachment(undefined); setError(''); setLive(''); setStatus(''); setBusy(true)
    try {
      chatId.current ??= await window.api.aiChat.open(req.instanceId, engine)
      const r = await window.api.aiChat.send(chatId.current, engine, text, file)
      setMsgs((m) => [...m, { who: 'ai', text: r.text, looked: r.looked, engine: engines?.find((e) => e.id === engine)?.label ?? '', proposals: r.proposals.map((p) => ({ ...p, state: 'open' })) }])
      last.current = null
    } catch (e) {
      const msg = clean(e)
      setError(msg.includes('CHAT_STOPPED') ? 'Respuesta detenida.' : msg)
    } finally { setBusy(false); setLive(''); setStatus('') }
  }

  function setProposal(id: string, patch: Partial<Proposal>): void {
    setMsgs((m) => m.map((x) => x.who === 'ai' ? { ...x, proposals: x.proposals.map((p) => p.id === id ? { ...p, ...patch } : p) } : x))
  }
  async function apply(p: Proposal): Promise<void> {
    if (!chatId.current) return
    setProposal(p.id, { state: 'busy' })
    try {
      const r = await window.api.aiChat.run(chatId.current, p.id)
      setProposal(p.id, { state: r.ok ? 'done' : 'failed', result: r.text })
    } catch (e) { setProposal(p.id, { state: 'failed', result: clean(e) }) }
  }

  async function openClaude(): Promise<{ opened: true } | { missing: import('../../../../shared/types').AiToolMissing }> {
    const q = draft.trim() || attachment ? { text: draft.trim() || 'Mira el adjunto y dime qué pasa.', attachment } : undefined
    return req.instanceId ? window.api.aiAgent.openTerminal(req.instanceId, 'claude', q) : window.api.aiAgent.openLauncherTerminal('claude', q)
  }

  const cur = engines?.find((e) => e.id === engine)
  const lastMsg = msgs[msgs.length - 1]
  const pending = lastMsg?.who === 'ai' ? lastMsg.proposals : []
  const canGoOn = !busy && pending.some((p) => p.state === 'done' || p.state === 'failed') && !pending.some((p) => p.state === 'busy')
  const ideas = req.instanceId
    ? ['El juego se cierra o no abre. ¿Qué le pasa?', 'Va lento. ¿Qué puedo mejorar?', '¿Me falta actualizar o quitar algún mod?']
    : ['¿Qué instancia me recomiendas para jugar con amigos?', 'Una de mis instancias no abre. ¿Qué miro?', '¿Cuánta RAM debería poner?']

  return (
    <div className={`fixed inset-0 z-[270] bg-black/60 backdrop-blur-sm items-center justify-center px-4 pt-14 pb-4 ${hidden ? 'hidden' : 'flex'}`} onMouseDown={(e) => { if (e.target === e.currentTarget) hide() }}>
      <div className="w-[760px] max-w-full h-full max-h-[820px] flex flex-col bg-bg-secondary border border-border rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-5 py-3.5 border-b border-border flex-shrink-0">
          <span className="w-9 h-9 rounded-xl bg-accent/15 text-accent flex items-center justify-center"><G n="chat" size={18} /></span>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-text-primary">Chat con la IA</p>
            <p className="text-xs text-text-muted truncate">{instance ? <span data-no-translate>{instance.name} · {instance.minecraft}</span> : 'Todo el launcher'}</p>
          </div>
          {cur && (
            <div className="relative">
              <button onClick={() => setPicking((v) => !v)} disabled={busy} className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-border text-xs text-text-secondary hover:text-text-primary hover:bg-bg-hover disabled:opacity-50 transition-colors">
                <span data-no-translate className="font-semibold text-text-primary max-w-[150px] truncate">{cur.label}</span>
                <G n="chevronDown" className={`transition-transform ${picking ? 'rotate-180' : ''}`} />
              </button>
              {picking && (
                <div className="absolute right-0 top-full mt-1.5 z-10 w-64 max-h-80 overflow-y-auto p-1.5 rounded-xl border border-border bg-bg-card shadow-2xl">
                  {engines!.map((e) => (
                    <button key={e.id} onClick={() => { setEngine(e.id); setPicking(false) }} className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left transition-colors ${e.id === engine ? 'bg-accent/10' : 'hover:bg-bg-hover'}`}>
                      <span className="flex-1 min-w-0"><span data-no-translate className="block text-sm text-text-primary truncate">{e.label}</span><span className="block text-[11px] text-text-muted truncate">{e.detail}</span></span>
                      {e.id === engine && <G n="check" className="text-accent" />}
                    </button>
                  ))}
                  <div className="h-px bg-border my-1.5" />
                  <button onClick={() => { setPicking(false); openClaude().then((r) => { if ('missing' in r) setError('Claude Code no está instalado. Puedes instalarlo en Ajustes › Inteligencia Artificial.') }).catch((e) => setError(clean(e))) }}
                    className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-bg-hover transition-colors"><span className="block text-sm text-text-primary">Claude con tu cuenta</span><span className="block text-[11px] text-text-muted">Se abre en su ventana, con lo que hayas escrito</span></button>
                  <button onClick={() => { setPicking(false); hide(); navigate('/settings?s=ia') }} className="w-full px-2.5 py-2 rounded-lg text-left text-sm text-text-secondary hover:bg-bg-hover transition-colors">Cuentas y claves…</button>
                </div>
              )}
            </div>
          )}
          {msgs.length > 0 && <button onClick={() => useStore.getState().openAiChat(req.instanceId, undefined, true)} title="Nueva conversación" className="w-8 h-8 flex items-center justify-center rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-hover"><G n="edit" /></button>}
          <button onClick={hide} title="Cerrar" className="w-8 h-8 flex items-center justify-center rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-hover"><G n="x" size={16} /></button>
        </div>

        <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
          {engines && engines.length === 0 && msgs.length === 0 && (
            <div className="space-y-3">
              <p className="text-sm text-text-primary font-semibold">Elige con qué IA quieres hablar</p>
              <AiAccounts onReady={loadEngines} onOpenClaude={openClaude} onAddKey={() => { hide(); navigate('/settings?s=ia') }} />
            </div>
          )}
          {cur && msgs.length === 0 && (
            <div className="space-y-3 pt-2">
              <p className="text-sm text-text-secondary">Puede mirar tus mods, el registro, los crashes y la configuración para ayudarte. Si hay que cambiar algo, te lo propone y decides tú.</p>
              {!draft && <div className="flex flex-col items-start gap-2">
                {ideas.map((i) => <button key={i} onClick={() => void send(i)} className="px-3.5 py-2 rounded-xl border border-border text-sm text-text-secondary hover:text-text-primary hover:border-accent/50 text-left transition-colors">{i}</button>)}
              </div>}
            </div>
          )}
          {msgs.map((m, i) => m.who === 'me' ? (
            <div key={i} className="flex justify-end"><div className="max-w-[85%] px-4 py-2.5 rounded-2xl rounded-br-md bg-accent/15 text-sm text-text-primary whitespace-pre-wrap break-words select-text">
              <span data-no-translate>{m.text}</span>
              {m.attachment && <span data-no-translate className="flex items-center gap-1.5 mt-1.5 text-xs text-text-muted"><G n="file" />{m.attachment}</span>}
            </div></div>
          ) : (
            <div key={i} className="space-y-2.5">
              {m.looked.length > 0 && (
                <details className="text-xs text-text-muted">
                  <summary className="cursor-pointer hover:text-text-secondary">{m.looked.length === 1 ? 'Ha mirado 1 cosa' : `Ha mirado ${m.looked.length} cosas`}</summary>
                  <ul className="mt-1.5 pl-4 list-disc space-y-0.5">{m.looked.map((l, j) => <li key={j}>{l}</li>)}</ul>
                </details>
              )}
              {m.text && <Markdown text={m.text} />}
              {m.proposals.map((p) => <ProposalCard key={p.id} p={p} onApply={() => void apply(p)} onNo={() => setProposal(p.id, { state: 'no' })} />)}
            </div>
          ))}
          {canGoOn && (
            <button onClick={() => void send('Ya está. ¿Cómo ha ido y qué sigue?')} className="px-4 py-2 rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-semibold transition-colors">Contárselo a la IA y seguir</button>
          )}
          {busy && (
            <div className="space-y-2">
              {hideCalls(live) && <Markdown text={hideCalls(live)} />}
              <p className="flex items-center gap-2 text-xs text-text-muted">
                <svg className="animate-spin w-3.5 h-3.5 text-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 12a9 9 0 00-9-9" /></svg>
                <span>{status || 'Pensando…'}</span>
              </p>
            </div>
          )}
          {error && (
            <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl border border-red-500/30 bg-red-500/10 text-sm text-red-300">
              <span className="flex-1 break-words">{error}</span>
              {last.current && !busy && <button onClick={() => { const l = last.current!; void send(l.text, l.attachment, true) }} className="px-3 py-1 rounded-lg border border-red-500/40 text-xs font-semibold hover:bg-red-500/10">Reintentar</button>}
            </div>
          )}
        </div>

        {cur && (
          <div className="px-4 py-3 border-t border-border flex-shrink-0 space-y-2">
            {attachment && (
              <div className="flex items-center gap-2 w-fit max-w-full px-2.5 py-1 rounded-lg bg-bg-hover text-xs text-text-secondary">
                <G n="file" /><span data-no-translate className="truncate">{attachment.name}</span>
                <button onClick={() => setAttachment(undefined)} title="Quitar" className="hover:text-text-primary"><G n="x" /></button>
              </div>
            )}
            <div className="flex items-end gap-2">
              <textarea ref={inputRef} value={draft} onChange={(e) => setDraft(e.target.value)} rows={Math.min(6, Math.max(1, draft.split('\n').length))}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft, attachment) } }}
                placeholder="Escribe tu pregunta"
                className="flex-1 min-w-0 bg-bg-primary border border-border rounded-xl px-3.5 py-2.5 text-sm text-text-primary focus:outline-none focus:border-accent resize-none" />
              {busy
                ? <button onClick={() => chatId.current && window.api.aiChat.stop(chatId.current)} title="Detener" className="w-11 h-11 flex items-center justify-center rounded-xl border border-border text-text-secondary hover:text-red-400 hover:border-red-500/40"><G n="stop" /></button>
                : <button onClick={() => void send(draft, attachment)} disabled={!draft.trim()} title="Enviar" className="w-11 h-11 flex items-center justify-center rounded-xl bg-accent hover:bg-accent-hover disabled:bg-accent/40 text-white"><G n="arrowUp" size={18} /></button>}
            </div>
            <p className="text-[11px] text-text-muted">Lo que escribas y lo que mire se envía a la IA que has elegido. Puede equivocarse.</p>
          </div>
        )}
      </div>
    </div>
  )
}

function ProposalCard({ p, onApply, onNo }: { p: Proposal; onApply: () => void; onNo: () => void }): JSX.Element {
  const [show, setShow] = useState(false)
  return (
    <div className={`p-3.5 rounded-xl border ${p.state === 'done' ? 'border-green-500/40 bg-green-500/5' : p.state === 'failed' ? 'border-red-500/40 bg-red-500/5' : p.state === 'no' ? 'border-border opacity-60' : 'border-accent/40 bg-accent/5'}`}>
      <div className="flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-text-primary break-words">{p.label}</p>
          {p.reason && <p data-no-translate className="text-xs text-text-muted mt-0.5 break-words">{p.reason}</p>}
          {p.result && <p className={`text-xs mt-1 break-words ${p.state === 'failed' ? 'text-red-300' : 'text-green-300'}`}>{p.result}</p>}
        </div>
        {p.state === 'open' || p.state === 'failed' ? (
          <div className="flex gap-2 flex-shrink-0">
            {p.state === 'open' && <button onClick={onNo} className="px-3 py-1.5 rounded-lg border border-border text-xs text-text-secondary hover:text-text-primary">No</button>}
            <button onClick={onApply} className="px-3.5 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold">{p.state === 'failed' ? 'Reintentar' : 'Hacerlo'}</button>
          </div>
        ) : <span className="text-xs text-text-muted flex-shrink-0">{p.state === 'busy' ? 'Haciéndolo…' : p.state === 'done' ? <G n="check" className="text-green-400" size={16} /> : 'Descartado'}</span>}
      </div>
      {p.preview && (
        <>
          <button onClick={() => setShow((v) => !v)} className="mt-2 text-xs text-accent hover:underline">{show ? 'Ocultar el contenido' : 'Ver cómo quedaría el archivo'}</button>
          {show && <pre data-no-translate className="mt-2 max-h-56 overflow-auto rounded-lg bg-black/30 p-3 text-[11px] font-mono text-text-secondary whitespace-pre-wrap break-words select-text">{p.preview}</pre>}
        </>
      )}
    </div>
  )
}
