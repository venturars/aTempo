import { create } from 'zustand'
import { registerErrorCodes, registerWebSession } from '../auth/webSession'
import { getSessionGeneration, notifySessionChanged, useSessionStore } from '../session/sessionStore'
import { isValidDocument, isValidEmail, normalizeDocument } from '../shared/identity'
import { createOrganization } from './adminApi'
import type { AdminError, AdminTextKey } from './adminText'

export type SignUpField =
  | 'organizationName'
  | 'document'
  | 'firstName'
  | 'lastName'
  | 'email'
  | 'password'

type SignUpValues = Record<SignUpField, string>
type SignUpErrors = Partial<Record<SignUpField, AdminTextKey>>

type SignUpState = {
  values: SignUpValues
  errors: SignUpErrors
  formError: AdminError | null
  isSubmitting: boolean
  // Si falla la organización, el reintento reutiliza el acceso de la misma sesión.
  registration: { email: string; generation: number } | null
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
  if (values.organizationName.trim() === '') errors.organizationName = 'signUp.errors.organizationName'
  if (!isValidDocument(normalizeDocument(values.document))) errors.document = 'signUp.errors.document'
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
    set({ values: emptyValues, errors: {}, formError: null, isSubmitting: false, registration: null }),
  submit: async () => {
    const { values, registration } = get()
    const errors = validate(values)
    if (Object.keys(errors).length > 0) {
      set({ errors, formError: null })
      return false
    }

    const email = values.email.trim().toLowerCase()
    const document = normalizeDocument(values.document)
    set({ errors: {}, formError: null, isSubmitting: true })
    let started = getSessionGeneration()

    if (registration?.email !== email || registration.generation !== started) {
      try {
        await registerWebSession(email, values.password)
      } catch (error) {
        const code = error instanceof Error ? error.message : ''
        if (code === registerErrorCodes.existingAccount)
          set({ errors: { email: 'signUp.errors.existingAccount' }, isSubmitting: false })
        else
          set({
            formError: registerErrorText[code] ?? 'signUp.errors.connection',
            isSubmitting: false
          })
        return false
      }
      notifySessionChanged()
      if (started !== getSessionGeneration()) {
        await useSessionStore.getState().revalidateSession(true)
        set({ formError: 'errors.closed', isSubmitting: false })
        return false
      }
      useSessionStore.getState().clearSession()
      started = getSessionGeneration()
      set({ registration: { email, generation: started } })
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
    if (started !== getSessionGeneration()) {
      set({ formError: 'errors.closed', isSubmitting: false })
      return false
    }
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

    useSessionStore.getState().setSession(email, 'admin')
    notifySessionChanged()
    get().reset()
    return true
  }
}))
