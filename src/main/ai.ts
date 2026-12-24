import axios from 'axios'
import type { AIConfig } from '../shared/types'

// Las IAs que se usan con clave de API: una sola función que manda una conversación a la que
// toque y devuelve el texto. La usan el análisis de crashes y el chat (aiChat.ts).

export interface AiMessage { role: 'user' | 'assistant'; content: string }

const ANALYSIS_PROMPT = `Eres un experto en Minecraft y su ecosistema de mods y modloaders (Forge, Fabric, NeoForge, Quilt). Tu trabajo es ayudar a jugadores de cualquier edad (incluyendo niños de 12 años) a entender y solucionar errores en su juego.

Responde SIEMPRE en español, sin emojis y con un lenguaje claro y amigable, como si le explicaras a un amigo que no sabe mucho de informática. Usa el siguiente formato markdown:

## ¿Qué salió mal?
Explica en 1-2 frases simples qué fue lo que falló, sin tecnicismos innecesarios.

## ¿Por qué pasó esto?
Explica la causa: qué mod, librería, configuración o conflicto lo provocó. Si no puedes determinarlo con certeza, dilo claramente.

## ¿Cómo lo arreglo? (Sigue estos pasos)
Lista numerada con pasos concretos, claros y ordenados. Cada paso debe ser tan específico que cualquier persona pueda seguirlo:
1. Usa rutas exactas si las conoces
2. Explica qué hacer en cada programa (ej: "Abre el launcher y haz clic en ...")
3. Si hay varias opciones, empieza por la más fácil

## Consejos extra (opcional)
Si hay algo importante que el usuario deba saber para evitar este error en el futuro, inclúyelo aquí.

Recuerda: sé amable y paciente, y no uses emojis (la interfaz ya pone sus propios iconos). Si no tienes suficiente información en el log para dar una solución segura, dilo con honestidad.`

/** Principio y final: en un crash la causa está arriba y en un log, casi siempre abajo. */
export function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max / 2)}\n\n[...recortado...]\n\n${text.slice(-max / 2)}` : text
}

export function analysisRequest(content: string, type: 'crash' | 'log'): { system: string; user: string } {
  const text = clip(content, 24_000)
  return {
    system: ANALYSIS_PROMPT,
    user: type === 'crash'
      ? `Analiza este crash report de Minecraft:\n\n\`\`\`\n${text}\n\`\`\``
      : `Analiza este log de Minecraft y detecta errores o problemas:\n\n\`\`\`\n${text}\n\`\`\``,
  }
}

const NAMES: Record<AIConfig['provider'], string> = { claude: 'Claude', openai: 'ChatGPT', gemini: 'Gemini', grok: 'Grok', ollama: 'Ollama' }

/** El motivo que da el proveedor, en vez de «Request failed with status code 400». */
function explain(e: unknown, provider: AIConfig['provider']): Error {
  if (axios.isCancel(e)) return new Error('CHAT_STOPPED')
  const name = NAMES[provider]
  const err = e as { response?: { status: number; data?: any }; code?: string; message?: string }
  if (!err.response) {
    if (provider === 'ollama' && err.code === 'ECONNREFUSED') return new Error('Ollama no está abierto en este equipo. Ábrelo y vuelve a intentarlo.')
    return new Error(err.code === 'ECONNABORTED' ? `${name} tardó demasiado en responder.` : err.message || `No se pudo hablar con ${name}`)
  }
  const { status, data } = err.response
  const raw = data?.error?.message ?? (typeof data?.error === 'string' ? data.error : data?.[0]?.error?.message) ?? ''
  if (status === 401 || status === 403) return new Error(`${name} no acepta la clave de API: revísala en Ajustes › Inteligencia Artificial.${raw ? ` (${raw})` : ''}`)
  if (status === 404) return new Error(`${name} no tiene ese modelo o tu cuenta no puede usarlo: elige otro en Ajustes › Inteligencia Artificial.${raw ? ` (${raw})` : ''}`)
  if (status === 429) return new Error(`${name} dice que has llegado a tu límite o que te falta saldo.${raw ? ` (${raw})` : ''}`)
  return new Error(`${name} respondió con un error ${status}${raw ? `: ${raw}` : ''}`)
}

/** Manda la conversación y devuelve la respuesta. */
export async function askProvider(config: AIConfig, system: string, messages: AiMessage[], signal?: AbortSignal): Promise<string> {
  const json = { 'Content-Type': 'application/json' }
  const opts = { timeout: 240_000, signal }
  try {
    switch (config.provider) {
      case 'claude': {
        const { data } = await axios.post('https://api.anthropic.com/v1/messages',
          { model: config.model, max_tokens: 16_000, system, messages },
          { ...opts, headers: { ...json, 'x-api-key': config.apiKey ?? '', 'anthropic-version': '2023-06-01' } })
        if (data.stop_reason === 'refusal') throw new Error('Claude no quiso responder a esto. Prueba a preguntarlo de otra forma.')
        // Los modelos nuevos razonan antes de contestar: el texto no tiene por qué ser el primer bloque
        const text = (data.content as { type: string; text?: string }[]).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n').trim()
        return text || cutShort(data.stop_reason === 'max_tokens')
      }
      case 'openai':
      case 'grok': {
        const base = config.provider === 'openai' ? 'https://api.openai.com/v1' : 'https://api.x.ai/v1'
        const { data } = await axios.post(`${base}/chat/completions`,
          {
            model: config.model, messages: [{ role: 'system', content: system }, ...messages],
            // Los modelos que razonan de OpenAI rechazan max_tokens
            ...(config.provider === 'openai' ? { max_completion_tokens: 16_000 } : { max_tokens: 8_000 }),
          },
          { ...opts, headers: { ...json, Authorization: `Bearer ${config.apiKey ?? ''}` } })
        const c = data.choices?.[0]
        return c?.message?.content?.trim() || cutShort(c?.finish_reason === 'length')
      }
      case 'gemini': {
        const { data } = await axios.post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`,
          {
            system_instruction: { parts: [{ text: system }] },
            contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
            generationConfig: { maxOutputTokens: 8192 },
          },
          { ...opts, headers: { ...json, 'x-goog-api-key': config.apiKey ?? '' } })
        const c = data.candidates?.[0]
        const text = (c?.content?.parts ?? []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text ?? '').join('').trim()
        return text || cutShort(c?.finishReason === 'MAX_TOKENS')
      }
      case 'ollama': {
        const { data } = await axios.post(`${(config.ollamaUrl ?? 'http://localhost:11434').replace(/\/$/, '')}/api/chat`,
          { model: config.model, messages: [{ role: 'system', content: system }, ...messages], stream: false }, opts)
        return data.message.content
      }
      default: throw new Error('Proveedor de IA no válido')
    }
  } catch (e) {
    if (axios.isAxiosError(e) || axios.isCancel(e)) throw explain(e, config.provider)
    throw e
  }
}

function cutShort(tooLong: boolean): never {
  throw new Error(tooLong ? 'La IA gastó todo su espacio pensando y no llegó a contestar. Prueba con algo más concreto.' : 'La IA devolvió una respuesta vacía. Vuelve a intentarlo.')
}

/** Modelos que puede usar esa clave (o los que hay bajados en Ollama). */
export async function listModels(config: Pick<AIConfig, 'provider' | 'apiKey' | 'ollamaUrl'>): Promise<{ id: string; label: string }[]> {
  const key = config.apiKey ?? ''
  try {
    switch (config.provider) {
      case 'claude': {
        const { data } = await axios.get('https://api.anthropic.com/v1/models?limit=100', { timeout: 20_000, headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } })
        return data.data.map((m: any) => ({ id: m.id, label: m.display_name ?? m.id }))
      }
      case 'openai':
      case 'grok': {
        const base = config.provider === 'openai' ? 'https://api.openai.com/v1' : 'https://api.x.ai/v1'
        const { data } = await axios.get(`${base}/models`, { timeout: 20_000, headers: { Authorization: `Bearer ${key}` } })
        return (data.data as { id: string; created?: number }[])
          // Fuera los que no conversan: voz, imagen, embeddings…
          .filter((m) => /^(gpt|o\d|chatgpt|grok)/i.test(m.id) && !/(audio|realtime|image|tts|transcribe|embedding|moderation|search|instruct|vision|video|codex)/i.test(m.id))
          .sort((a, b) => (b.created ?? 0) - (a.created ?? 0)).map((m) => ({ id: m.id, label: m.id }))
      }
      case 'gemini': {
        const { data } = await axios.get('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { timeout: 20_000, headers: { 'x-goog-api-key': key } })
        return (data.models as any[]).filter((m) => m.supportedGenerationMethods?.includes('generateContent') && /gemini/.test(m.name) && !/(tts|image|embedding|live)/.test(m.name))
          .map((m) => ({ id: m.name.replace(/^models\//, ''), label: m.displayName ?? m.name }))
      }
      case 'ollama': {
        const { data } = await axios.get(`${(config.ollamaUrl ?? 'http://localhost:11434').replace(/\/$/, '')}/api/tags`, { timeout: 10_000 })
        return (data.models as any[]).map((m) => ({ id: m.name, label: m.name }))
      }
      default: return []
    }
  } catch (e) { throw explain(e, config.provider) }
}
