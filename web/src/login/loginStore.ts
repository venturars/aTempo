import { create } from 'zustand'
import { invalidLoginErrorCode, loginWebSession, webSessionRevision } from '../auth/webSession'
import type { TextKey } from '../lang/messages'
import { rehydrateWebSession, useSessionStore } from '../session/sessionStore'
import { validateLogin } from './validateLogin'

type LoginState = {
  email: string
  password: string
  emailError: TextKey | ''
  passwordError: TextKey | ''
  loginError: TextKey | ''
  isSubmitting: boolean
  setEmail: (email: string) => void
  setPassword: (password: string) => void
  submitWithAuth: () => Promise<boolean>
}

export const useLoginStore = create<LoginState>((set, get) => ({
  email: '',
  password: '',
  emailError: '',
  passwordError: '',
  loginError: '',
  isSubmitting: false,
  setEmail: (email) => set({ email, loginError: '' }),
  setPassword: (password) => set({ password, loginError: '' }),
  submitWithAuth: async () => {
    const { email, password } = get()
    const errors = validateLogin(email, password)
    if (errors.email !== '' || errors.password !== '') {
      set({
        emailError: errors.email,
        passwordError: errors.password,
        loginError: ''
      })
      return false
    }

    set({ isSubmitting: true, loginError: '' })
    const started = useSessionStore.getState().sessionVersion
    try {
      let acceptedRevision: string | null = null
      const session = await loginWebSession(email, password, (revision) => {
        acceptedRevision = revision
      })
      const sessionStore = useSessionStore.getState()
      const generationChanged =
        started !== sessionStore.sessionVersion || acceptedRevision !== webSessionRevision()
      const normalizedEmail = email.trim().toLowerCase()
      if (generationChanged || session?.email.trim().toLowerCase() !== normalizedEmail) {
        await rehydrateWebSession()
        const current = useSessionStore.getState()
        if (generationChanged || current.email !== normalizedEmail || current.profile === null) {
          set({
            password: '',
            loginError:
              !generationChanged && current.profile === null ? 'login.errors.unavailable' : '',
            isSubmitting: false
          })
          return false
        }
      } else {
        sessionStore.setSession(session.email, session.profile, session.person)
      }
      set({
        email: '',
        password: '',
        emailError: '',
        passwordError: '',
        loginError: '',
        isSubmitting: false
      })
      return true
    } catch (error) {
      const invalidCredentials = error instanceof Error && error.message === invalidLoginErrorCode
      set({
        emailError: '',
        passwordError: '',
        loginError: invalidCredentials
          ? 'login.errors.wrongCredentials'
          : 'login.errors.unavailable',
        isSubmitting: false
      })
      return false
    }
  }
}))
