import { EventEmitter } from 'node:events'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { compileFunction } from 'node:vm'

type Handler = (event: undefined, payload: unknown) => unknown
type MainHandlers = {
  invoke: (name: string, payload?: unknown) => Promise<unknown>
  close: () => void
}

export async function registerBuiltMain(
  routerUrl: string,
  userData: string
): Promise<MainHandlers> {
  const app = Object.assign(new EventEmitter(), {
    getPath: () => userData,
    whenReady: () => Promise.resolve()
  })
  const handlers = new Map<string, Handler>()
  const ready = Promise.withResolvers<void>()
  const ignore = (): undefined => undefined
  const electron = {
    app,
    ipcMain: { handle: (name: string, handler: Handler) => handlers.set(name, handler) },
    safeStorage: {
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => 'test-storage',
      encryptString: (value: string) => Buffer.from(value),
      decryptString: (value: Buffer) => value.toString()
    },
    BrowserWindow: class {
      static getAllWindows(): never[] {
        return []
      }

      webContents = { setWindowOpenHandler: ignore }
      on = ignore
      loadFile(): void {
        ready.resolve()
      }
    }
  }
  const toolkit = { electronApp: { setAppUserModelId: ignore }, is: { dev: false } }
  const bundle = resolve(__dirname, '../../out/main/index.js')
  const requireMain = createRequire(bundle)
  const modules = new Map<string, unknown>([
    ['electron', electron],
    ['@electron-toolkit/utils', toolkit]
  ])
  const start = compileFunction(readFileSync(bundle, 'utf8'), ['require', '__dirname', 'process'])
  const env = { ...process.env, ATEMPO_API_ROUTER_URL: routerUrl }
  mkdirSync(userData, { recursive: true })
  start((name: string) => modules.get(name) ?? requireMain(name), dirname(bundle), {
    env,
    platform: process.platform,
    argv: []
  })
  await ready.promise

  return {
    invoke: async (name: string, payload?: unknown): Promise<unknown> => {
      const handler = handlers.get(name)
      if (!handler) throw new Error(`Missing IPC handler ${name}`)
      return handler(undefined, payload)
    },
    close: () => {
      app.emit('will-quit')
    }
  }
}
