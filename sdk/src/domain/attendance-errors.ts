import { AppError, type AppErrorCode } from '../shared/app-error'

export type AttendanceErrorReason =
  | 'SESSION_NOT_SCHEDULED'
  | 'SESSION_NOT_TODAY'
  | 'SESSION_NOT_OPEN'
  | 'SESSION_NOT_EDITABLE'
  | 'CHECK_IN_CODE_EXPIRED'
  | 'CHECK_IN_CODE_INVALID'
  | 'STUDENT_NOT_ENROLLED'
  | 'ABSENT_WITH_CHECK_IN_TIME'

type AttendanceErrorDefinition = {
  readonly category: AppErrorCode
  readonly message: string
}

// Los códigos y los mensajes son contrato: el mock de api-router los responde tal cual.
const attendanceErrors: Record<
  AttendanceErrorReason,
  AttendanceErrorDefinition
> = {
  SESSION_NOT_SCHEDULED: {
    category: 'CONFLICT',
    message: 'La sesión no está programada.',
  },
  SESSION_NOT_TODAY: {
    category: 'CONFLICT',
    message: 'La sesión solo se puede abrir el día de la clase.',
  },
  SESSION_NOT_OPEN: {
    category: 'CONFLICT',
    message: 'La sesión no está abierta.',
  },
  SESSION_NOT_EDITABLE: {
    category: 'CONFLICT',
    message: 'La sesión no está abierta ni cerrada.',
  },
  CHECK_IN_CODE_EXPIRED: {
    category: 'VALIDATION',
    message: 'El código ha caducado. Escanea el QR otra vez.',
  },
  CHECK_IN_CODE_INVALID: {
    category: 'VALIDATION',
    message: 'El código no corresponde a ninguna clase abierta.',
  },
  STUDENT_NOT_ENROLLED: {
    category: 'NOT_FOUND',
    message: 'No estás matriculado en esta clase.',
  },
  ABSENT_WITH_CHECK_IN_TIME: {
    category: 'VALIDATION',
    message: 'Un alumno ausente no tiene hora de entrada.',
  },
}

export function attendanceError(reason: AttendanceErrorReason): AppError {
  const { category, message } = attendanceErrors[reason]
  return new AppError(category, message, undefined, reason)
}
