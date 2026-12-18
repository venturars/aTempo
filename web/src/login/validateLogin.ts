import type { TextKey } from '../lang/messages'
import { isValidEmail } from '../shared/identity'

export type LoginErrors = { email: TextKey | ''; password: TextKey | '' }

export function validateLogin(email: string, password: string): LoginErrors {
  const errors: LoginErrors = { email: '', password: '' }
  const trimmedEmail = email.trim()
  if (trimmedEmail === '') errors.email = 'login.errors.emailRequired'
  else if (!isValidEmail(trimmedEmail)) errors.email = 'login.errors.emailInvalid'
  if (password === '') errors.password = 'login.errors.passwordRequired'
  return errors
}
