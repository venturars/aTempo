import { create } from 'zustand'
import {
  publishWebSessionChange,
  registerWebSession,
  recoverSignupSession,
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
  isOpen: boolean
  organizationUncertain: boolean
  open: () => void
  registration: { email: string; key: string; sessionRevision?: string; requiresRecovery?: boolean; recoveryProof?: string } | null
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

let submissionSequence = 0
let stopWatchingSession: (() => void) | null = null

const registrationErrorText = {
  weakPassword: 'signUp.errors.weakPassword',
  unavailable: 'signUp.errors.connection',
  unresolved: 'signUp.errors.registrationUnresolved',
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
  isOpen: false,
  organizationUncertain: false,
  open: () => set({ isOpen: true }),
  registration: null,
  setValue: (field, value) =>
    set((state) => {
      const emailChanged = field === 'email' && state.registration !== null &&
        !state.organizationUncertain && value.trim().toLowerCase() !== state.registration.email
      return {
        values: { ...state.values, [field]: value, ...(emailChanged ? { password: '' } : {}) },
        errors: { ...state.errors, [field]: undefined, ...(emailChanged ? { password: undefined } : {}) },
        formError: null,
        registration: emailChanged ? null : state.registration
      }
    }),
  reset: () => {
    submissionSequence += 1
    stopWatchingSession?.()
    stopWatchingSession = null
    set({
      values: emptyValues,
      errors: {},
      formError: null,
      isSubmitting: false,
      isOpen: false,
      organizationUncertain: false,
      registration: null
    })
  },
  submit: async () => {
    const { values, registration, isSubmitting, organizationUncertain } = get()
    if (isSubmitting) return false
    const errors = validate(values)
    if (Object.keys(errors).length > 0) {
      set({ errors, formError: null })
      return false
    }

    const email = values.email.trim().toLowerCase()
    const document = normalizeDocument(values.document)
    const attempt = registration?.email === email ? registration : { email, key: newCreationKey() }
    const submission = ++submissionSequence
    set({ errors: {}, formError: null, isSubmitting: true, registration: attempt })

    let { sessionRevision } = attempt
    const currentRevision = webSessionRevision()
    if (attempt.recoveryProof && sessionRevision !== currentRevision && !attempt.requiresRecovery) {
      set({ registration: { ...attempt, requiresRecovery: true }, isSubmitting: false })
      return false
    }
    if (attempt.requiresRecovery || sessionRevision !== currentRevision) {
      const needsRecovery = Boolean(attempt.recoveryProof) || organizationUncertain || attempt.requiresRecovery
      let result = needsRecovery
        ? await recoverSignupSession(email, values.password, currentRevision, attempt.key, attempt.recoveryProof)
        : await registerWebSession(email, values.password, attempt.key, currentRevision)
      if (!result.ok && result.error.kind === 'existingAccount') {
        result = await recoverSignupSession(email, values.password, currentRevision, attempt.key)
      }
      if (submissionSequence !== submission || get().registration?.key !== attempt.key) return false
      if (!result.ok) {
        set(organizationUncertain && result.error.kind !== 'existingAccount'
          ? { errors: {}, formError: 'signUp.errors.unresolved', isSubmitting: false }
          : { ...registrationErrors(result.error), isSubmitting: false })
        return false
      }
      sessionRevision = result.revision
      set({ registration: { ...attempt, sessionRevision, recoveryProof: result.recoveryProof ?? attempt.recoveryProof, requiresRecovery: false } })
    }

    if (!get().isSubmitting || get().values.email.trim().toLowerCase() !== email) return false
    if (sessionRevision !== webSessionRevision() || useSessionStore.getState().isLoggingOut) {
      set({ formError: 'errors.sessionExpired', isSubmitting: false })
      return false
    }

    // El documento es a la vez el CIF de la organización y el documento del admin (Ventura, 25 de noviembre).
    set({ organizationUncertain: true })
    const unsubscribe = useSessionStore.subscribe((state) => {
      if (
        submissionSequence === submission &&
        (sessionRevision !== webSessionRevision() || state.isLoggingOut)
      ) {
        submissionSequence += 1
        set({ isSubmitting: false })
        stopWatchingSession?.()
        stopWatchingSession = null
      }
    })
    stopWatchingSession = unsubscribe
    const result = await createOrganization({
      name: values.organizationName.trim(),
      tax_id: document,
      first_name: values.firstName.trim(),
      last_name: values.lastName.trim(),
      identification_document: document,
      email
    }, attempt.key)
    unsubscribe()
    if (stopWatchingSession === unsubscribe) stopWatchingSession = null
    if (submissionSequence !== submission || get().registration?.key !== attempt.key) return false
    if (sessionRevision !== webSessionRevision() || useSessionStore.getState().isLoggingOut) {
      set({ isSubmitting: false })
      return false
    }
    if (!result.ok) {
      if (result.status === 401 || result.status === 403) {
        set({ registration: { ...get().registration!, sessionRevision, requiresRecovery: true } })
      }
      if (organizationUncertain) {
        set({
          errors: {},
          formError: 'signUp.errors.unresolved',
          isSubmitting: false,
        })
        return false
      }
      if (!organizationUncertain && result.status !== undefined && result.status < 500 && result.status !== 408 && result.status !== 429) {
        set({ organizationUncertain: false })
      }
      if (result.status === 403) {
        set({ formError: 'signUp.errors.verifyEmail', isSubmitting: false })
        return false
      }
      // Los 409 de la SDK: «El tax_id ya existe.», «El documento ya existe.» o «El correo ya existe.».
      const serverText = typeof result.error === 'string' ? '' : result.error.server
      const duplicate = /ya existe/.test(serverText)
      if (duplicate && /tax_id|documento/.test(serverText))
        set({ errors: { document: 'signUp.errors.existingDocument' }, isSubmitting: false })
      else if (duplicate && /correo/.test(serverText))
        set({ errors: { email: 'signUp.errors.existingAccount' }, isSubmitting: false })
      else if (result.status === undefined || result.status >= 500 || result.status === 408 || result.status === 429)
        set({ formError: 'signUp.errors.connection', isSubmitting: false })
      else set({ formError: result.error, isSubmitting: false })
      return false
    }

    publishWebSessionChange()
    invalidateWebSession()
    get().reset()
    return true
  }
}))
