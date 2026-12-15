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
}

export type ValidateCheckInCodeInput = {
  readonly code: string
  readonly now: number
  /** Instante de apertura de la sesión abierta, o `null` si no hay ninguna. */
  readonly openedAt: number | null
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
    code: codeForPeriod(period),
    expiresAt: new Date((period + 1) * codePeriodMilliseconds).toISOString(),
  })
}

// Vale el código del periodo actual y el del anterior, por si el alumno escanea justo al cambiar.
function isCurrentCode(code: string, currentPeriod: number): boolean {
  return (
    codeForPeriod(currentPeriod) === code ||
    codeForPeriod(currentPeriod - 1) === code
  )
}

// Un código más antiguo de la misma apertura, desde el periodo anterior a abrir, ha caducado.
function isExpiredCode(
  code: string,
  currentPeriod: number,
  openedAt: number,
): boolean {
  const oldestPeriod = codePeriodOf(openedAt) - 1
  for (let period = currentPeriod - 2; period >= oldestPeriod; period -= 1) {
    if (codeForPeriod(period) === code) {
      return true
    }
  }
  return false
}

export function validateCheckInCode(
  input: ValidateCheckInCodeInput,
): Result<void> {
  if (input.openedAt === null) {
    return err(attendanceError('CHECK_IN_CODE_INVALID'))
  }
  const currentPeriod = codePeriodOf(input.now)
  if (isCurrentCode(input.code, currentPeriod)) {
    return ok(undefined)
  }
  if (isExpiredCode(input.code, currentPeriod, input.openedAt)) {
    return err(attendanceError('CHECK_IN_CODE_EXPIRED'))
  }
  return err(attendanceError('CHECK_IN_CODE_INVALID'))
}
