import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, test } from '@playwright/test'
import ts from 'typescript'

const preloadPath = join(__dirname, '../src/preload/index.ts')
const preload = ts.transpileModule(readFileSync(preloadPath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText

function loadPreload(failure?: { value: unknown }): {
  exposed: Map<string, unknown>
  errors: unknown[][]
  electronAPI: unknown
} {
  const exposed = new Map<string, unknown>()
  const errors: unknown[][] = []
  const electronAPI = { ipcRenderer: {} }
  const modules = {
    electron: {
      contextBridge: {
        exposeInMainWorld(name: string, value: unknown) {
          if (failure) throw failure.value
          exposed.set(name, value)
        }
      },
      ipcRenderer: { invoke: async () => undefined }
    },
    '@electron-toolkit/preload': { electronAPI }
  }

  runInNewContext(
    preload,
    {
      Error,
      exports: {},
      require: (name: keyof typeof modules) => modules[name],
      process: { contextIsolated: true },
      console: { error: (...args: unknown[]) => errors.push(args) }
    },
    { filename: preloadPath }
  )

  return { exposed, errors, electronAPI }
}

test('logs the preload operation and a safe cause when Electron throws an error', () => {
  const error = Object.assign(new Error('Synthetic error details'), {
    code: 'SYNTHETIC_UNEXPECTED_CODE',
    extra: 'Synthetic payload'
  })
  const { errors } = loadPreload({ value: error })

  expect(errors).toStrictEqual([['preload.exposeInMainWorld', 'sin código']])
})

test('logs a fixed fallback when Electron throws a value the preload cannot classify', () => {
  const { errors } = loadPreload({ value: { message: 'Synthetic payload' } })

  expect(errors).toStrictEqual([['preload.exposeInMainWorld', 'desconocida']])
})

test('exposes the Electron and application APIs when the isolated bridge works', () => {
  const { exposed, errors, electronAPI } = loadPreload()

  expect([...exposed.keys()]).toEqual(['electron', 'api'])
  expect(exposed.get('electron')).toBe(electronAPI)
  expect(exposed.get('api')).toEqual({
    auth: {
      isConfigured: expect.any(Function),
      login: expect.any(Function),
      register: expect.any(Function),
      me: expect.any(Function),
      logout: expect.any(Function)
    },
    invitation: {
      current: expect.any(Function),
      dismiss: expect.any(Function),
      register: expect.any(Function),
      accept: expect.any(Function),
      onOpen: expect.any(Function)
    },
    router: { request: expect.any(Function) }
  })
  expect(errors).toEqual([])
})
