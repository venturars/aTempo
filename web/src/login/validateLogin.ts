import { isValidEmail } from '../shared/identity'

export type LoginErrors = { email: string; password: string }

export function validateLogin(email: string, password: string): LoginErrors {
  const errors = { email: '', password: '' }
  const trimmedEmail = email.trim()
  if (trimmedEmail === '') errors.email = 'El correo es obligatorio.'
  else if (!isValidEmail(trimmedEmail)) errors.email = 'El correo no tiene una forma válida.'
  if (password === '') errors.password = 'La contraseña es obligatoria.'
  return errors
}
