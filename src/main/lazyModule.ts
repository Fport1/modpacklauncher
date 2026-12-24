import { createRequire } from 'module'

const req = createRequire(__filename)

/**
 * Un paquete que no se carga en memoria hasta que se usa por primera vez. Para los que pesan
 * y casi nadie necesita en cada sesión (leer NBT, SFTP): al arrancar solo ocupan sitio.
 */
export function lazyModule<T extends object>(name: string): T {
  let real: T | null = null
  const load = (): T => {
    if (!real) { const m = req(name); real = (m.default ?? m) as T }
    return real
  }
  return new Proxy({} as T, {
    get: (_t, key) => {
      const v = Reflect.get(load(), key)
      return typeof v === 'function' ? v.bind(load()) : v
    },
  })
}

/** Igual, para un paquete que es una clase */
export const lazyClass = <C>(name: string): (() => C) => () => { const m = req(name); return (m.default ?? m) as C }
