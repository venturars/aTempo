export type AppErrorCode =
  | 'VALIDATION'
  | 'CONFIGURATION'
  | 'PERSISTENCE'
  | 'CONFLICT'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'AI_UNAVAILABLE'

export class AppError {
  constructor(
    readonly code: AppErrorCode,
    readonly message: string,
    readonly cause?: unknown,
    // Código estable de la regla que falla, cuando el error sale de una regla con catálogo.
    readonly reason?: string,
  ) {}
}
