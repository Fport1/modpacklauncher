// Versiones de los modpacks que se exportan: «1.2.0», «1.2.0-alpha», «1.2.0-beta.2»…
//
// Orden: primero los números; con los mismos números, alpha < beta < release; y dentro de
// alpha o beta, por su número (alpha = alpha.1 < alpha.2). Nunca se puede publicar una
// versión igual o anterior a la última: tras 1.0.0 vale 1.1.0-alpha, luego 1.1.0-beta y
// luego 1.1.0, pero no volver de beta a alpha ni de 1.1.0 a 1.1.0-beta. Repetir canal con
// los mismos números (otra alpha de 1.1.0) da 1.1.0-alpha.2.

export type VersionChannel = 'alpha' | 'beta' | 'release'

export interface ParsedVersion {
  core: [number, number, number]
  channel: VersionChannel
  /** Número de alpha o beta (1 si no lo lleva); 0 en las release */
  n: number
}

const RANK: Record<VersionChannel, number> = { alpha: 0, beta: 1, release: 2 }

export function parseModpackVersion(v: string): ParsedVersion | null {
  const m = String(v ?? '').trim().replace(/^v/i, '').match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-.\s]?(alpha|beta|a|b)(?:\.?(\d+))?)?$/i)
  if (!m) return null
  const core: [number, number, number] = [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)]
  const tag = m[4]?.toLowerCase()
  const channel: VersionChannel = !tag ? 'release' : tag.startsWith('a') ? 'alpha' : 'beta'
  return { core, channel, n: channel === 'release' ? 0 : Math.max(1, Number(m[5] ?? 1)) }
}

export function formatModpackVersion(p: ParsedVersion): string {
  const base = p.core.join('.')
  if (p.channel === 'release') return base
  return p.n > 1 ? `${base}-${p.channel}.${p.n}` : `${base}-${p.channel}`
}

export function compareParsed(a: ParsedVersion, b: ParsedVersion): number {
  for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return a.core[i] - b.core[i]
  if (a.channel !== b.channel) return RANK[a.channel] - RANK[b.channel]
  return a.n - b.n
}

/** La más alta de una lista de versiones (las que no se entienden se ignoran). */
export function latestVersion(history: string[]): ParsedVersion | null {
  let best: ParsedVersion | null = null
  for (const v of history) {
    const p = parseModpackVersion(v)
    if (p && (!best || compareParsed(p, best) > 0)) best = p
  }
  return best
}

/**
 * La versión que se publicaría con esos números y ese canal, o por qué no se puede.
 * `core` es «1.2.0» (o «1.2»); el canal se elige aparte.
 */
export function resolveNextVersion(history: string[], core: string, channel: VersionChannel): { version: string } | { error: string } {
  const base = parseModpackVersion(core)
  if (!base) return { error: 'La versión tiene que ser números separados por puntos, como 1.2.0.' }
  const cand: ParsedVersion = { core: base.core, channel, n: channel === 'release' ? 0 : 1 }
  const last = latestVersion(history)
  if (!last) return { version: formatModpackVersion(cand) }
  const sameCore = last.core.every((x, i) => x === cand.core[i])
  // Otra alpha o beta con los mismos números: la siguiente de ese canal
  if (sameCore && channel !== 'release' && last.channel === channel) cand.n = last.n + 1
  if (compareParsed(cand, last) <= 0) {
    const lastText = formatModpackVersion(last)
    if (sameCore && last.channel === 'release') return { error: `La ${lastText} ya está publicada. Sube los números (por ejemplo ${suggestNext([lastText], 'release')}).` }
    if (sameCore) return { error: `La última es ${lastText}: de ${label(last.channel)} solo se puede pasar a ${last.channel === 'alpha' ? 'beta o release' : 'release'}, no volver atrás.` }
    return { error: `La última publicada es ${lastText}: la nueva tiene que ser mayor.` }
  }
  return { version: formatModpackVersion(cand) }
}

/** Números que se proponen para la siguiente versión en ese canal. */
export function suggestNext(history: string[], channel: VersionChannel): string {
  const last = latestVersion(history)
  if (!last) return '1.0.0'
  const [a, b, c] = last.core
  // Seguir con la misma versión en preparación (alpha → beta → release)
  if (last.channel !== 'release' && RANK[channel] >= RANK[last.channel]) return `${a}.${b}.${c}`
  // Tras una release: una alpha o beta empieza la siguiente menor; una release es un parche
  return channel === 'release' ? `${a}.${b}.${c + 1}` : `${a}.${b + 1}.0`
}

export function label(c: VersionChannel): string {
  return c === 'alpha' ? 'alpha' : c === 'beta' ? 'beta' : 'release'
}
