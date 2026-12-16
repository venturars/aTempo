import { ElectronAPI } from '@electron-toolkit/preload'
import type { AuthCredentials, AuthUser, InvitationPrompt, InvitationResult } from './auth'
import type { RouterRequest, RouterResponse } from './router'

export type { AuthUser } from './auth'

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      auth: {
        isConfigured: () => Promise<boolean>
        login: (credentials: { email: string; password: string }) => Promise<AuthUser>
        register: (credentials: { email: string; password: string }) => Promise<AuthUser>
        me: () => Promise<AuthUser | null>
        logout: () => Promise<void>
      }
      invitation: {
        current: () => Promise<InvitationPrompt | null>
        dismiss: (id: number) => Promise<void>
        register: (id: number, credentials: AuthCredentials) => Promise<InvitationResult>
        accept: (id: number, credentials: AuthCredentials) => Promise<InvitationResult>
        onOpen: (listener: (invitation: InvitationPrompt) => void) => () => void
      }
      router: {
        request: (request: RouterRequest) => Promise<RouterResponse>
      }
    }
  }
}
