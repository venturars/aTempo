import { create } from 'zustand'
import {
  invalidLoginErrorCode,
  publishWebSessionChange,
  registerErrorCodes,
  registerWebSession,
  resumeAdminRegistration,
  webSessionRevision
} from '../auth/webSession'
import { invalidateWebSession, useSessionStore } from '../session/sessionStore'
import { isValidDocument, isValidEmail, normalizeDocument } from '../shared/identity'
import { createOrganization } from './adminApi'
import type { AdminError, AdminTextKey } from './adminText'

export type SignUpField =
  'organizationName' | 'document' | 'firstName' | 'lastName' | 'email' | 'password'

type SignUpValues = Record<SignUpField, string>
type SignUpErrors = Partial<Record<SignUpField, AdminTextKey>>

type SignUpState = {
  values: SignUpValues
  errors: SignUpErrors
  formError: AdminError | null
  isSubmitting: boolean
  // Correo con acceso ya creado: si falla la organización, el reintento no vuelve a registrarlo.
  registration: { email: string; sessionRevision: string; needsFreshIdentity: boolean } | null
  setValue: (field: SignUpField, value: string) => void
  reset: () => void
  submit: () => Promise<boolean>
}

const emptyValues: SignUpValues = {
  organizationName: '',
  document: '',
  firstName: '',
  lastName: '',
  email: '',
  password: ''
}

const registerErrorText: Record<string, AdminTextKey> = {
  [registerErrorCodes.weakPassword]: 'signUp.errors.weakPassword',
  [registerErrorCodes.failed]: 'signUp.errors.connection'
}

function validate(values: SignUpValues): SignUpErrors {
  const errors: SignUpErrors = {}
  if (values.organizationName.trim() === '')
    errors.organizationName = 'signUp.errors.organizationName'
  if (!isValidDocument(normalizeDocument(values.document)))
    errors.document = 'signUp.errors.document'
  if (values.firstName.trim() === '') errors.firstName = 'signUp.errors.firstName'
  if (values.lastName.trim() === '') errors.lastName = 'signUp.errors.lastName'
  if (!isValidEmail(values.email)) errors.email = 'signUp.errors.email'
  if (values.password.length < 8) errors.password = 'signUp.errors.password'
  return errors
}

export const useSignUpStore = create<SignUpState>((set, get) => ({
  values: emptyValues,
  errors: {},
  formError: null,
  isSubmitting: false,
  registration: null,
  setValue: (field, value) =>
    set((state) => ({
      values: { ...state.values, [field]: value },
      errors: { ...state.errors, [field]: undefined },
      formError: null
    })),
  reset: () =>
    set({
      values: emptyValues,
      errors: {},
      formError: null,
      isSubmitting: false,
      registration: null
    }),
  submit: async () => {
    const { values } = get()
    const errors = validate(values)
    if (Object.keys(errors).length > 0) {
      set({ errors, formError: null })
      return false
    }

    const email = values.email.trim().toLowerCase()
    const document = normalizeDocument(values.document)
    set({ errors: {}, formError: null, isSubmitting: true })

    const registration = get().registration
    let sessionRevision: string
    try {
      if (registration?.email === email && registration.sessionRevision === webSessionRevision()) {
        sessionRevision = registration.needsFreshIdentity
          ? await resumeAdminRegistration(email, values.password, registration.sessionRevision)
          : registration.sessionRevision
      } else {
        const initialRevision = webSessionRevision()
        try {
          sessionRevision = await registerWebSession(email, values.password, initialRevision)
        } catch (error) {
          if (!(error instanceof Error) || error.message !== registerErrorCodes.existingAccount)
            throw error
          sessionRevision = await resumeAdminRegistration(email, values.password, initialRevision)
        }
      }
      if (!get().isSubmitting || get().values.email.trim().toLowerCase() !== email) return false
      set({ registration: { email, sessionRevision, needsFreshIdentity: false } })
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (code === 'WEB_SESSION_CHECK_FAILED')
        set({ formError: 'errors.sessionExpired', isSubmitting: false })
      else if (code === invalidLoginErrorCode)
        set({
          errors: { password: 'signUp.errors.invalidCredentials' },
          isSubmitting: false
        })
      else
        set({
          formError: registerErrorText[code] ?? 'signUp.errors.connection',
          isSubmitting: false
        })
      return false
    }

    if (!get().isSubmitting || get().values.email.trim().toLowerCase() !== email) return false
    if (sessionRevision !== webSessionRevision() || useSessionStore.getState().isLoggingOut) {
      set({ formError: 'errors.sessionExpired', isSubmitting: false })
      return false
    }

    // El documento es a la vez el CIF de la organización y el documento del admin (Ventura, 25 de noviembre).
    const result = await createOrganization({
      name: values.organizationName.trim(),
      tax_id: document,
      first_name: values.firstName.trim(),
      last_name: values.lastName.trim(),
      identification_document: document,
      email
    })
    if (!get().isSubmitting || get().values.email.trim().toLowerCase() !== email) return false
    if (sessionRevision !== webSessionRevision() || useSessionStore.getState().isLoggingOut) {
      set({ formError: 'errors.sessionExpired', isSubmitting: false })
      return false
    }
    if (!result.ok) {
      // Los 409 de la SDK: «El tax_id ya existe.», «El documento ya existe.» o «El correo ya existe.».
      const serverText = typeof result.error === 'string' ? '' : result.error.server
      const duplicate = /ya existe/.test(serverText)
      if (result.status === 401)
        set({
          registration: { email, sessionRevision, needsFreshIdentity: true },
          formError: result.error,
          isSubmitting: false
        })
      else if (result.status === 403)
        set({
          registration: { email, sessionRevision, needsFreshIdentity: true },
          formError: 'signUp.errors.verifyEmail',
          isSubmitting: false
        })
      else if (duplicate && /tax_id|documento/.test(serverText))
        set({
          errors: { document: 'signUp.errors.existingDocument' },
          isSubmitting: false
        })
      else if (duplicate && /correo/.test(serverText))
        set({
          errors: { email: 'signUp.errors.existingAccount' },
          isSubmitting: false
        })
      else set({ formError: result.error, isSubmitting: false })
      return false
    }

    publishWebSessionChange()
    invalidateWebSession()
    get().reset()
    return true
  }
}))
