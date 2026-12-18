import { AppError } from '../shared/app-error'
import { err, ok, Result } from '../shared/result'

/** Correo normalizado (minúsculas, recortado); columna PostgreSQL `text`. */
export type Email = string & { readonly __email?: unique symbol }

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function asEmail(value: string): Email {
  return value as Email
}

/** Recorta espacios y pasa a minúsculas, sin validar el formato. */
export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase()
}

export function parseEmail(value: string): Result<Email> {
  const normalized = normalizeEmail(value)
  if (!normalized) {
    return err(new AppError('VALIDATION', 'El correo es obligatorio.'))
  }
  if (!EMAIL_PATTERN.test(normalized)) {
    return err(new AppError('VALIDATION', 'Escribe un correo válido.'))
  }
  return ok(asEmail(normalized))
}
