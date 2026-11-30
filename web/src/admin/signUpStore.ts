import { create } from 'zustand'
import { registerErrorCodes, registerWebSession } from '../auth/webSession'
import { useSessionStore } from '../session/sessionStore'
import { isValidDocument, isValidEmail, normalizeDocument } from '../shared/identity'
import { createOrganization } from './adminApi'

export type SignUpField =
  | 'organizationName'
  | 'document'
  | 'firstName'
  | 'lastName'
  | 'email'
  | 'password'

type SignUpValues = Record<SignUpField, string>
type SignUpErrors = Partial<Record<SignUpField, string>>

type SignUpState = {
  values: SignUpValues
  errors: SignUpErrors
  formError: string
  isSubmitting: boolean
  // Correo con acceso ya creado: si falla la organización, el reintento no vuelve a registrarlo.
  registeredEmail: string | null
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

const existingDocumentText = 'Ya hay una cuenta con este documento.'
const existingAccountText = 'Ya hay una cuenta con este correo.'
const registerErrorText: Record<string, string> = {
  [registerErrorCodes.weakPassword]:
    'Esa contraseña no es lo bastante segura. Prueba con una más larga, con letras y cifras.',
  [registerErrorCodes.failed]: 'No se ha podido conectar con aTempo. Prueba otra vez.'
}

function validate(values: SignUpValues): SignUpErrors {
  const errors: SignUpErrors = {}
  if (values.organizationName.trim() === '')
    errors.organizationName = 'Escribe el nombre de la organización.'
  if (!isValidDocument(normalizeDocument(values.document)))
    errors.document = 'Escribe un CIF, NIF, NIE o pasaporte válido.'
  if (values.firstName.trim() === '') errors.firstName = 'Escribe tu nombre.'
  if (values.lastName.trim() === '') errors.lastName = 'Escribe tus apellidos.'
  if (!isValidEmail(values.email)) errors.email = 'Escribe un correo válido.'
  if (values.password.length < 8)
    errors.password = 'La contraseña tiene que tener al menos 8 caracteres.'
  return errors
}

export const useSignUpStore = create<SignUpState>((set, get) => ({
  values: emptyValues,
  errors: {},
  formError: '',
  isSubmitting: false,
  registeredEmail: null,
  setValue: (field, value) =>
    set((state) => ({
      values: { ...state.values, [field]: value },
      errors: { ...state.errors, [field]: undefined },
      formError: ''
    })),
  reset: () =>
    set({ values: emptyValues, errors: {}, formError: '', isSubmitting: false, registeredEmail: null }),
  submit: async () => {
    const { values } = get()
    const errors = validate(values)
    if (Object.keys(errors).length > 0) {
      set({ errors, formError: '' })
      return false
    }

    const email = values.email.trim().toLowerCase()
    const document = normalizeDocument(values.document)
    set({ errors: {}, formError: '', isSubmitting: true })

    if (get().registeredEmail !== email) {
      try {
        await registerWebSession(email, values.password)
      } catch (error) {
        const code = error instanceof Error ? error.message : ''
        if (code === registerErrorCodes.existingAccount)
          set({ errors: { email: existingAccountText }, isSubmitting: false })
        else
          set({
            formError: registerErrorText[code] ?? registerErrorText[registerErrorCodes.failed],
            isSubmitting: false
          })
        return false
      }
      set({ registeredEmail: email })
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
    if (!result.ok) {
      // Los 409 de la SDK: «El tax_id ya existe.», «El documento ya existe.» o «El correo ya existe.».
      const duplicate = /ya existe/.test(result.error)
      if (duplicate && /tax_id|documento/.test(result.error))
        set({ errors: { document: existingDocumentText }, isSubmitting: false })
      else if (duplicate && /correo/.test(result.error))
        set({ errors: { email: existingAccountText }, isSubmitting: false })
      else set({ formError: result.error, isSubmitting: false })
      return false
    }

    useSessionStore.getState().setSession(email, 'admin')
    get().reset()
    return true
  }
}))
