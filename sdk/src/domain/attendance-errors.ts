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
  | 'NOTICE_DATE_PAST'
  | 'NOTICE_NO_CLASS_THAT_DAY'
  | 'NOTICE_ARRIVAL_REQUIRED'
  | 'NOTICE_ARRIVAL_OUT_OF_CLASS'
  | 'NOTICE_ARRIVAL_NOT_ALLOWED'
  | 'NOTICE_REASON_TOO_LONG'
  | 'NOTICE_ID_TAKEN'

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
  NOTICE_DATE_PAST: {
    category: 'VALIDATION',
    message: 'La fecha del aviso no puede ser anterior a hoy.',
  },
  NOTICE_NO_CLASS_THAT_DAY: {
    category: 'VALIDATION',
    message: 'Ese día no hay clase.',
  },
  NOTICE_ARRIVAL_REQUIRED: {
    category: 'VALIDATION',
    message: 'Un retraso necesita la hora prevista de llegada.',
  },
  NOTICE_ARRIVAL_OUT_OF_CLASS: {
    category: 'VALIDATION',
    message: 'La hora prevista tiene que estar dentro del horario de la clase.',
  },
  NOTICE_ARRIVAL_NOT_ALLOWED: {
    category: 'VALIDATION',
    message: 'Una ausencia no tiene hora de llegada.',
  },
  NOTICE_REASON_TOO_LONG: {
    category: 'VALIDATION',
    message: 'El motivo admite hasta 500 caracteres.',
  },
  NOTICE_ID_TAKEN: {
    category: 'CONFLICT',
    message: 'Ese identificador de aviso ya se usó con otros datos.',
  },
}

export function attendanceError(reason: AttendanceErrorReason): AppError {
  const { category, message } = attendanceErrors[reason]
  return new AppError(category, message, undefined, reason)
}
