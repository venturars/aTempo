import type { AppError } from '../shared/app-error'
import type { Result } from '../shared/result'
import {
  codeForPeriod,
  codePeriodOf,
  getCheckInCode,
  validateCheckInCode,
} from './check-in-code'
import type { ClassSession, SessionState } from './class-session'

// Periodo de 30 segundos que empieza en 2026-12-10T10:00:00.000Z.
const period = 59896560
const now = period * 30000 + 5000
const periodStart = period * 30000

function sessionIn(state: SessionState): ClassSession {
  return {
    id: 'session-1',
    courseId: 'course-1',
    courseName: 'Inglés B1',
    startsAt: '2026-12-10T10:00:00.000Z',
    endsAt: '2026-12-10T11:00:00.000Z',
    room: 'Aula 1',
    state,
    lateMinutes: 10,
  }
}

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`expected a value, got ${result.error.message}`)
  }
  return result.value
}

function errorOf<T>(result: Result<T>): AppError {
  if (result.ok) {
    throw new Error('expected an error, got a value')
  }
  return result.error
}

describe('codePeriodOf', () => {
  it('divide el reloj en periodos de 30 segundos', () => {
    expect(codePeriodOf(29999)).toBe(0)
    expect(codePeriodOf(30000)).toBe(1)
  })
})

describe('codeForPeriod', () => {
  it('coincide con los valores fijos de la implementación de origin/staging', () => {
    expect(codeForPeriod(0)).toBe('346728')
    expect(codeForPeriod(1)).toBe('124347')
    expect(codeForPeriod(1000)).toBe('497081')
    expect(codeForPeriod(58333333)).toBe('415935')
    expect(codeForPeriod(58333334)).toBe('083078')
  })

  it('devuelve seis cifras, con ceros a la izquierda', () => {
    expect(codeForPeriod(58333334)).toMatch(/^\d{6}$/)
  })
})

describe('getCheckInCode', () => {
  it('da el código del periodo actual y el final del periodo', () => {
    const code = valueOf(getCheckInCode({ session: sessionIn('open'), now }))

    expect(code).toStrictEqual({
      code: codeForPeriod(period),
      expiresAt: '2026-12-10T10:00:30.000Z',
    })
  })

  it.each(['scheduled', 'closed', 'cancelled'] as const)(
    'devuelve SESSION_NOT_OPEN si la sesión está %s',
    (state) => {
      const error = errorOf(getCheckInCode({ session: sessionIn(state), now }))

      expect(error.code).toBe('CONFLICT')
      expect(error.reason).toBe('SESSION_NOT_OPEN')
    },
  )
})

describe('validateCheckInCode', () => {
  const openedAt = periodStart

  it('acepta el código del periodo actual', () => {
    const result = validateCheckInCode({
      code: codeForPeriod(period),
      now,
      openedAt,
    })

    expect(result.ok).toBe(true)
  })

  it('acepta el código del periodo anterior', () => {
    const result = validateCheckInCode({
      code: codeForPeriod(period - 1),
      now,
      openedAt,
    })

    expect(result.ok).toBe(true)
  })

  it('devuelve CHECK_IN_CODE_EXPIRED para un código de la misma apertura de hace dos periodos o más', () => {
    const openedLongAgo = (period - 10) * 30000

    const error = errorOf(
      validateCheckInCode({
        code: codeForPeriod(period - 2),
        now,
        openedAt: openedLongAgo,
      }),
    )

    expect(error.code).toBe('VALIDATION')
    expect(error.reason).toBe('CHECK_IN_CODE_EXPIRED')
  })

  it('cuenta como de la misma apertura el código del periodo anterior a abrir', () => {
    const openedLongAgo = (period - 10) * 30000
    const periodBeforeOpening = period - 11

    const error = errorOf(
      validateCheckInCode({
        code: codeForPeriod(periodBeforeOpening),
        now,
        openedAt: openedLongAgo,
      }),
    )

    expect(error.reason).toBe('CHECK_IN_CODE_EXPIRED')
  })

  it('devuelve CHECK_IN_CODE_INVALID para un código anterior al periodo de apertura', () => {
    const openedLongAgo = (period - 10) * 30000
    const twoBeforeOpening = period - 12

    const error = errorOf(
      validateCheckInCode({
        code: codeForPeriod(twoBeforeOpening),
        now,
        openedAt: openedLongAgo,
      }),
    )

    expect(error.code).toBe('VALIDATION')
    expect(error.reason).toBe('CHECK_IN_CODE_INVALID')
  })

  it('devuelve CHECK_IN_CODE_INVALID si no hay sesión abierta, aunque el código sea de un periodo válido', () => {
    const error = errorOf(
      validateCheckInCode({
        code: codeForPeriod(period),
        now,
        openedAt: null,
      }),
    )

    expect(error.reason).toBe('CHECK_IN_CODE_INVALID')
  })

  it('devuelve CHECK_IN_CODE_INVALID para un código que no es de ningún periodo de la apertura', () => {
    const error = errorOf(
      validateCheckInCode({ code: '000000', now, openedAt }),
    )

    expect(error.code).toBe('VALIDATION')
    expect(error.reason).toBe('CHECK_IN_CODE_INVALID')
  })
})
