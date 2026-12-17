import { err, ok, Result } from '../shared/result'
import { attendanceError } from './attendance-errors'
import type { ClassSession } from './class-session'

// El código del QR cambia cada 30 segundos con la misma regla que la web del alumno
// (web/src/student/classCode.ts):
//   periodo = floor(ahora / 30000)
//   código  = FNV-1a de «ATEMPO-CLASE-1109:<periodo>», módulo 1000000, con 6 cifras
export const checkInClassId = 'ATEMPO-CLASE-1109'
export const codePeriodMilliseconds = 30_000

export type CheckInCode = {
  readonly code: string
  readonly expiresAt: string
}

export type GetCheckInCodeInput = {
  readonly session: ClassSession
  readonly now: number
  readonly codeForPeriod?: (period: number) => string
}

export type ValidateCheckInCodeInput = {
  readonly code: string
  readonly now: number
  /** Instante de apertura de la sesión abierta, o `null` si no hay ninguna. */
  readonly openedAt: number | null
  readonly codeForPeriod?: (period: number) => string
}

function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

export function codePeriodOf(now: number): number {
  return Math.floor(now / codePeriodMilliseconds)
}

export function codeForPeriod(period: number): string {
  return String(fnv1a(`${checkInClassId}:${period}`) % 1000000).padStart(6, '0')
}

export function getCheckInCode(
  input: GetCheckInCodeInput,
): Result<CheckInCode> {
  if (input.session.state !== 'open') {
    return err(attendanceError('SESSION_NOT_OPEN'))
  }
  const period = codePeriodOf(input.now)
  return ok({
    code: (input.codeForPeriod ?? codeForPeriod)(period),
    expiresAt: new Date((period + 1) * codePeriodMilliseconds).toISOString(),
  })
}

export function validateCheckInCode(
  input: ValidateCheckInCodeInput,
): Result<void> {
  if (input.openedAt === null || input.openedAt > input.now) {
    return err(attendanceError('CHECK_IN_CODE_INVALID'))
  }
  const currentPeriod = codePeriodOf(input.now)
  const generate = input.codeForPeriod ?? codeForPeriod
  if (generate(currentPeriod) === input.code) return ok(undefined)

  // La demo concede un periodo de gracia. El código de planificación caduca en expiresAt.
  const acceptsPrevious = input.codeForPeriod === undefined
  if (acceptsPrevious && generate(currentPeriod - 1) === input.code) {
    return ok(undefined)
  }
  const firstExpired = currentPeriod - (acceptsPrevious ? 2 : 1)
  const oldest = codePeriodOf(input.openedAt) - (acceptsPrevious ? 1 : 0)
  // Una lista puede seguir abierta varios días. Acota el trabajo de clasificar errores.
  const oldestChecked = acceptsPrevious
    ? oldest
    : Math.max(oldest, currentPeriod - 120)
  for (let period = firstExpired; period >= oldestChecked; period -= 1) {
    if (generate(period) === input.code) {
      return err(attendanceError('CHECK_IN_CODE_EXPIRED'))
    }
  }
  return err(attendanceError('CHECK_IN_CODE_INVALID'))
}
