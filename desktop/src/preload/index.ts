import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type { RouterRequest, RouterResponse } from './router'

const api = {
  auth: {
    isConfigured: (): Promise<boolean> => ipcRenderer.invoke('auth:is-configured'),
    login: (credentials: { email: string; password: string }) =>
      ipcRenderer.invoke('auth:login', credentials),
    register: (credentials: { email: string; password: string }) =>
      ipcRenderer.invoke('auth:register', credentials),
    me: () => ipcRenderer.invoke('auth:me'),
    logout: (): Promise<void> => ipcRenderer.invoke('auth:logout')
  },
  router: {
    request: (request: RouterRequest): Promise<RouterResponse> =>
      ipcRenderer.invoke('api:request', request)
  }
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(
      'preload.exposeInMainWorld',
      error instanceof Error ? 'sin código' : 'desconocida'
    )
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
