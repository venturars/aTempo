const lockName = 'atempo-web-session-cookie'
const lockStore = 'cookie-writes'
const acquisitionTimeoutMs = 30_000
const actionTimeoutMs = 20_000

export class SessionCoordinationError extends Error {
  constructor() {
    super('WEB_SESSION_COORDINATION_FAILED')
    this.name = 'SessionCoordinationError'
  }
}

function openLockDatabase(signal: AbortSignal): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const request = indexedDB.open(lockName, 1)
    let abandoned = false

    function fail(error: unknown): void {
      abandoned = true
      signal.removeEventListener('abort', cancel)
      reject(error)
    }

    function cancel(): void {
      fail(signal.reason)
    }

    signal.addEventListener('abort', cancel, { once: true })
    request.onerror = () => fail(new SessionCoordinationError())
    request.onblocked = () => fail(new SessionCoordinationError())
    request.onupgradeneeded = () => {
      if (abandoned) request.transaction?.abort()
      else request.result.createObjectStore(lockStore)
    }
    request.onsuccess = () => {
      signal.removeEventListener('abort', cancel)
      if (abandoned) request.result.close()
      else resolve(request.result)
    }
  })
}

async function withIndexedDbLock<T>(
  action: () => Promise<T>,
  waiting: AbortSignal,
  operation: AbortController
): Promise<T> {
  const database = await openLockDatabase(waiting)
  try {
    waiting.throwIfAborted()
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(lockStore, 'readwrite')
      const store = transaction.objectStore(lockStore)
      let running: Promise<void> | undefined
      let finish: (() => void) | undefined

      function cancelWait(): void {
        try {
          transaction.abort()
        } catch {
          // Si ya terminó, onabort u oncomplete resolverá la espera.
        }
      }

      async function fail(): Promise<void> {
        waiting.removeEventListener('abort', cancelWait)
        const error = waiting.aborted ? waiting.reason : new SessionCoordinationError()
        operation.abort(error)
        await running
        reject(error)
      }

      function requestTurn(): void {
        // El almacén queda vacío. Las lecturas encadenadas mantienen activa la transacción exclusiva.
        store.getKey(lockName).onsuccess = () => {
          if (finish || (!running && waiting.aborted)) return
          requestTurn()
          if (running) return
          waiting.removeEventListener('abort', cancelWait)
          running = action().then(
            (value) => {
              finish = () => resolve(value)
            },
            (error: unknown) => {
              finish = () => reject(error)
            }
          )
        }
      }

      waiting.addEventListener('abort', cancelWait, { once: true })
      transaction.onerror = () => operation.abort(new SessionCoordinationError())
      transaction.onabort = () => void fail()
      transaction.oncomplete = () => {
        if (finish) finish()
        else void fail()
      }
      requestTurn()
    })
  } finally {
    database.close()
  }
}

export async function withSessionCookieLock<T>(
  action: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  signal?.throwIfAborted()
  const waiting = new AbortController()
  const operation = new AbortController()
  const acquisitionTimeout = setTimeout(
    () => waiting.abort(new SessionCoordinationError()),
    acquisitionTimeoutMs
  )
  let acquired = false

  function cancelWait(): void {
    waiting.abort(signal?.reason)
  }

  function cancelOnPageHide(): void {
    waiting.abort(new SessionCoordinationError())
    operation.abort(new SessionCoordinationError())
  }

  async function runAction(): Promise<T> {
    waiting.signal.throwIfAborted()
    acquired = true
    clearTimeout(acquisitionTimeout)
    signal?.removeEventListener('abort', cancelWait)
    const actionTimeout = setTimeout(
      () => operation.abort(new SessionCoordinationError()),
      actionTimeoutMs
    )
    try {
      const result = await action(operation.signal)
      operation.signal.throwIfAborted()
      return result
    } finally {
      clearTimeout(actionTimeout)
    }
  }

  signal?.addEventListener('abort', cancelWait, { once: true })
  window.addEventListener('pagehide', cancelOnPageHide, { once: true })
  try {
    if (navigator.locks) {
      return await navigator.locks.request(
        lockName, { mode: 'exclusive', signal: waiting.signal }, runAction
      )
    }
    return await withIndexedDbLock(runAction, waiting.signal, operation)
  } catch (error) {
    waiting.signal.throwIfAborted()
    operation.signal.throwIfAborted()
    if (acquired) throw error
    throw new SessionCoordinationError()
  } finally {
    clearTimeout(acquisitionTimeout)
    signal?.removeEventListener('abort', cancelWait)
    window.removeEventListener('pagehide', cancelOnPageHide)
  }
}
