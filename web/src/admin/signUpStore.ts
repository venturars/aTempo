import { create } from 'zustand'
import {
  publishWebSessionChange,
  registerWebSession,
  webSessionRevision,
  type WebRegistrationFailure
} from '../auth/webSession'
import { invalidateWebSession, useSessionStore } from '../session/sessionStore'
import { isValidDocument, isValidEmail, normalizeDocument } from '../shared/identity'
import { newCreationKey } from '../shared/newCreationKey'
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
  registration: { email: string; key: string; sessionRevision?: string } | null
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

const registrationErrorText = {
  weakPassword: 'signUp.errors.weakPassword',
  unavailable: 'signUp.errors.connection',
  rejected: 'signUp.errors.rejected'
} as const

const registrationFieldText = {
  email: 'signUp.errors.email',
  password: 'signUp.errors.password'
} as const

function registrationErrors(
  failure: WebRegistrationFailure
): Pick<SignUpState, 'errors' | 'formError'> {
  if (failure.kind === 'existingAccount') {
    return { errors: { email: 'signUp.errors.existingAccountSignIn' }, formError: null }
  }
  if (failure.kind === 'validation') {
    const errors: SignUpErrors = {}
    for (const field of failure.fields) errors[field] = registrationFieldText[field]
    return { errors, formError: failure.fields.length === 0 ? 'signUp.errors.validation' : null }
  }
  return { errors: {}, formError: registrationErrorText[failure.kind] }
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
    const { values, registration, isSubmitting } = get()
    if (isSubmitting) return false
    const errors = validate(values)
    if (Object.keys(errors).length > 0) {
      set({ errors, formError: null })
      return false
    }

    const email = values.email.trim().toLowerCase()
    const document = normalizeDocument(values.document)
    const attempt = registration?.email === email ? registration : { email, key: newCreationKey() }
    set({ errors: {}, formError: null, isSubmitting: true, registration: attempt })

    let { sessionRevision } = attempt
    if (sessionRevision !== webSessionRevision()) {
      const result = await registerWebSession(email, values.password, attempt.key)
      if (get().registration?.key !== attempt.key) return false
      if (!result.ok) {
        set({ ...registrationErrors(result.error), isSubmitting: false })
        return false
      }
      sessionRevision = result.revision
      set({ registration: { ...attempt, sessionRevision } })
    }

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
    if (get().registration?.key !== attempt.key) return false
    if (!result.ok) {
      // Los 409 de la SDK: «El tax_id ya existe.», «El documento ya existe.» o «El correo ya existe.».
      const serverText = typeof result.error === 'string' ? '' : result.error.server
      const duplicate = /ya existe/.test(serverText)
      if (duplicate && /tax_id|documento/.test(serverText))
        set({ errors: { document: 'signUp.errors.existingDocument' }, isSubmitting: false })
      else if (duplicate && /correo/.test(serverText))
        set({ errors: { email: 'signUp.errors.existingAccount' }, isSubmitting: false })
      else set({ formError: result.error, isSubmitting: false })
      return false
    }

    if (sessionRevision !== webSessionRevision() || useSessionStore.getState().isLoggingOut) {
      set({ formError: 'errors.sessionExpired', isSubmitting: false })
      return false
    }
    publishWebSessionChange()
    invalidateWebSession()
    get().reset()
    return true
  }
}))
