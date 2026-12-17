import { expect, test } from '@playwright/test'
import type { AuthPerson, AuthUser } from '../src/preload/auth'
import { useLoginStore } from '../src/renderer/src/login/loginStore'
import { teacherDemoAccount } from '../src/renderer/src/login/teacherDemoAccount'
import { useSessionStore } from '../src/renderer/src/session/sessionStore'

type AuthBridge = {
  isConfigured: () => Promise<boolean>
  login: (credentials: { email: string; password: string }) => Promise<AuthUser>
  me: () => Promise<AuthUser | null>
  logout: () => Promise<void>
}

type TestWindow = { api: { auth: AuthBridge } }

const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
let loginRequest: { email: string; password: string } | null = null
let loginFailure: Error | null = null
let loginUser: AuthUser | undefined

const people: Record<string, AuthPerson> = {
  'profesor@atempo.test': {
    id: 'auth-teacher',
    organization_id: 'auth-organization',
    roles: ['teacher'],
    invitation_status: 'active'
  },
  'ada.lopez@clase.test': {
    id: 'auth-student',
    organization_id: 'auth-organization',
    roles: ['student'],
    invitation_status: 'active'
  }
}

function installAuthBridge(): void {
  const auth: AuthBridge = {
    isConfigured: async () => true,
    login: async (credentials) => {
      loginRequest = credentials
      if (loginFailure !== null) throw loginFailure
      const email = credentials.email.trim().toLowerCase()
      return loginUser ?? { email, person: people[email] }
    },
    me: async () => null,
    logout: async () => {}
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { api: { auth } } satisfies TestWindow
  })
}

function restoreWindow(): void {
  if (originalWindowDescriptor === undefined) Reflect.deleteProperty(globalThis, 'window')
  else Object.defineProperty(globalThis, 'window', originalWindowDescriptor)
}

test.describe('Auth0 login store', () => {
  test.beforeEach(() => {
    loginRequest = null
    loginFailure = null
    loginUser = undefined
    useLoginStore.setState(useLoginStore.getInitialState(), true)
    useSessionStore.setState(useSessionStore.getInitialState(), true)
    installAuthBridge()
  })

  test.afterEach(restoreWindow)

  test('identifies the user and active profile without exposing sub', async () => {
    const user = await (globalThis as unknown as { window: TestWindow }).window.api.auth.login({
      email: 'profesor@atempo.test',
      password: 'auth0-test-password'
    })
    expect(user).toEqual({ email: 'profesor@atempo.test', person: people['profesor@atempo.test'] })
    expect(user).not.toHaveProperty('sub')
  })

  test('sends a known teacher account through the auth bridge and clears the form', async () => {
    useLoginStore.getState().setEmail(' PROFESOR@ATEMPO.TEST ')
    useLoginStore.getState().setPassword('auth0-test-password')

    await expect(useLoginStore.getState().submitWithAuth()).resolves.toBe(true)

    expect(loginRequest).toEqual({
      email: 'profesor@atempo.test',
      password: 'auth0-test-password'
    })
    expect(useSessionStore.getState()).toMatchObject({
      profile: 'teacher',
      email: 'profesor@atempo.test'
    })
    expect(useLoginStore.getState()).toMatchObject({ email: '', password: '', isSubmitting: false })
  })

  for (const logoutResult of ['resolves', 'rejects'] as const) {
    test(`clears the session immediately and queues login while the logout bridge ${logoutResult}`, async () => {
      const logoutStarted = Promise.withResolvers<void>()
      const logout = Promise.withResolvers<void>()
      const auth = (globalThis as unknown as { window: TestWindow }).window.api.auth
      auth.logout = () => {
        logoutStarted.resolve()
        return logout.promise
      }

      const errors: unknown[][] = []
      const originalConsoleError = console.error
      console.error = (...args: unknown[]): void => {
        errors.push(args)
      }

      try {
        useSessionStore.getState().startTeacherSession('previous@atempo.test', 'Previous teacher')
        useSessionStore.getState().endSession()
        const closedSession = useSessionStore.getState()

        useLoginStore.getState().setEmail('profesor@atempo.test')
        useLoginStore.getState().setPassword('auth0-test-password')
        const login = useLoginStore.getState().submitWithAuth()

        await logoutStarted.promise
        const loginBeforeLogoutFinished = loginRequest
        if (logoutResult === 'rejects') {
          logout.reject(new Error('mock-bridge-error-that-must-not-be-logged'))
        } else {
          logout.resolve()
        }

        await expect(login).resolves.toBe(true)
        expect(loginBeforeLogoutFinished).toBeNull()
        expect(closedSession).toMatchObject({ profile: null, email: null, name: null })
        expect(useSessionStore.getState()).toMatchObject({
          profile: 'teacher',
          email: 'profesor@atempo.test'
        })
        expect(errors).toEqual(logoutResult === 'rejects' ? [['AUTH_LOGOUT_BRIDGE_ERROR']] : [])
      } finally {
        console.error = originalConsoleError
      }
    })
  }

  test('routes a known student account through the auth bridge', async () => {
    useLoginStore.getState().setEmail('ada.lopez@clase.test')
    useLoginStore.getState().setPassword('auth0-test-password')

    await expect(useLoginStore.getState().submitWithAuth()).resolves.toBe(true)

    expect(loginRequest?.email).toBe('ada.lopez@clase.test')
    expect(useSessionStore.getState()).toMatchObject({
      profile: 'student',
      email: 'ada.lopez@clase.test'
    })
  })

  test('rejects a demo address without a profile or the demo marker', async () => {
    const email = teacherDemoAccount.email
    loginUser = { email }
    useLoginStore.getState().setEmail(email)
    useLoginStore.getState().setPassword('auth0-test-password')

    await expect(useLoginStore.getState().submitWithAuth()).resolves.toBe(false)

    expect(useSessionStore.getState()).toMatchObject({ profile: null, email: null })
    expect(useLoginStore.getState().loginError).not.toBe('')
  })

  test('chooses the active role for a demo address in the real directory', async () => {
    const email = 'ada.lopez@clase.test'
    loginUser = {
      email,
      person: {
        id: 'real-teacher',
        organization_id: 'real-organization',
        first_name: 'Docente',
        last_name: 'Real',
        roles: ['teacher'],
        invitation_status: 'active'
      }
    }
    useLoginStore.getState().setEmail(email)
    useLoginStore.getState().setPassword('auth0-test-password')

    await expect(useLoginStore.getState().submitWithAuth()).resolves.toBe(true)

    expect(useSessionStore.getState()).toMatchObject({
      email,
      profile: 'teacher',
      name: 'Docente Real',
      demoTeacher: false
    })
  })

  test('closes the Auth0 session for an account without a supported profile', async () => {
    useLoginStore.getState().setEmail('unknown@example.test')
    useLoginStore.getState().setPassword('auth0-test-password')

    await expect(useLoginStore.getState().submitWithAuth()).resolves.toBe(false)

    expect(loginRequest?.email).toBe('unknown@example.test')
    expect(useSessionStore.getState()).toMatchObject({ profile: null, email: null })
    expect(useLoginStore.getState().loginError).not.toBe('')
  })

  test('keeps the session closed when the auth bridge rejects login', async () => {
    loginFailure = new Error('INVALID_CREDENTIALS')
    useLoginStore.getState().setEmail('profesor@atempo.test')
    useLoginStore.getState().setPassword('wrong-password')

    await expect(useLoginStore.getState().submitWithAuth()).resolves.toBe(false)

    expect(useSessionStore.getState()).toMatchObject({ profile: null, email: null })
    expect(useLoginStore.getState().loginError).not.toBe('')
    expect(useLoginStore.getState().password).toBe('wrong-password')
  })

  test('preserves the demo login path when no router is configured', () => {
    useLoginStore.getState().setEmail('profesor@atempo.test')
    useLoginStore.getState().setPassword(teacherDemoAccount.password)

    expect(useLoginStore.getState().submit()).toBe(true)

    expect(loginRequest).toBeNull()
    expect(useSessionStore.getState()).toMatchObject({ profile: 'teacher' })
  })
})
