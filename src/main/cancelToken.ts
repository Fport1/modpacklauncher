import { AsyncLocalStorage } from 'async_hooks'

export class CancelError extends Error {
  constructor() {
    super('Operation cancelled by user')
    this.name = 'CancelError'
  }
}

interface CancelScope {
  /** Id de la operación (la de su tarjeta), para poder cancelar solo esa */
  id?: string
  cancelled: boolean
  controller: AbortController
}

// Each cancellable operation runs inside its own scope, propagated implicitly
// through the async call chain. Starting a new operation no longer resets or
// resurrects the cancellation state of operations already in flight.
const als = new AsyncLocalStorage<CancelScope>()
const activeScopes = new Set<CancelScope>()

export async function runCancellable<T>(fn: () => Promise<T>, id?: string): Promise<T> {
  const scope: CancelScope = { id, cancelled: false, controller: new AbortController() }
  activeScopes.add(scope)
  try {
    return await als.run(scope, fn)
  } finally {
    activeScopes.delete(scope)
  }
}

export function getAbortSignal(): AbortSignal | undefined {
  return als.getStore()?.controller.signal
}

/**
 * Con el id de una operación que lo tiene, se cancela solo esa. Las demás no llevan id: su
 * botón las cancela a todas, como siempre, pero ya no se lleva por delante a las que sí lo
 * tienen (una exportación en segundo plano, por ejemplo).
 */
export function requestCancel(id?: string): void {
  const own = id ? [...activeScopes].filter((s) => s.id === id) : []
  const targets = own.length ? own : [...activeScopes].filter((s) => !s.id || !id)
  for (const scope of targets) {
    scope.cancelled = true
    scope.controller.abort()
  }
}

export function checkCancel(): void {
  if (als.getStore()?.cancelled) throw new CancelError()
}
